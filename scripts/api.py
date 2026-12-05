"""Servizio di traduzione su richiesta per BioNews.

Gira nel container "updater" (lo avvia scheduler.py) e nginx gli inoltra le richieste /api/.
La chiave Gemini o DeepL resta sul server: il telefono chiede solo "traduci la notizia X".

  POST /api/translate   {"id": "<id della notizia>"}
       → 200 {"item": {campi tradotti}, "pending": n, "rejected": n}
       → 404 notizia sconosciuta · 503 traduttore non configurato o saturo
  GET  /api/health      → {"ok": true, "translator": "Gemini (…)" | null}

Si possono tradurre solo le notizie presenti in feed.json, e ogni testo una volta sola (cache):
anche se qualcuno chiamasse l'API di continuo, il consumo di Gemini resta limitato.
"""
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import update_data as ud

FIELDS = ("title", "summary", "indication", "warning", "explain", "translated")
_lock = threading.Lock()

# Su richiesta non conviene aspettare minuti: pochi tentativi brevi, poi "riprova più tardi".
ud.GEMINI_RETRIES = 1
ud.GEMINI_MAX_WAIT = 8
ud.GEMINI_TIMEOUT = min(ud.GEMINI_TIMEOUT, 90)

# Traduttore usato al posto di quello configurato (solo per le prove in locale).
translator_override = None


def _feed_path():
    return ud.OUT / "feed.json"


def translate_item(item_id):
    """Traduce una notizia (usando la cache se possibile). Restituisce (codice HTTP, risposta)."""
    path = _feed_path()
    if not path.exists():
        return 404, {"error": "not_found"}
    with _lock:  # una traduzione alla volta: niente scritture contemporanee su cache e feed
        data = json.loads(path.read_text(encoding="utf-8"))
        item = next((x for x in data.get("items", []) if x.get("id") == item_id), None)
        if not item:
            return 404, {"error": "not_found"}
        translator = translator_override or ud.pick_translator()
        ud.STATE.mkdir(parents=True, exist_ok=True)
        st = ud.translate_items([item], translator, max_chars=30_000)
        if item.get("translated"):
            # Salva la notizia tradotta nel feed, così chi la apre dopo la trova già in italiano.
            # Si rilegge il file: l'aggiornamento dei dati potrebbe averlo riscritto nel frattempo.
            latest = json.loads(path.read_text(encoding="utf-8"))
            latest["items"] = [item if x.get("id") == item_id else x for x in latest.get("items", [])]
            ud.write_json(path, latest)
    if not item.get("translated"):
        if not translator:
            return 503, {"error": "no_translator"}
        if st.get("error"):
            return 503, {"error": "busy", "detail": st["error"][:200]}
        if st.get("rejected"):
            return 502, {"error": "rejected"}  # traduzione scartata dal controllo sui numeri
        return 200, {"item": {}, "pending": 0, "rejected": 0}  # niente da tradurre
    return 200, {"item": {k: item[k] for k in FIELDS if item.get(k) is not None},
                 "pending": st.get("pending", 0), "rejected": st.get("rejected", 0)}


class Handler(BaseHTTPRequestHandler):
    server_version = "BioNewsAPI/1.0"

    def _send(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.rstrip("/") == "/api/health":
            t = translator_override or ud.pick_translator()
            return self._send(200, {"ok": True, "translator": t.name if t else None})
        self._send(404, {"error": "not_found"})

    def do_POST(self):
        if self.path.rstrip("/") != "/api/translate":
            return self._send(404, {"error": "not_found"})
        length = int(self.headers.get("Content-Length") or 0)
        if length > 2048:
            return self._send(413, {"error": "too_large"})
        try:
            item_id = str(json.loads(self.rfile.read(length) or b"{}").get("id", ""))[:200]
        except (ValueError, AttributeError):
            return self._send(400, {"error": "bad_request"})
        if not item_id:
            return self._send(400, {"error": "bad_request"})
        started = time.monotonic()
        try:
            code, payload = translate_item(item_id)
        except Exception as e:  # mai lasciare il telefono senza risposta
            code, payload = 500, {"error": "internal", "detail": str(e)[:200]}
        ud.log(f"[api] traduzione {item_id}: {code} in {time.monotonic() - started:.1f} s")
        self._send(code, payload)

    def log_message(self, *args):
        pass  # il registro lo scrive do_POST, in modo più leggibile


def serve(port=8081):
    httpd = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    httpd.daemon_threads = True
    ud.log(f"Servizio di traduzione su richiesta in ascolto sulla porta {port}.")
    httpd.serve_forever()
