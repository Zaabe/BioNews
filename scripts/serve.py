"""Server locale per provare BioNews: http://localhost:8080

Uso:  python scripts/serve.py [porta]

Imposta i tipi MIME corretti (su Windows il registro può servire i .js come text/plain,
e i moduli ES non verrebbero caricati) e disattiva la cache durante lo sviluppo.
"""
import http.server
import socketserver
import sys
from functools import partial
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8080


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


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    with Server(("", PORT), partial(Handler, directory=str(ROOT))) as httpd:
        print(f"BioNews su http://localhost:{PORT}  (Ctrl+C per fermare)", flush=True)
        httpd.serve_forever()
