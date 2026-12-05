# BioNews

Webapp per iPhone (PWA) con notizie verificate su farmaci e biotech: approvazioni FDA ed EMA, pareri del CHMP, avanzamenti degli studi clinici e nuove pubblicazioni. I dati arrivano dalle fonti ufficiali.

Stile: **A · Clinico**, scelto dal [canvas di design](https://claude.ai/artifact/KVtvj96JSs2VcNYbs9GqFq).

## Come è fatta

| Parte | Cosa fa |
|---|---|
| App (`index.html`, `css/`, `js/`) | PWA statica, senza build: moduli JavaScript caricati direttamente dal browser |
| `scripts/update_data.py` | Scarica i dati dalle fonti ufficiali, li traduce e scrive `feed.json`, `drugs.json`, `meta.json` |
| `scripts/scheduler.py` | Rilancia l'aggiornamento a intervalli regolari (usato nel container) |
| `data/curated.json`, `glossary.json`, `drugs.base.json` | Contenuti editoriali, versionati in git |
| `docker-compose.yml` + `docker/` | Stack per Portainer: container `web` (nginx) e `updater` (Python) |

Servono solo Python 3.9 o successivo e la sua libreria standard: nessuna dipendenza esterna.

## Pubblicazione con Portainer e Nginx Proxy Manager

Lo stack ha due container che condividono il volume `bionews-data`:

- **`updater`**: all'avvio e poi ogni 12 ore scarica i dati, li traduce se c'è una chiave e li scrive nel volume. Lì conserva anche la cache delle traduzioni e lo stato degli studi clinici.
- **`web`**: nginx serve l'app e legge i dati aggiornati dal volume, in sola lettura. Al primo avvio, finché l'updater non ha finito (circa un minuto), mostra gli articoli editoriali e la pipeline di base.

### 1. Crea lo stack in Portainer

1. **Stacks → Add stack**, scegli un nome (es. `bionews`) e il metodo **Repository**.
2. **Repository URL**: l'indirizzo del repository Git. Se è privato, attiva **Authentication** e inserisci utente e token di accesso.
3. **Repository reference**: `refs/heads/main`, o il nome del tuo branch.
4. **Compose path**: `docker-compose.yml`.
5. In **Environment variables** aggiungi le variabili che ti servono (vedi `.env.example`):

| Variabile | Obbligatoria | Valore |
|---|---|---|
| `GEMINI_API_KEY` | per tradurre | Chiave da Google AI Studio (aistudio.google.com) |
| `DEEPL_API_KEY` | in alternativa a Gemini | Chiave "DeepL API Free" (termina con `:fx`) |
| `WEB_PORT` | no | Porta del server per l'app, predefinita `8095` |
| `UPDATE_EVERY_HOURS` | no | Ogni quante ore aggiornare, predefinito `12` |
| `UPDATE_WINDOW_DAYS` | no | Giorni di notizie da mostrare, predefinito `90` |
| `GEMINI_MODEL` | no | Modello Gemini, predefinito `gemini-3.8-flash` |
| `GEMINI_BATCH` | no | Testi per richiesta a Gemini, predefinito `6`: abbassalo se compaiono timeout |
| `GEMINI_TIMEOUT` | no | Secondi di attesa per ogni risposta di Gemini, predefinito `240` |

6. **Deploy the stack**. Portainer scarica il repository e costruisce le due immagini. Serve un ambiente Docker standalone: in modalità Swarm Portainer non costruisce immagini.

Per vedere se l'aggiornamento è andato a buon fine, apri i log del container `updater`. Ogni esecuzione termina con "Terminato (codice 0)".

### 2. Pubblica il dominio con Nginx Proxy Manager

In NPM: **Hosts → Proxy Hosts → Add Proxy Host**.

- **Details**:
  - **Domain Names**: il tuo dominio, es. `bionews.tuodominio.it`
  - **Scheme**: `http`
  - **Forward Hostname / IP**: l'IP del server dove gira lo stack
  - **Forward Port**: `8095` (o il valore di `WEB_PORT`)
  - Attiva **Block Common Exploits**
- **SSL**:
  - **Request a new SSL Certificate** (Let's Encrypt)
  - Attiva **Force SSL** e **HTTP/2 Support**

HTTPS è indispensabile: senza, su iPhone l'app non si installa nella schermata Home e le notifiche non funzionano.

Se NPM gira nello stesso Docker, puoi collegare `web` alla rete di NPM e usare `web` come Forward Hostname. In quel caso puoi togliere `ports` dallo stack.

### 3. Aggiornare l'app

Dopo un push sul repository, in Portainer apri lo stack e premi **Pull and redeploy**: le immagini vengono ricostruite. In alternativa attiva **GitOps updates** per farlo in automatico.

I dati nel volume non si perdono. Dopo un aggiornamento del codice, cambia `VERSION` in `sw.js`: così gli iPhone scaricano la nuova versione invece di quella in cache.

### Controlli dopo il primo deploy

- `https://<dominio>/` apre l'app.
- `https://<dominio>/data/meta.json` risponde con la data dell'ultimo aggiornamento. Prima della fine del primo aggiornamento risponde 404, ed è normale.
- In **Impostazioni** dell'app, alla voce "Traduzione automatica", compare il servizio attivo.
- Su iPhone: Safari → Condividi → **Aggiungi alla schermata Home**. L'app si apre a schermo intero.

## Sviluppo in locale

I dati generati non sono in git: al primo avvio vanno creati.

```bash
python scripts/update_data.py --days 90
```

```bash
python scripts/serve.py
```

Poi apri http://localhost:8080 e usa la vista mobile del browser. In locale (su `localhost`) il service worker non usa la cache, così le modifiche si vedono subito.

Per tradurre anche in locale, imposta la chiave come variabile d'ambiente di Windows, poi apri un nuovo terminale:

```powershell
setx GEMINI_API_KEY "la-tua-chiave"
```

## Fonti dei dati

| Fonte | Cosa fornisce | Notizie in 90 giorni (circa) |
|---|---|---|
| EMA, dataset JSON dei medicinali | Pareri CHMP positivi e negativi, autorizzazioni UE, indicazioni | 20–25 |
| openFDA (Drugs@FDA ed etichette) | Approvazioni di nuove molecole e biologici, e **nuove indicazioni** di farmaci già in commercio, con indicazioni, meccanismo e avvertenze | 60 |
| ClinicalTrials.gov API v2 | Studi di Fase 3 industriali con **risultati pubblicati** o **appena avviati**, più gli studi dei farmaci monitorati e i loro cambi di stato | 250 |
| PubMed (E-utilities) | Studi randomizzati e di Fase 3 sulle principali riviste (NEJM, Lancet, JAMA, BMJ, Nature Medicine, JCO…) e sui farmaci monitorati | 150 |

- Generici, biosimilari e nuove formulazioni di principi attivi già approvati vengono esclusi.
- I cambi di stato degli studi dei farmaci monitorati si rilevano confrontando due esecuzioni, quindi compaiono dalla seconda in poi.
- Il numero massimo per fonte si regola con le opzioni `--max-ctgov-results`, `--max-ctgov-started` e `--max-pubmed` di `update_data.py`.
- Nel feed compaiono le notizie degli ultimi 90 giorni. Gli articoli editoriali più vecchi sono in fondo, nella sezione **Approfondimenti**.
- Ogni aggiornamento pubblica subito i dati con le traduzioni già pronte. Poi traduce i testi nuovi e pubblica di nuovo: una traduzione lenta non ritarda le notizie.

## Contenuti editoriali

- **`data/curated.json`**: articoli in italiano e inglese, con spiegazione "Semplice" e "Tecnico", grafici e fonti. Ogni numero è stato verificato sull'abstract PubMed o sul dataset ufficiale il 5 dicembre 2026. Quando un articolo copre lo stesso evento di una notizia automatica (campo `keys`), la notizia automatica viene nascosta.
- **`data/drugs.base.json`**: farmaci monitorati nella Pipeline. Per aggiungerne uno, inserisci una voce con `id`, `inn`, `query` e le altre informazioni.
- **`data/glossary.json`**: termini del glossario. Nei testi si richiamano con `[[chiave]]` oppure `[[chiave|testo mostrato]]`.

Dopo aver modificato questi file, sul server serve **Pull and redeploy**.

## Traduzione in italiano (Gemini o DeepL)

I testi ufficiali delle notizie automatiche sono in inglese: indicazioni, meccanismo d'azione, avvertenze e titoli di studi e pubblicazioni. Si traducono con il servizio di cui c'è la chiave. Se ci sono entrambe si usa Gemini, a meno che `BIONEWS_TRANSLATOR=deepl`.

**Su richiesta** (predefinito, `BIONEWS_TRANSLATE=on_demand`): negli articoli con testi in inglese compare il pulsante **Traduci in italiano**.

- Il tocco chiama `/api/translate`. nginx lo inoltra al container `updater`, dove gira `scripts/api.py` e dove resta la chiave.
- La traduzione viene salvata, quindi chi apre dopo lo stesso articolo lo trova già in italiano.
- Si possono tradurre solo le notizie del feed, e ogni testo una volta sola: anche chiamate ripetute non consumano più del necessario.
- Se Gemini è saturo, l'app mostra "riprova tra qualche minuto" dopo pochi secondi, invece di bloccarsi.

**Automatica** (`BIONEWS_TRANSLATE=auto`): l'updater traduce tutti i testi nuovi a ogni aggiornamento.

- **Traduzione fedele**: a Gemini si chiede di non riassumere né aggiungere nulla, mantenendo invariati nomi dei farmaci, sigle degli studi e identificativi.
- **Controllo automatico**: ogni numero del testo originale (dosi, percentuali, date, riferimenti) deve comparire nella traduzione, e la lunghezza deve essere plausibile. Se il controllo fallisce, il testo resta in inglese.
- **Cache**: ogni testo si traduce una volta sola. La cache (`state/translations.json`) sta nel volume.
- **Nell'app**: gli articoli tradotti mostrano un avviso e il pulsante **Mostra il testo originale**.
- **In locale**: `python scripts/serve.py --fake-translate` prova il pulsante con un traduttore finto, che antepone "[IT]" ai testi.
- **Testi già in italiano**: titoli e spiegazioni "Semplice" di approvazioni e pareri sono scritti in italiano da modelli fissi, senza traduzione.
- **Dati inviati**: sul piano gratuito di Gemini, Google può usare i testi inviati per migliorare i suoi prodotti. Qui si inviano solo testi pubblici di FDA, EMA, ClinicalTrials.gov e PubMed.

## Funzionalità

- **Feed**: filtri per tipo, autorità e area terapeutica, sezione "Per te" basata sulla watchlist
- **Ricerca** (`js/search.js`): accetta il nome di un farmaco (principio attivo o marchio), un'azienda, un target (GLP-1, HER2, PD-1, JAK, amiloide…) o una malattia o categoria (cancro, tumore al polmone, HIV, Alzheimer, obesità, terapia genica…), in italiano o in inglese.
  - Un dizionario di sinonimi collega i termini italiani alle parole dei testi ufficiali in inglese e alle aree terapeutiche.
  - Mostra prima i farmaci della Pipeline, poi le notizie, ordinate per pertinenza oppure per data.
  - Per aggiungere sinonimi, modifica l'elenco `CONCEPTS` in `js/search.js`.
- **Articolo**: livelli Semplice/Tecnico, glossario toccabile, grafici dei risultati, percorso di sviluppo, fonti primarie
- **Pipeline**: circa 500 farmaci con ricerca, filtri per fase e area, ordinati per novità o per fase. Ogni farmaco ha una scheda con fase, stato FDA/EMA, tappe, studi registrati e notizie collegate.
  - **Come si costruisce**: oltre agli 8 farmaci di `drugs.base.json`, lo script raccoglie in automatico i farmaci sperimentali degli studi industriali di Fase 2 e 3 attivi (fino a 700 studi) e i farmaci delle notizie FDA, EMA e ClinicalTrials.gov.
  - **Farmaci esclusi**: placebo e farmaci di confronto. Esclusi anche i farmaci approvati prima del 2015 che compaiono solo come terapia di base.
  - **Codici di sviluppo**: un codice (es. TAS6417) viene collegato al suo nome ufficiale (zipalertinib) quando il registro lo indica.
  - **Stato regolatorio**: viene dal dataset EMA e da openFDA. Le verifiche su openFDA sono salvate per 30 giorni in `state/fda_status.json`, al massimo 250 nuove per aggiornamento. Con la variabile `OPENFDA_API_KEY` (gratuita su open.fda.gov) i limiti di openFDA si alzano.
- **Watchlist**: farmaci e aziende seguiti, badge con le novità, notifiche
- **Digest**: riepilogo di oggi, degli ultimi 7 o 30 giorni
- **Impostazioni**: lingua italiano/inglese, tema chiaro/scuro/sistema, livello di spiegazione predefinito, fonti dei dati

## Notifiche su iPhone

Le notifiche web funzionano su iOS 16.4 e successivi, e solo con l'app aggiunta alla schermata Home.

- **Già funzionanti**: avvisi all'apertura dell'app per le novità della watchlist, e numero sul badge dell'icona.
- **Ancora da fare**: le notifiche ad app chiusa (Web Push). Serve un servizio in più nello stack, che salvi le iscrizioni e invii i messaggi con chiavi VAPID. Il lato app è pronto: basta impostare `vapidPublicKey` e `pushEndpoint` in `js/config.js`.

## Altro

- Le icone si rigenerano con `python scripts/make_icons.py`.
- BioNews offre informazione scientifica, non consulenza medica.
