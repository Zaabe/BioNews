# Aggiornatore di BioNews: scarica i dati da EMA, FDA, ClinicalTrials.gov e PubMed,
# li traduce (Gemini o DeepL, se c'è la chiave) e li scrive nel volume condiviso /srv/live.
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    BIONEWS_OUTPUT_DIR=/srv/live

# Utente senza privilegi. Il file .keep fa sì che Docker, creando il volume la prima volta,
# ne copi anche il proprietario: così l'utente può scriverci.
RUN useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin bionews \
 && mkdir -p /srv/live \
 && touch /srv/live/.keep \
 && chown -R bionews:bionews /srv/live

WORKDIR /app
COPY scripts/update_data.py scripts/scheduler.py scripts/api.py ./scripts/

# Servizio di traduzione su richiesta, raggiungibile solo da nginx sulla rete interna dello stack.
EXPOSE 8081
COPY data/drugs.base.json ./data/

USER bionews

# "In salute" se l'ultimo aggiornamento non è più vecchio di due intervalli (più un'ora di margine).
HEALTHCHECK --interval=10m --timeout=10s --start-period=15m --retries=2 \
  CMD python -c "import os,sys,time; p='/srv/live/meta.json'; h=float(os.environ.get('UPDATE_EVERY_HOURS','12')); sys.exit(0 if os.path.exists(p) and time.time()-os.path.getmtime(p) < (2*h+1)*3600 else 1)"

CMD ["python", "/app/scripts/scheduler.py"]
