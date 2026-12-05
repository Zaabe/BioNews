# Server web di BioNews: file statici dell'app + dati generati letti dal volume condiviso.
FROM nginx:1.27-alpine

COPY docker/web/nginx.conf /etc/nginx/conf.d/default.conf

WORKDIR /usr/share/nginx/html
RUN rm -f index.html 50x.html
COPY index.html manifest.webmanifest sw.js ./
COPY css ./css
COPY js ./js
COPY icons ./icons
# Contenuti editoriali; feed.json, drugs.json e meta.json arrivano dal volume /srv/live.
COPY data/curated.json data/glossary.json data/drugs.base.json ./data/

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
