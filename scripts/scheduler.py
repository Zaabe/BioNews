"""Esegue update_data.py all'avvio e poi a intervalli regolari (usato nel container "updater").

Variabili d'ambiente:
  UPDATE_EVERY_HOURS   ogni quante ore aggiornare (predefinito 12)
  UPDATE_WINDOW_DAYS   finestra temporale delle notizie in giorni (predefinito 90)
"""
import os
import signal
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

SCRIPT = Path(__file__).with_name("update_data.py")


def stop(*_):
    print("Arresto richiesto, esco.", flush=True)
    sys.exit(0)


def now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")


def main():
    # Nel container questo processo è il PID 1: senza un gestore esplicito ignorerebbe SIGTERM.
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    # Servizio di traduzione su richiesta (nginx gli inoltra /api/). BIONEWS_API_PORT=0 lo disattiva.
    port = int(os.environ.get("BIONEWS_API_PORT", "8081"))
    if port:
        sys.path.insert(0, str(SCRIPT.parent))  # api.py e update_data.py stanno accanto a questo file
        import api  # importato qui: carica update_data solo se serve
        threading.Thread(target=api.serve, args=(port,), daemon=True).start()
    every_h = float(os.environ.get("UPDATE_EVERY_HOURS", "12"))
    days = os.environ.get("UPDATE_WINDOW_DAYS", "90")
    print(f"[{now()}] Pianificatore avviato: aggiornamento ogni {every_h:g} ore, finestra {days} giorni.", flush=True)
    while True:
        started = time.monotonic()
        print(f"[{now()}] Aggiornamento dati…", flush=True)
        code = subprocess.call([sys.executable, str(SCRIPT), "--days", days])
        elapsed = time.monotonic() - started
        print(f"[{now()}] Terminato (codice {code}) in {elapsed:.0f} s. Prossimo tra {every_h:g} ore.", flush=True)
        time.sleep(max(60.0, every_h * 3600 - elapsed))


if __name__ == "__main__":
    main()
