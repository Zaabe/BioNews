"""Server locale per provare BioNews: http://localhost:8080

Uso:
  python scripts/serve.py [porta]                    # app + traduzione su richiesta (serve GEMINI_API_KEY o DEEPL_API_KEY)
  python scripts/serve.py [porta] --fake-translate   # traduttore finto per le prove: antepone "[IT]" ai testi

Imposta i tipi MIME corretti (su Windows il registro può servire i .js come text/plain,
e i moduli ES non verrebbero caricati) e disattiva la cache durante lo sviluppo.
Le richieste /api/ vanno al servizio di traduzione (scripts/api.py), come fa nginx sul server.
"""
import http.server
import socketserver
import sys
from functools import partial
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
PORT = int(ARGS[0]) if ARGS else 8080
FAKE = "--fake-translate" in sys.argv

_api = None


def api():
    """Carica il servizio di traduzione solo alla prima richiesta /api/."""
    global _api
    if _api is None:
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        import api as module
        if FAKE:
            module.translator_override = module.ud.Translator(
                "Traduttore di prova", lambda texts: ["[IT] " + t for t in texts], batch=6, pause=0)
        _api = module
    return _api


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".json": "application/json",
        ".webmanifest": "application/manifest+json",
        ".svg": "image/svg+xml",
        ".css": "text/css",
        ".png": "image/png",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        if self.path.startswith("/api/"):
            return api().Handler.do_GET(self)
        return super().do_GET()

    def do_POST(self):
        if self.path.startswith("/api/"):
            return api().Handler.do_POST(self)
        self.send_error(405)

    def _send(self, code, payload):
        return api().Handler._send(self, code, payload)


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    with Server(("", PORT), partial(Handler, directory=str(ROOT))) as httpd:
        extra = " · traduttore di prova" if FAKE else ""
        print(f"BioNews su http://localhost:{PORT}{extra}  (Ctrl+C per fermare)", flush=True)
        httpd.serve_forever()
