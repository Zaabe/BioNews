"""Aggiorna i dati di BioNews dalle fonti ufficiali.

Fonti:
  - EMA   · dataset JSON dei medicinali (pareri CHMP e autorizzazioni UE)
  - FDA   · openFDA Drugs@FDA (approvazioni originali) + etichette (indicazioni, meccanismo, avvertenze)
  - ClinicalTrials.gov API v2 · studi dei farmaci monitorati (fase e cambi di stato)
  - PubMed · NCBI E-utilities · nuovi studi clinici pubblicati sui farmaci monitorati

Scrive:
  data/feed.json      notizie automatiche
  data/drugs.json     farmaci monitorati con stato aggiornato
  data/meta.json      data di aggiornamento ed esito per fonte
  data/state/ctgov.json  istantanea degli studi, per rilevare i cambi di stato tra un'esecuzione e l'altra

Uso:
  python scripts/update_data.py            # finestra di 90 giorni
  python scripts/update_data.py --days 30

Solo libreria standard di Python (3.9+).
"""
import argparse
import hashlib
import html
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"  # contenuti editoriali (drugs.base.json, curated.json, glossary.json)
# Dati generati: nella cartella data/ in locale, in un volume Docker sul server (BIONEWS_OUTPUT_DIR).
OUT = Path(os.environ.get("BIONEWS_OUTPUT_DIR") or DATA)
STATE = OUT / "state"
UA = {"User-Agent": "BioNews/0.1 (open-data news reader)"}

EMA_URL = "https://www.ema.europa.eu/en/documents/report/medicines-output-medicines_json-report_en.json"
FDA_URL = "https://api.fda.gov/drug/drugsfda.json"
LABEL_URL = "https://api.fda.gov/drug/label.json"
CTGOV_URL = "https://clinicaltrials.gov/api/v2/studies"
EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/"

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")


# ---------------------------------------------------------------- utilità

def get_json(url, timeout=60, retries=2):
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None  # openFDA risponde 404 quando non trova risultati
            if attempt == retries:
                raise
        except Exception:
            if attempt == retries:
                raise
        time.sleep(1.5 * (attempt + 1))


def log(*a):
    print(*a, flush=True)


def write_json(path, obj):
    """Scrive su un file temporaneo e poi lo rinomina: il server web non legge mai un file a metà."""
    path = Path(path)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, path)


def clean(text, limit=None):
    """Rimuove HTML ed entità, comprime gli spazi."""
    if not text:
        return ""
    text = html.unescape(re.sub(r"<[^>]+>", " ", str(text)))
    text = re.sub(r"\s+", " ", text).strip()
    if limit and len(text) > limit:
        cut = text[:limit].rsplit(" ", 1)[0]
        text = cut + "…"
    return text


def strip_section_number(text):
    # "12.1 Mechanism of Action Foo is…" / "1 INDICATIONS AND USAGE FOO is…" → "Foo is…"
    return re.sub(r"^\s*\d+(\.\d+)*\s+(indications\s+(and|&)\s+usage|mechanism\s+of\s+action)\s*", "",
                  text, count=1, flags=re.I).strip()


def dmy_to_iso(s):
    if not s:
        return None
    try:
        return datetime.strptime(s, "%d/%m/%Y").date().isoformat()
    except ValueError:
        return None


def ymd_to_iso(s):
    if not s or len(s) != 8:
        return None
    return f"{s[:4]}-{s[4:6]}-{s[6:]}"


# Parole (o inizi di parola) che assegnano un'area terapeutica. Si cercano a inizio parola,
# così "hiv" non scatta dentro altre parole e "neovascular" non finisce in cardiologia.
AREA_KEYWORDS = {
    "oncology": ["neoplasm", "cancer", "carcinoma", "lymphoma", "leukemia", "leukaemia", "myeloma", "tumor", "tumour", "sarcoma",
                 "melanoma", "glioma", "glioblastoma", "neuroblastoma", "nsclc", "sclc", "oncolog", "metasta", "mastocytosis",
                 "myelodysplastic", "myelofibrosis", "mesothelioma", "brca", "her2", "egfr", "kras", "alk-positive", "radiotherapy",
                 "radiation therapy", "chemotherapy", "mastectomy", "desmoid", "tenosynovial giant cell"],
    "neurology": ["alzheimer", "parkinson", "epilep", "seizure", "multiple sclerosis", "migraine", "dementia", "cognitive",
                  "amyotrophic", "spinal muscular", "myasthenia", "schizophren", "depress", "neuropath", "huntington", "narcolep",
                  "anxiety", "obsessive", "bipolar", "psychiatr", "psychos", "agitation", "insomnia", "hypersomnia", "sleep",
                  "autism", "adhd", "attention deficit", "duchenne", "muscular dystrophy", "neuromuscular", "ataxia", "dravet",
                  "lennox", "tardive", "neuromyelitis", "postpartum depression"],
    "infectious": ["hiv", "infection", "infectious", "viral", "virus", "bacteri", "hepatitis b", "hepatitis c", "hepatitis d",
                   "covid", "sars-cov", "influenza", "vaccin", "immunization", "immunisation", "tuberculosis", "malaria",
                   "respiratory syncytial", "rsv", "rabies", "fung", "meningit", "meningococc", "pneumococc", "antibiotic",
                   "antimicrob", "herpes", "cytomegalovirus", "cmv", "sepsis", "clostridi", "gonorrh", "urinary tract infection"],
    "metabolic": ["diabetes", "obesity", "overweight", "lipid", "cholesterol", "hypercholesterol", "triglycerid", "metabolic",
                  "thyroid", "growth hormone", "hypoglyc", "lipodystrophy", "phenylketon", "hypophosphat", "cushing", "acromegaly",
                  "adrenal", "hypoparathyroid", "lysosomal", "fabry", "gaucher", "pompe", "niemann", "glycogen storage"],
    "hematology": ["anemia", "anaemia", "thalass", "hemophilia", "haemophilia", "sickle", "thrombocytopen", "neutropen",
                   "hemoglobin", "haemoglobin", "von willebrand", "paroxysmal nocturnal", "pnh", "hemolytic", "haemolytic",
                   "myeloproliferative", "polycythemia", "bleeding disorder", "iron deficiency"],
    "cardiovascular": ["heart", "cardiac", "cardio", "hypertension", "cardiomyopathy", "atrial", "thrombo", "stroke", "coronary",
                       "embolism", "arrhythm", "atheroscler", "myocardial", "aortic", "peripheral arter", "lipoprotein(a)"],
    "immunology": ["arthritis", "psoriasis", "psoriatic", "lupus", "dermatitis", "eczema", "colitis", "crohn", "inflammatory bowel",
                   "autoimmun", "urticaria", "spondyl", "hidradenitis", "transplant", "alopecia", "vitiligo", "pyoderma",
                   "sarcoidosis", "vasculitis", "polyangiitis", "sjögren", "sjogren", "myositis", "scleroderma", "systemic sclerosis",
                   "eosinophilic", "prurigo", "pemphig", "graft-versus-host", "immunoglobulin a", "iga nephropathy"],
    "respiratory": ["asthma", "pulmonary", "copd", "cystic fibrosis", "respiratory", "bronch", "lung disease", "idiopathic pulmonary",
                    "interstitial lung", "pulmonary arterial hypertension"],
    "gastro": ["reflux", "gastro", "gastric", "esophag", "oesophag", "hepatic", "liver", "cirrhosis", "steatohepatitis", "mash",
               "nash", "biliary", "cholang", "cholestasis", "bowel", "intestin", "irritable bowel", "celiac", "coeliac", "pancreatitis",
               "constipation", "short bowel", "encephalopathy"],
    "ophthalmology": ["ocular", "eye", "retina", "retinal", "macular", "glaucoma", "uveitis", "myopia", "keratitis", "dry eye",
                      "conjunctiv", "ophthalm", "presbyopia", "geographic atrophy", "diabetic macular"],
    "nephrology": ["kidney", "renal", "nephro", "nephritis", "dialysis", "urolog", "bladder", "overactive bladder", "prostat",
                   "hyperkalemia", "hyperkalaemia"],
    "musculoskeletal": ["osteoporosis", "bone", "fracture", "sprain", "contusion", "tendin", "osteoarthritis", "fibrodysplasia",
                        "achondroplasia", "osteogenesis", "back pain", "musculoskeletal"],
}
_AREA_RE = {a: re.compile(r"(?<![a-z0-9])(" + "|".join(re.escape(k) for k in kws) + ")") for a, kws in AREA_KEYWORDS.items()}


def areas_from(text, orphan=False):
    t = (text or "").lower()
    found = [a for a, rx in _AREA_RE.items() if rx.search(t)]
    if orphan:
        found.append("rare")
    return found or ["other"]


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", (s or "").lower()).strip("-")


# ---------------------------------------------------------------- EMA

def ema_records():
    data = get_json(EMA_URL, timeout=120)
    return [r for r in data["data"] if r.get("category") == "Human"]


def ema_items(records, since, include_generics=False):
    items = []
    for r in records:
        if not include_generics and (r.get("generic") == "Yes" or r.get("biosimilar") == "Yes"):
            continue
        name = clean(r.get("name_of_medicine"))
        inn = clean(r.get("international_non_proprietary_name_common_name") or r.get("active_substance"))
        holder = clean(r.get("marketing_authorisation_developer_applicant_holder"))
        mesh = clean(r.get("therapeutic_area_mesh")).replace(";", ", ")
        indication = clean(r.get("therapeutic_indication"), 1200)
        orphan = r.get("orphan_medicine") == "Yes"
        url = r.get("medicine_url")
        flags_it, flags_en = [], []
        for key, it, en in (
            ("orphan_medicine", "Medicinale orfano", "Orphan medicine"),
            ("conditional_approval", "Autorizzazione condizionata", "Conditional approval"),
            ("exceptional_circumstances", "Circostanze eccezionali", "Exceptional circumstances"),
            ("advanced_therapy", "Terapia avanzata (ATMP)", "Advanced therapy (ATMP)"),
            ("prime_priority_medicine", "Schema PRIME", "PRIME scheme"),
            ("accelerated_assessment", "Valutazione accelerata", "Accelerated assessment"),
        ):
            if r.get(key) == "Yes":
                flags_it.append(it)
                flags_en.append(en)

        facts = [
            {"k": {"it": "Principio attivo", "en": "Active substance"}, "v": inn},
            {"k": {"it": "Titolare", "en": "Holder"}, "v": holder},
        ]
        if r.get("atc_code_human"):
            facts.append({"k": {"it": "Codice ATC", "en": "ATC code"}, "v": r["atc_code_human"]})
        if mesh:
            facts.append({"k": {"it": "Area (MeSH)", "en": "Area (MeSH)"}, "v": mesh})

        group = clean(r.get("pharmacotherapeutic_group_human"))
        base = {
            "authority": "EMA",
            "brand": name,
            "areas": areas_from(f"{mesh} {indication}", orphan),
            "drugs": [],
            "companies": [holder] if holder else [],
            "inn": inn,
            "summary": {"en": group} if group else None,
            "indication": {"en": indication} if indication else None,
            "explain": {},
            "facts": facts,
            "sources": [{"name": "EMA", "detail": {"it": f"{name} · scheda del medicinale", "en": f"{name} · medicine overview"}, "url": url}],
        }
        if flags_it:
            base["brief"] = {"it": flags_it, "en": flags_en}

        op_date = dmy_to_iso(r.get("opinion_adopted_date"))
        ma_date = dmy_to_iso(r.get("marketing_authorisation_date"))
        status = r.get("opinion_status") or ""

        if op_date and op_date >= since and (r.get("medicine_status") in ("Opinion", "Refused") or status):
            negative = status.lower() == "negative"
            items.append({
                **base,
                "id": f"ema-{slug(name)}-opinion-{op_date}",
                "key": f"ema:{inn.lower()}:opinion:{op_date}",
                "type": "opinion",
                "negative": negative,
                "date": op_date,
                "tag": {"it": "Parere negativo CHMP" if negative else "Parere positivo CHMP",
                        "en": "Negative CHMP opinion" if negative else "Positive CHMP opinion"},
                "title": {
                    "it": f"{'Parere negativo' if negative else 'Parere positivo'} del CHMP per {name} ({inn})",
                    "en": f"{'Negative' if negative else 'Positive'} CHMP opinion for {name} ({inn})",
                },
                "explain": {
                    **base["explain"],
                    "simple": {
                        "it": [
                            f"Il comitato scientifico dell'EMA ([[CHMP]]) ha espresso un parere {'negativo' if negative else 'positivo'} su {name}, a base di {inn}, proposto da {holder}.",
                            "Il parere non è ancora un'autorizzazione: la decisione legale spetta alla Commissione europea." if not negative else "Con un parere negativo il medicinale non può essere autorizzato nella UE, salvo esito diverso di un eventuale riesame.",
                        ],
                        "en": [
                            f"The EMA's scientific committee ([[CHMP]]) adopted a {'negative' if negative else 'positive'} opinion on {name} ({inn}), submitted by {holder}.",
                            "An opinion is not yet an authorisation: the legal decision rests with the European Commission." if not negative else "After a negative opinion the medicine cannot be authorised in the EU unless a re-examination reaches a different outcome.",
                        ],
                    },
                },
            })
        if ma_date and ma_date >= since:
            items.append({
                **base,
                "id": f"ema-{slug(name)}-authorisation-{ma_date}",
                "key": f"ema:{inn.lower()}:authorisation:{ma_date}",
                "type": "approval",
                "date": ma_date,
                "tag": {"it": "Autorizzazione UE", "en": "EU authorisation"},
                "title": {
                    "it": f"Autorizzazione UE per {name} ({inn})",
                    "en": f"EU marketing authorisation for {name} ({inn})",
                },
                "explain": {
                    **base["explain"],
                    "simple": {
                        "it": [
                            f"La Commissione europea ha autorizzato {name} ({inn}), di {holder}, in tutti gli Stati membri dell'Unione.",
                            "L'indicazione approvata, riportata qui sopra dalla scheda ufficiale dell'EMA, definisce per quali pazienti il medicinale può essere usato.",
                        ],
                        "en": [
                            f"The European Commission authorised {name} ({inn}), from {holder}, across all EU member states.",
                            "The approved indication, quoted above from the EMA's official record, defines which patients the medicine can be used for.",
                        ],
                    },
                },
            })
    return items


def ema_status_for(records, inn):
    """Stato UE di un principio attivo: autorizzato > parere positivo > parere negativo."""
    if not inn:
        return None, []
    inn_l = inn.lower()
    recs = [r for r in records
            if inn_l in (r.get("international_non_proprietary_name_common_name") or "").lower()
            and r.get("generic") != "Yes" and r.get("biosimilar") != "Yes"]
    milestones = []
    best = None
    rank = {"authorised": 3, "opinion": 2, "negative": 1}
    for r in recs:
        name = clean(r.get("name_of_medicine"))
        url = r.get("medicine_url")
        op = dmy_to_iso(r.get("opinion_adopted_date"))
        ma = dmy_to_iso(r.get("marketing_authorisation_date"))
        neg = (r.get("opinion_status") or "").lower() == "negative"
        if op:
            milestones.append({"date": op, "authority": "EMA", "url": url,
                               "label": {"it": f"{name}: parere {'negativo' if neg else 'positivo'} del CHMP",
                                         "en": f"{name}: {'negative' if neg else 'positive'} CHMP opinion"}})
        if ma:
            milestones.append({"date": ma, "authority": "EMA", "url": url,
                               "label": {"it": f"{name}: autorizzazione della Commissione europea",
                                         "en": f"{name}: European Commission authorisation"}})
        if r.get("medicine_status") == "Authorised" and ma:
            cand = {"status": "authorised", "date": ma, "ref": name, "url": url}
        elif op and not neg:
            cand = {"status": "opinion", "date": op, "ref": name, "url": url}
        elif op and neg:
            cand = {"status": "negative", "date": op, "ref": name, "url": url}
        else:
            continue
        # A parità di stato vale la data più antica (prima autorizzazione).
        if not best or rank[cand["status"]] > rank[best["status"]] or (
                rank[cand["status"]] == rank[best["status"]] and cand["date"] < best["date"]):
            best = cand
    return best, milestones


# ---------------------------------------------------------------- FDA

def fda_query(search, limit=100, skip=0):
    q = urllib.parse.quote(search, safe=':+[]"')
    url = f"{FDA_URL}?search={q}&limit={limit}&skip={skip}"
    # Senza chiave openFDA concede 1.000 richieste al giorno; con una chiave gratuita molte di più.
    if os.environ.get("OPENFDA_API_KEY"):
        url += f"&api_key={os.environ['OPENFDA_API_KEY'].strip()}"
    return get_json(url) or {"results": [], "meta": {"results": {"total": 0}}}


def fda_label(appno):
    url = f"{LABEL_URL}?search=openfda.application_number:%22{appno}%22&limit=1"
    res = get_json(url)
    return (res or {}).get("results", [None])[0]


def drugs_fda_url(appno):
    digits = re.sub(r"\D", "", appno)
    return f"https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=overview.process&ApplNo={digits}"


NOVEL_CLASS = ("TYPE 1 ", "TYPE 1-", "TYPE 10")  # nuova entità molecolare; nuova indicazione con NDA separata


def active_ingredient(r):
    for p in r.get("products", []):
        for ai in p.get("active_ingredients", []):
            if ai.get("name"):
                return ai["name"].lower()
    return ""


def base_ingredient(name):
    """'aflibercept-mrbb' → 'aflibercept'; 'icotrokinra hydrochloride' → 'icotrokinra'."""
    first = (name or "").split()[0] if name else ""
    return re.sub(r"-[a-z]{4}$", "", first)


def has_earlier_approval(ingredient, appno, d_compact):
    """True se lo stesso principio attivo era già approvato con un'altra domanda (biosimilari, nuove formulazioni)."""
    if not ingredient or len(ingredient) < 4:
        return False
    res = fda_query(f'products.active_ingredients.name:"{ingredient}"', limit=50)
    time.sleep(0.25)
    for r in res.get("results", []):
        if r.get("application_number") == appno:
            continue
        for s in r.get("submissions", []):
            if s.get("submission_type") == "ORIG" and s.get("submission_status") == "AP" \
                    and s.get("submission_status_date", "99999999") < d_compact:
                return True
    return False


def fda_items(since, until):
    since_c, until_c = since.replace("-", ""), until.replace("-", "")
    search = (f'submissions.submission_type:"ORIG"+AND+submissions.submission_status:"AP"'
              f'+AND+submissions.submission_status_date:[{since_c}+TO+{until_c}]')
    results, skip = [], 0
    while True:
        page = fda_query(search, limit=100, skip=skip)
        results += page.get("results", [])
        total = page.get("meta", {}).get("results", {}).get("total", 0)
        skip += 100
        if skip >= total or skip >= 1000:
            break
    items = []
    for r in results:
        appno = r.get("application_number", "")
        if not (appno.startswith("NDA") or appno.startswith("BLA")):
            continue  # esclude generici (ANDA)
        sub = next((s for s in r.get("submissions", [])
                    if s.get("submission_type") == "ORIG" and s.get("submission_status") == "AP"
                    and since_c <= s.get("submission_status_date", "") <= until_c), None)
        if not sub:
            continue
        cls = (sub.get("submission_class_code_description") or sub.get("submission_class_code") or "").upper()
        if appno.startswith("NDA") and not cls.startswith(NOVEL_CLASS):
            continue  # NDA non innovative (nuove formulazioni, combinazioni note…)
        if appno.startswith("BLA") and cls.startswith("TYPE") and not cls.startswith(NOVEL_CLASS):
            continue  # BLA per nuove forme o produttori di prodotti già noti
        of = r.get("openfda", {})
        brand = (of.get("brand_name") or [p.get("brand_name") for p in r.get("products", [])] or [appno])[0]
        generic = ((of.get("generic_name") or [""])[0] or active_ingredient(r)).lower()
        if not cls.startswith("TYPE 10") and has_earlier_approval(base_ingredient(generic), appno, sub["submission_status_date"]):
            continue  # biosimilare o prodotto con principio attivo già approvato
        sponsor = clean(r.get("sponsor_name", "")).title()
        d = ymd_to_iso(sub["submission_status_date"])
        label = fda_label(appno)
        time.sleep(0.25)
        indication = mechanism = boxed = ""
        pharm = ""
        if label:
            indication = clean(strip_section_number(clean((label.get("indications_and_usage") or [""])[0])), 1200)
            mechanism = clean(strip_section_number(clean((label.get("mechanism_of_action") or [""])[0])), 900)
            boxed = clean((label.get("boxed_warning") or [""])[0], 500)
            pharm = ", ".join((label.get("openfda", {}).get("pharm_class_epc") or [])[:2])
            if not generic:
                generic = ((label.get("openfda", {}).get("generic_name") or [""])[0]).lower()
        brand_t = brand.title() if brand.isupper() else brand
        technical = ["## Mechanism of action", mechanism] if mechanism else []
        pharm = re.sub(r"\s*\[EPC\]", "", pharm)
        item = {
            "id": f"fda-{slug(appno)}-{d}",
            "key": f"fda:{generic}:{d}",
            "brand": brand_t,
            "type": "approval",
            "authority": "FDA",
            "date": d,
            "areas": areas_from(f"{indication} {pharm}"),
            "drugs": [],
            "companies": [sponsor] if sponsor else [],
            "inn": generic,
            "tag": {"it": "Approvazione FDA", "en": "FDA approval"},
            "title": {"it": f"La FDA approva {brand_t} ({generic})", "en": f"FDA approves {brand_t} ({generic})"},
            "summary": {"en": pharm} if pharm else None,
            "indication": {"en": indication} if indication else None,
            "explain": {
                "simple": {
                    "it": [f"La FDA statunitense ha approvato {brand_t}, a base di {generic}, di {sponsor}.",
                           "L'indicazione approvata, riportata qui sopra dal foglietto ufficiale FDA, definisce per quali pazienti il farmaco può essere usato. Il meccanismo d'azione è nella spiegazione Tecnica." if mechanism
                           else "L'indicazione approvata, riportata qui sopra dal foglietto ufficiale FDA, definisce per quali pazienti il farmaco può essere usato."],
                    "en": [f"The US FDA approved {brand_t} ({generic}) from {sponsor}.",
                           "The approved indication, quoted above from the official FDA label, defines which patients the drug can be used for. The mechanism of action is in the Technical explanation." if mechanism
                           else "The approved indication, quoted above from the official FDA label, defines which patients the drug can be used for."],
                },
                **({"technical": {"en": technical}} if technical else {}),
            },
            "facts": [
                {"k": {"it": "Domanda", "en": "Application"}, "v": appno},
                {"k": {"it": "Classe", "en": "Class"}, "v": clean(cls.title()) or ("BLA" if appno.startswith("BLA") else "NDA")},
            ],
            "sources": [{"name": "FDA", "detail": f"Drugs@FDA · {appno}", "url": drugs_fda_url(appno)}],
        }
        if boxed:
            item["warning"] = {"en": boxed}
        items.append(item)
    return items


def fda_supplement_items(since, until):
    """Nuove indicazioni: supplementi di efficacia approvati dalla FDA per farmaci già in commercio."""
    since_c, until_c = since.replace("-", ""), until.replace("-", "")
    search = (f'submissions.submission_type:"SUPPL"+AND+submissions.submission_status:"AP"'
              f'+AND+submissions.submission_class_code:"EFFICACY"'
              f'+AND+submissions.submission_status_date:[{since_c}+TO+{until_c}]')
    results, skip = [], 0
    while True:
        page = fda_query(search, limit=100, skip=skip)
        results += page.get("results", [])
        total = page.get("meta", {}).get("results", {}).get("total", 0)
        skip += 100
        if skip >= total or skip >= 1000:
            break
    items = []
    for r in results:
        appno = r.get("application_number", "")
        if not (appno.startswith("NDA") or appno.startswith("BLA")):
            continue
        subs = [s for s in r.get("submissions", [])
                if s.get("submission_type") == "SUPPL" and s.get("submission_status") == "AP"
                and s.get("submission_class_code") == "EFFICACY"
                and since_c <= s.get("submission_status_date", "") <= until_c]
        if not subs:
            continue
        of = r.get("openfda", {})
        brand = (of.get("brand_name") or [p.get("brand_name") for p in r.get("products", []) if p.get("brand_name")] or [""])[0]
        generic = ((of.get("generic_name") or [""])[0] or active_ingredient(r)).lower()
        brand_t = (brand.title() if brand.isupper() else brand) or generic
        sponsor = clean(r.get("sponsor_name", "")).title()
        label = fda_label(appno)
        time.sleep(0.25)
        indication = clean(strip_section_number(clean(((label or {}).get("indications_and_usage") or [""])[0])), 1500)
        # Più supplementi nello stesso giorno = un'unica notizia.
        for d_c in sorted({s["submission_status_date"] for s in subs}):
            d = ymd_to_iso(d_c)
            nums = ", ".join(sorted(s.get("submission_number", "") for s in subs if s["submission_status_date"] == d_c))
            items.append({
                "id": f"fda-{slug(appno)}-suppl-{d}",
                "brand": brand_t,
                "key": f"fda:{generic}:{d}:suppl",
                "type": "approval",
                "authority": "FDA",
                "date": d,
                "areas": areas_from(indication),
                "drugs": [],
                "companies": [sponsor] if sponsor else [],
                "inn": generic,
                "tag": {"it": "Nuova indicazione FDA", "en": "New FDA indication"},
                "title": {"it": f"La FDA approva una nuova indicazione per {brand_t}" + (f" ({generic})" if generic and generic != brand_t.lower() else ""),
                          "en": f"FDA approves a new indication for {brand_t}" + (f" ({generic})" if generic and generic != brand_t.lower() else "")},
                "indication": {"en": indication} if indication else None,
                "indicationScope": "current",
                "explain": {"simple": {
                    "it": [f"La FDA ha approvato un supplemento di efficacia per {brand_t}, di {sponsor}: in genere una nuova indicazione o un'estensione a nuovi pazienti.",
                           "Qui sopra trovi tutte le indicazioni attuali del foglietto FDA, comprese quelle approvate in precedenza. Per il dettaglio della modifica consulta la fonte."],
                    "en": [f"The FDA approved an efficacy supplement for {brand_t} from {sponsor}: usually a new indication or an extension to new patients.",
                           "Above are all current indications from the FDA label, including earlier ones. See the source for details of the change."],
                }},
                "facts": [
                    {"k": {"it": "Domanda", "en": "Application"}, "v": appno},
                    {"k": {"it": "Supplemento", "en": "Supplement"}, "v": nums},
                ],
                "sources": [{"name": "FDA", "detail": f"Drugs@FDA · {appno}", "url": drugs_fda_url(appno)}],
            })
    return items


def fda_status_for(generic):
    if not generic:
        return None, []
    res = fda_query(f'openfda.generic_name:"{generic}"', limit=20)
    best, milestones = None, []
    for r in res.get("results", []):
        appno = r.get("application_number", "")
        brand = ((r.get("openfda", {}).get("brand_name")) or [""])[0]
        brand_t = brand.title() if brand.isupper() else brand
        for s in r.get("submissions", []):
            if s.get("submission_type") == "ORIG" and s.get("submission_status") == "AP":
                d = ymd_to_iso(s.get("submission_status_date"))
                if not d:
                    continue
                milestones.append({"date": d, "authority": "FDA", "url": drugs_fda_url(appno),
                                   "label": {"it": f"{brand_t}: approvazione FDA ({appno})",
                                             "en": f"{brand_t}: FDA approval ({appno})"}})
                if not best or d < best["date"]:
                    best = {"status": "approved", "date": d, "ref": appno, "url": drugs_fda_url(appno)}
    return best, milestones


# ---------------------------------------------------------------- ClinicalTrials.gov

PHASE_RANK = {"EARLY_PHASE1": 1, "PHASE1": 1, "PHASE2": 2, "PHASE3": 3, "PHASE4": 3}
PHASE_KEY = {1: "p1", 2: "p2", 3: "p3"}
STATUS_IT = {
    "RECRUITING": "in reclutamento", "NOT_YET_RECRUITING": "non ancora in reclutamento",
    "ACTIVE_NOT_RECRUITING": "attivo, reclutamento chiuso", "COMPLETED": "completato",
    "TERMINATED": "interrotto", "SUSPENDED": "sospeso", "WITHDRAWN": "ritirato",
    "ENROLLING_BY_INVITATION": "arruolamento su invito", "UNKNOWN": "stato sconosciuto",
}


def ctgov_trials(term):
    params = {
        "query.intr": term,
        "fields": "NCTId,Acronym,BriefTitle,Phase,OverallStatus,StartDate,StartDateType,PrimaryCompletionDate,LastUpdatePostDate,LeadSponsorName,Condition",
        "pageSize": "100",
        "sort": "LastUpdatePostDate:desc",
    }
    data = get_json(f"{CTGOV_URL}?{urllib.parse.urlencode(params)}")
    out = []
    for s in (data or {}).get("studies", []):
        p = s.get("protocolSection", {})
        ident, status, design = p.get("identificationModule", {}), p.get("statusModule", {}), p.get("designModule", {})
        phases = design.get("phases") or []
        rank = max([PHASE_RANK.get(x, 0) for x in phases] or [0])
        start = status.get("startDateStruct") or {}
        out.append({
            "nct": ident.get("nctId"),
            "acronym": ident.get("acronym"),
            "title": ident.get("briefTitle"),
            "phases": phases,
            "rank": rank,
            "status": status.get("overallStatus"),
            # Solo date di inizio effettive: quelle stimate possono essere nel futuro.
            "start": start.get("date") if start.get("type") == "ACTUAL" else None,
            "updated": (status.get("lastUpdatePostDateStruct") or {}).get("date"),
            "sponsor": p.get("sponsorCollaboratorsModule", {}).get("leadSponsor", {}).get("name"),
            "conditions": (p.get("conditionsModule") or {}).get("conditions", [])[:3],
        })
    return out


def phase_label(phases, lang):
    word = "Fase" if lang == "it" else "Phase"
    nums = [p.replace("EARLY_PHASE", "0").replace("PHASE", "") for p in phases]
    return f"{word} {'/'.join(nums)}" if nums else "—"


def ctgov_items(drug, trials, previous, since, today):
    items = []
    for tr in trials:
        if tr["rank"] < 2:
            continue
        old = previous.get(tr["nct"])
        label = tr["acronym"] or tr["nct"]
        cond = ", ".join(tr["conditions"])
        common = {
            "type": "phase", "authority": "CTGOV", "drugs": [drug["id"]], "companies": drug.get("companies", []),
            "areas": drug.get("areas", []),
            "facts": [
                {"k": {"it": "Studio", "en": "Trial"}, "v": label},
                {"k": {"it": "Fase", "en": "Phase"}, "v": {"it": phase_label(tr["phases"], "it"), "en": phase_label(tr["phases"], "en")}},
                {"k": {"it": "Stato", "en": "Status"}, "v": {"it": STATUS_IT.get(tr["status"], tr["status"]), "en": (tr["status"] or "").replace("_", " ").lower()}},
                {"k": {"it": "Registro", "en": "Registry"}, "v": tr["nct"]},
            ],
            "summary": {"en": tr["title"]} if tr.get("title") else None,
            "explain": {"technical": {"en": [x for x in (tr["title"], f"Conditions studied: {cond}." if cond else "") if x]}},
            "sources": [{"name": "ClinicalTrials.gov", "detail": tr["nct"], "url": f"https://clinicaltrials.gov/study/{tr['nct']}"}],
        }
        if old and old.get("status") != tr["status"] and tr.get("updated") and tr["updated"] >= since:
            st_it = STATUS_IT.get(tr["status"], tr["status"])
            items.append({**common,
                          "id": f"ctgov-{tr['nct']}-{tr['status'].lower()}",
                          "key": f"ctgov:{tr['nct']}:{tr['status']}",
                          "date": tr["updated"],
                          "tag": {"it": "Cambio di stato", "en": "Status change"},
                          "title": {"it": f"{drug['inn'].capitalize()}: lo studio {label} ora è «{st_it}»",
                                    "en": f"{drug['inn'].capitalize()}: {label} trial is now {tr['status'].replace('_', ' ').lower()}"}})
        elif not old and tr.get("start") and since <= tr["start"] <= today and tr["rank"] == 3 \
                and "PHASE3" in tr["phases"]:
            items.append({**common,
                          "id": f"ctgov-{tr['nct']}-start",
                          "key": f"ctgov:{tr['nct']}:start",
                          "date": tr["start"],
                          "tag": {"it": "Nuovo studio di Fase 3", "en": "New phase 3 trial"},
                          "title": {"it": f"{drug['inn'].capitalize()}: avviato lo studio di Fase 3 {label}",
                                    "en": f"{drug['inn'].capitalize()}: phase 3 trial {label} started"}})
    return items


CTGOV_FIELDS = ("NCTId,Acronym,BriefTitle,Phase,OverallStatus,StartDate,StartDateType,ResultsFirstPostDate,"
                "LastUpdatePostDate,LeadSponsorName,Condition,EnrollmentCount,protocolSection.armsInterventionsModule")
COMPARATOR_ARMS = {"ACTIVE_COMPARATOR", "PLACEBO_COMPARATOR", "SHAM_COMPARATOR", "NO_INTERVENTION"}


def experimental_interventions(study):
    """Farmaci dei bracci sperimentali: esclusi placebo e i farmaci usati anche nei bracci di confronto."""
    m = study.get("protocolSection", {}).get("armsInterventionsModule") or {}
    arm_type = {a.get("label"): a.get("type") for a in m.get("armGroups", [])}
    out = []
    for i in m.get("interventions", []):
        if i.get("type") not in DRUG_TYPES or "placebo" in (i.get("name") or "").lower():
            continue
        types = {arm_type.get(lbl) for lbl in i.get("armGroupLabels", [])}
        if types & COMPARATOR_ARMS:
            continue  # comparatore o terapia di base presente anche nel braccio di controllo
        out.append({"name": clean(i.get("name")), "other": [clean(o) for o in (i.get("otherNames") or [])][:6]})
    return out
DRUG_TYPES = {"DRUG", "BIOLOGICAL", "GENETIC", "COMBINATION_PRODUCT"}


def ctgov_search(advanced, sort, cap):
    out, token = [], None
    while len(out) < cap:
        params = {"filter.advanced": advanced, "fields": CTGOV_FIELDS, "sort": sort,
                  "pageSize": str(min(100, cap - len(out)))}
        if token:
            params["pageToken"] = token
        data = get_json(f"{CTGOV_URL}?{urllib.parse.urlencode(params)}") or {}
        out += data.get("studies", [])
        token = data.get("nextPageToken")
        if not token:
            break
        time.sleep(0.3)
    return out


def _ctgov_item(study, kind, date_iso):
    p = study.get("protocolSection", {})
    ident = p.get("identificationModule", {})
    nct = ident.get("nctId")
    acr = ident.get("acronym")
    sponsor = clean(p.get("sponsorCollaboratorsModule", {}).get("leadSponsor", {}).get("name"))
    interventions = experimental_interventions(study)
    names = list(dict.fromkeys(i["name"] for i in interventions if i.get("name")))
    if not names:
        return None
    drug = " + ".join(names[:2])
    conditions = (p.get("conditionsModule") or {}).get("conditions", [])[:3]
    phases = (p.get("designModule") or {}).get("phases") or []
    enroll = ((p.get("designModule") or {}).get("enrollmentInfo") or {}).get("count")
    title = ident.get("briefTitle") or ""
    if kind == "results":
        tag = {"it": "Risultati di Fase 3", "en": "Phase 3 results"}
        head = {"it": f"Risultati di Fase 3 pubblicati per {drug}", "en": f"Phase 3 results posted for {drug}"}
        simple = {
            "it": [f"{sponsor} ha pubblicato su ClinicalTrials.gov i risultati dello studio{f' {acr}' if acr else ''} ({nct}), di Fase 3, su {drug}.",
                   "Sul registro sono riportati i risultati degli endpoint primari e secondari e gli eventi avversi, prima o in parallelo alla pubblicazione su rivista."],
            "en": [f"{sponsor} posted results of the phase 3{f' {acr}' if acr else ''} trial ({nct}) of {drug} on ClinicalTrials.gov.",
                   "The registry reports primary and secondary endpoint results and adverse events, before or alongside journal publication."],
        }
    else:
        tag = {"it": "Nuovo studio di Fase 3", "en": "New phase 3 trial"}
        head = {"it": f"Avviato uno studio di Fase 3 su {drug}", "en": f"Phase 3 trial of {drug} started"}
        simple = {
            "it": [f"{sponsor} ha avviato lo studio{f' {acr}' if acr else ''} ({nct}), di Fase 3, su {drug}.",
                   "La Fase 3 è l'ultima fase di sperimentazione prima della richiesta di autorizzazione: confronta il farmaco con placebo o con la terapia standard su molti pazienti."],
            "en": [f"{sponsor} started the phase 3{f' {acr}' if acr else ''} trial ({nct}) of {drug}.",
                   "Phase 3 is the last testing stage before filing for approval: it compares the drug with placebo or standard care in many patients."],
        }
    facts = [
        {"k": {"it": "Registro", "en": "Registry"}, "v": nct},
        {"k": {"it": "Fase", "en": "Phase"}, "v": {"it": phase_label(phases, "it"), "en": phase_label(phases, "en")}},
        {"k": {"it": "Sponsor", "en": "Sponsor"}, "v": sponsor},
    ]
    if enroll:
        facts.append({"k": {"it": "Partecipanti", "en": "Participants"}, "v": str(enroll)})
    tech = [title] + ([f"Conditions studied: {', '.join(conditions)}."] if conditions else [])
    return {
        "id": f"ctgov-{nct}-{kind}",
        "key": f"ctgov:{nct}:{'results' if kind == 'results' else 'start'}",
        "type": "phase",
        "authority": "CTGOV",
        "date": date_iso,
        "areas": areas_from(f"{' '.join(conditions)} {title}"),
        "drugs": [],
        "companies": [sponsor] if sponsor else [],
        "inn": " ".join(names).lower(),
        "_interventions": interventions,  # per la pipeline automatica; tolto prima di salvare
        "tag": tag,
        "title": head,
        "summary": {"en": title} if title else None,
        "explain": {"simple": simple, "technical": {"en": tech}},
        "facts": facts,
        "sources": [{"name": "ClinicalTrials.gov", "detail": nct, "url": f"https://clinicaltrials.gov/study/{nct}"}],
    }


def ctgov_global_items(since, today, cap_results, cap_started):
    """Studi di Fase 3 sponsorizzati dall'industria: risultati pubblicati e nuovi avvii nella finestra."""
    items = []
    base = "AREA[Phase]PHASE3 AND AREA[LeadSponsorClass]INDUSTRY"
    for s in ctgov_search(f"{base} AND AREA[ResultsFirstPostDate]RANGE[{since},MAX]", "ResultsFirstPostDate:desc", cap_results):
        d = (s["protocolSection"]["statusModule"].get("resultsFirstPostDateStruct") or {}).get("date")
        if d and since <= d <= today:
            it = _ctgov_item(s, "results", d)
            if it:
                items.append(it)
    for s in ctgov_search(f"{base} AND AREA[StartDate]RANGE[{since},MAX] AND AREA[StartDateType]ACTUAL", "StartDate:desc", cap_started):
        st = s["protocolSection"]["statusModule"].get("startDateStruct") or {}
        d = st.get("date")
        if d and st.get("type") == "ACTUAL" and since <= d <= today:
            it = _ctgov_item(s, "start", d)
            if it:
                items.append(it)
    return items


# ---------------------------------------------------------------- PubMed

TRIAL_PT = '("Clinical Trial, Phase III"[pt] OR "Randomized Controlled Trial"[pt])'
MAJOR_JOURNALS = ["N Engl J Med", "Lancet", "JAMA", "BMJ", "Nat Med", "Lancet Oncol", "J Clin Oncol", "JAMA Oncol",
                  "Lancet Neurol", "Lancet Diabetes Endocrinol", "Lancet Infect Dis", "Lancet Respir Med",
                  "Ann Oncol", "Blood", "Circulation", "Eur Heart J", "Lancet HIV", "Lancet Gastroenterol Hepatol"]


def pubmed_search(term, since, retmax):
    """Cerca su PubMed gli articoli inseriti dopo `since` e restituisce i riassunti (id, titolo, rivista…)."""
    q = urllib.parse.urlencode({"db": "pubmed", "retmode": "json", "retmax": str(retmax), "sort": "pub_date",
                                "term": term, "datetype": "edat", "mindate": since.replace("-", "/"), "maxdate": "3000"})
    ids = get_json(f"{EUTILS}esearch.fcgi?{q}")["esearchresult"]["idlist"]
    time.sleep(0.4)
    out = []
    for i in range(0, len(ids), 100):
        chunk = ids[i:i + 100]
        summ = get_json(f"{EUTILS}esummary.fcgi?db=pubmed&retmode=json&id={','.join(chunk)}")["result"]
        time.sleep(0.4)
        out += [summ[p] | {"pmid": p} for p in chunk if p in summ]
    return out


def pubmed_item(s, areas, drugs=(), companies=()):
    pmid = s["pmid"]
    title = clean(s.get("title")).rstrip(".")
    journal = s.get("source", "")
    authors = s.get("authors", [])
    first = authors[0]["name"] if authors else ""
    today = date.today().isoformat()
    try:
        iso = datetime.strptime(s.get("sortpubdate", "")[:10].replace("/", "-"), "%Y-%m-%d").date().isoformat()
    except ValueError:
        iso = today
    byline = f"{first}{' et al.' if len(authors) > 1 else ''} · {journal}"
    return {
        "id": f"pubmed-{pmid}",
        "key": f"pubmed:{pmid}",
        "type": "publication",
        "authority": "PUBMED",
        "date": min(iso, today),  # i numeri di rivista futuri non devono finire in cima al feed
        "areas": list(areas),
        "drugs": list(drugs),
        "companies": list(companies),
        "tag": {"it": "Pubblicazione", "en": "Publication"},
        "title": {"en": title},
        "summary": {"it": byline, "en": byline},  # autori e rivista: non si traducono
        "facts": [
            {"k": {"it": "Rivista", "en": "Journal"}, "v": journal},
            {"k": {"it": "Primo autore", "en": "First author"}, "v": first},
            {"k": "PMID", "v": pmid},
        ],
        "sources": [{"name": journal or "PubMed", "detail": f"PubMed {pmid}", "url": f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/"}],
    }


def pubmed_journal_items(since, cap):
    """Studi randomizzati e di Fase 3 pubblicati sulle principali riviste mediche, su qualsiasi farmaco."""
    journals = " OR ".join(f'"{j}"[ta]' for j in MAJOR_JOURNALS)
    found = pubmed_search(f"({journals}) AND {TRIAL_PT}", since, cap)
    return [pubmed_item(s, areas_from(s.get("title"))) for s in found]


def pubmed_items(drug, since):
    term = f'{drug["inn"]}[tiab] AND ("Clinical Trial, Phase III"[pt] OR "Randomized Controlled Trial"[pt] OR "Clinical Trial, Phase II"[pt])'
    return [pubmed_item(s, drug.get("areas", []), [drug["id"]], drug.get("companies", []))
            for s in pubmed_search(term, since, 5)]


# ---------------------------------------------------------------- Traduzione (Gemini o DeepL)
#
# I testi ufficiali (indicazioni, meccanismo, avvertenze, titoli di studi e pubblicazioni) sono in inglese.
# Vengono tradotti in italiano dal primo servizio configurato:
#   GEMINI_API_KEY  → Google Gemini (modello in GEMINI_MODEL, predefinito DEFAULT_GEMINI_MODEL)
#   DEEPL_API_KEY   → DeepL
# BIONEWS_TRANSLATOR=gemini|deepl sceglie esplicitamente se le chiavi sono entrambe presenti.
#
# Ogni traduzione passa un controllo: tutti i numeri del testo originale (dosi, percentuali, date,
# riferimenti) devono comparire anche nella traduzione e la lunghezza deve essere plausibile.
# Se il controllo fallisce il testo resta in inglese.
#
# Ogni testo viene tradotto una sola volta e salvato in data/state/translations.json:
# le esecuzioni successive traducono solo i testi nuovi. Senza chiave si usano le traduzioni già salvate.

TRANSLATIONS = STATE / "translations.json"
DEFAULT_GEMINI_MODEL = "gemini-3.8-flash"
GEMINI_BATCH = int(os.environ.get("GEMINI_BATCH", "6"))          # testi per richiesta
GEMINI_TIMEOUT = int(os.environ.get("GEMINI_TIMEOUT", "240"))    # secondi di attesa per risposta
GEMINI_PAUSE = float(os.environ.get("GEMINI_PAUSE", "4"))        # pausa tra richieste (limiti del piano gratuito)
GEMINI_RETRIES = 3     # nuovi tentativi se Gemini è saturo; il servizio di traduzione su richiesta ne usa meno
GEMINI_MAX_WAIT = 60   # attesa massima tra un tentativo e l'altro, in secondi
# "on_demand" (predefinito): si traduce solo quando qualcuno tocca "Traduci" nell'app; "auto": a ogni aggiornamento.
TRANSLATE_MODE = os.environ.get("BIONEWS_TRANSLATE", "on_demand").strip().lower() or "on_demand"
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
HEADINGS_IT = {
    "Mechanism of action": "Meccanismo d'azione",
    "Indications and usage": "Indicazioni d'uso",
    "Therapeutic indication": "Indicazione terapeutica",
}
TRANSLATABLE = ("title", "summary", "indication", "warning")

GEMINI_INSTRUCTIONS = """You are a professional medical and regulatory translator.
Translate each English text in the JSON array into Italian, for Italian readers of drug-regulatory and clinical-research news.
Rules:
- Translate faithfully and completely. Do not summarise, explain, add, reorder or omit anything.
- Keep every number, percentage, dose, unit, date, section reference and identifier (NCT, NDA, BLA, PMID) exactly as written, in digits.
- Keep drug names (INN and brand names), gene and protein names, and trial acronyms unchanged.
- Use standard Italian medical and regulatory terminology (for example "reazioni avverse", "riassunto delle caratteristiche del prodotto", "in combinazione con").
- Keep text that is in capital letters in capital letters.
Return only a JSON array of strings, with exactly the same number of items and in the same order as the input."""


class Translator:
    def __init__(self, name, fn, batch, pause=0.5):
        self.name, self.fn, self.batch, self.pause = name, fn, batch, pause


def deepl_translate(texts, key):
    host = "api-free.deepl.com" if key.endswith(":fx") else "api.deepl.com"
    body = json.dumps({"text": texts, "source_lang": "EN", "target_lang": "IT"}).encode("utf-8")
    req = urllib.request.Request(f"https://{host}/v2/translate", data=body, method="POST", headers={
        **UA, "Content-Type": "application/json", "Authorization": f"DeepL-Auth-Key {key}"})
    with urllib.request.urlopen(req, timeout=90) as r:
        return [t["text"] for t in json.loads(r.read())["translations"]]


def gemini_translate(texts, key, model):
    body = json.dumps({
        "systemInstruction": {"parts": [{"text": GEMINI_INSTRUCTIONS}]},
        "contents": [{"role": "user", "parts": [{"text": json.dumps(texts, ensure_ascii=False)}]}],
        "generationConfig": {"responseMimeType": "application/json"},
    }).encode("utf-8")
    req = urllib.request.Request(GEMINI_URL.format(model=model), data=body, method="POST", headers={
        **UA, "Content-Type": "application/json", "x-goog-api-key": key})
    for attempt in range(GEMINI_RETRIES + 1):
        try:
            with urllib.request.urlopen(req, timeout=GEMINI_TIMEOUT) as r:
                data = json.loads(r.read())
            break
        except urllib.error.HTTPError as e:
            # 429/500/503: limiti del piano gratuito o servizio occupato → attesa e nuovo tentativo.
            if e.code in (429, 500, 503) and attempt < GEMINI_RETRIES:
                time.sleep(min(20 * (attempt + 1), GEMINI_MAX_WAIT))
                continue
            detail = e.read().decode("utf-8", "ignore")[:300]
            raise RuntimeError(f"Gemini HTTP {e.code} ({model}): {detail}") from None
        except (TimeoutError, OSError) as e:
            # Risposta lenta o connessione interrotta: si riprova qualche volta prima di arrendersi.
            if attempt < GEMINI_RETRIES:
                log(f"  Gemini non ha risposto in tempo ({e}), nuovo tentativo…")
                time.sleep(min(10 * (attempt + 1), GEMINI_MAX_WAIT))
                continue
            raise RuntimeError(f"Gemini ({model}): {e}") from None
    parts = data["candidates"][0]["content"]["parts"]
    out = json.loads("".join(p.get("text", "") for p in parts))
    if not isinstance(out, list) or len(out) != len(texts):
        raise RuntimeError("Gemini ha restituito un numero di testi diverso da quello inviato")
    return [str(x) for x in out]


def pick_translator():
    gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
    deepl_key = os.environ.get("DEEPL_API_KEY", "").strip()
    choice = os.environ.get("BIONEWS_TRANSLATOR", "").strip().lower()
    if gemini_key and choice in ("", "gemini"):
        model = os.environ.get("GEMINI_MODEL", "").strip() or DEFAULT_GEMINI_MODEL
        # Blocchi piccoli: con testi lunghi un blocco grande può superare il tempo di risposta.
        return Translator(f"Gemini ({model})", lambda t: gemini_translate(t, gemini_key, model),
                          batch=GEMINI_BATCH, pause=GEMINI_PAUSE)
    if deepl_key and choice in ("", "deepl"):
        return Translator("DeepL", lambda t: deepl_translate(t, deepl_key), batch=40)
    return None


NUM_RE = re.compile(r"\d+(?:[.,   ]\d+)*")


def _numbers(s):
    # "3,000" e "3.000" → "3000"; "0.5" e "0,5" → "05": confronta solo le cifre.
    return sorted(re.sub(r"\D", "", m) for m in NUM_RE.findall(s))


def check_translation(src, out):
    """Motivo del rifiuto, oppure None se la traduzione è accettabile."""
    if not out or not out.strip():
        return "vuota"
    ratio = len(out) / max(len(src), 1)
    if len(src) > 40 and not 0.7 <= ratio <= 1.8:
        return f"lunghezza anomala ({ratio:.2f}x)"
    missing = list(_numbers(src))
    for n in _numbers(out):
        if n in missing:
            missing.remove(n)
    if missing:
        return "numeri mancanti: " + ", ".join(missing[:5])
    return None


def text_key(s):
    return hashlib.sha1(s.encode("utf-8")).hexdigest()


def _cached(cache, s):
    v = cache.get(text_key(s))
    return v if v is None or isinstance(v, dict) else {"text": v, "by": "DeepL"}


def _paragraphs_to_translate(paras):
    return [p for p in paras if p and not p.startswith("## ")]


def translate_items(items, translator=None, max_chars=150_000):
    """Aggiunge la versione italiana ai campi solo in inglese. Restituisce statistiche."""
    cache = json.loads(TRANSLATIONS.read_text(encoding="utf-8")) if TRANSLATIONS.exists() else {}

    # 1. Raccoglie i testi inglesi senza traduzione.
    wanted = {}
    for it in items:
        for f in TRANSLATABLE:
            v = it.get(f)
            if isinstance(v, dict) and v.get("en") and "it" not in v:
                wanted[text_key(v["en"])] = v["en"]
        tech = (it.get("explain") or {}).get("technical") or {}
        if tech.get("en") and "it" not in tech:
            for p in _paragraphs_to_translate(tech["en"]):
                wanted[text_key(p)] = p

    # 2. Traduce quelli non ancora in cache, entro il limite di caratteri, e controlla ogni risultato.
    missing = [(k, s) for k, s in wanted.items() if k not in cache]
    sent_chars, rejected, error, failures = 0, 0, None, 0
    if translator and missing:
        todo = []
        for k, s in missing:
            if sent_chars + len(s) > max_chars:
                log(f"  limite di {max_chars} caratteri raggiunto: il resto alla prossima esecuzione")
                break
            todo.append((k, s))
            sent_chars += len(s)
        for i in range(0, len(todo), translator.batch):
            chunk = todo[i:i + translator.batch]
            try:
                out = translator.fn([s for _, s in chunk])
                failures = 0
            except Exception as e:
                # Le traduzioni già ottenute restano valide: si passa al blocco successivo e
                # quelli falliti si ritentano al prossimo aggiornamento. Dopo 3 errori di fila ci si ferma.
                error = str(e)[:300]
                failures += 1
                log("  ERRORE traduzione:", error)
                if failures >= 3:
                    log("  troppi errori di fila: il resto alla prossima esecuzione")
                    break
                continue
            for (k, src), tr in zip(chunk, out):
                problem = check_translation(src, tr)
                if problem:
                    rejected += 1
                    log(f"  scartata ({problem}): {src[:70]}…")
                    continue
                cache[k] = {"text": tr, "by": translator.name}
            write_json(TRANSLATIONS, cache)
            time.sleep(translator.pause)

    # 3. Applica le traduzioni disponibili.
    n_items = 0
    for it in items:
        done, by = [], set()
        for f in TRANSLATABLE:
            v = it.get(f)
            if isinstance(v, dict) and v.get("en") and "it" not in v:
                c = _cached(cache, v["en"])
                if c:
                    v["it"] = c["text"]
                    done.append(f)
                    by.add(c["by"])
        tech = (it.get("explain") or {}).get("technical") or {}
        if tech.get("en") and "it" not in tech:
            out = []
            for p in tech["en"]:
                if p.startswith("## "):
                    out.append("## " + HEADINGS_IT.get(p[3:], p[3:]))
                    continue
                c = _cached(cache, p)
                if not c:
                    break
                out.append(c["text"])
                by.add(c["by"])
            else:
                tech["it"] = out
                done.append("explain")
        if done:
            prev = it.get("translated") or {}
            by |= set(filter(None, (prev.get("by") or "").split(" · ")))
            it["translated"] = {"by": " · ".join(sorted(by)), "fields": list(dict.fromkeys(prev.get("fields", []) + done))}
            n_items += 1
    still = sum(1 for k in wanted if k not in cache)
    stats = {"items": n_items, "charsSent": sent_chars, "rejected": rejected, "pending": still}
    if error:
        stats["error"] = error
    return stats


# ---------------------------------------------------------------- Pipeline automatica
#
# Oltre ai farmaci di drugs.base.json, la pipeline si costruisce da sola con:
#  - i farmaci sperimentali degli studi industriali di Fase 2 e 3 attivi e aggiornati di recente;
#  - i farmaci delle notizie (approvazioni FDA ed EMA, nuove indicazioni, studi di Fase 3).
# Per ciascuno si cerca lo stato regolatorio (dataset EMA e openFDA, con cache) e si calcola la fase.

SKIP_WORDS = ("placebo", "vehicle", "saline", "standard of care", "standard care", "best supportive", "comparator",
              "investigator", "chemotherapy", "sham", "usual care", "background", "hyaluronidase", "radiation",
              "radiotherapy", "surgery", "control", "physician's choice", "treatment of choice", "diet", "exercise")
SALTS_RE = re.compile(r"\b(hydrochloride|dihydrochloride|hcl|sodium|potassium|mesylate|dimesylate|tartrate|malate|acetate|"
                      r"fumarate|maleate|succinate|citrate|sulfate|sulphate|phosphate|besylate|tosylate|bromide|chloride|"
                      r"monohydrate|hemihydrate|calcium|magnesium|meglumine|trifluoroacetate)\b")
FORMS_RE = re.compile(r"\b(injection|injectable|for injection|tablets?|capsules?|oral|orally|solution|subcutaneous|"
                      r"intravenous|iv|sc|im|infusion|cream|gel|ointment|ophthalmic|suspension|powder|nasal spray|spray|"
                      r"inhalation|inhaler|patch|extended[- ]release|delayed[- ]release|fdc|fixed[- ]dose|combination|"
                      r"high[- ]dose|low[- ]dose|dose \w+|regimen \w+|arm \w+|cohort \w+|part \w+|daily|weekly|"
                      r"monthly|once|twice|matching|co[- ]formulated|formulation|drug product|biosimilar)\b")
DOSE_RE = re.compile(r"\b\d+(\.\d+)?\s*(mg|mcg|µg|ug|g|ml|mg/kg|mg/m2|iu|units?|%|mg/ml)\b.*$")
CODE_RE = re.compile(r"^([a-z]{1,6})[- ]?([a-z]?\d{2,}[a-z0-9-]*)$")
INN_RE = re.compile(r"(mab|bart|tug|mig|nib|tinib|ib|tide|stat|vir|cel|gene|sen|siran|cept|kinra|limus|tecan|dotin|"
                    r"zole|flozin|gliptin|platin|taxel|lutamide|terone|grastim|poetin|parin|sartan|olol|setron|triptan|"
                    r"afil|oxacin|mycin|cillin|cycline|fungin|lukast|tidine|prazole|dustat|imod|copan|domide|ermin|"
                    r"strant|ilast|milast|plase|alfa|beta|pegol|cabtagene|leucel|vec|anib|ciclib|parib|rafenib|"
                    r"lisib|degib|metinib|sertib|tansine|deruxtecan|govitecan|guraxetan|tetraxetan|plimab|limab|"
                    r"glutide|glipron|amide|apine|oxetine|pram|gepant|lintide|tirome|sibart|virine|meline|cogene|"
                    r"vimab|rsen|siran|sentan|toclax|mostat|zomib|cabtagene|orsen)$")
NOT_INN = {"therapy", "treatment", "standard", "regimen", "combination", "control", "monotherapy", "maintenance",
           "induction", "adjuvant", "neoadjuvant", "active", "placebo", "matching", "vaccine", "dose", "inhibitor"}
OLD_APPROVAL_CUTOFF = "2015-01-01"  # farmaci approvati prima e senza notizie regolatorie: non sono "pipeline"


def drug_key(name):
    return re.sub(r"[^a-z0-9]", "", (name or "").lower())


def _clean_candidate(part):
    s = DOSE_RE.sub("", part)
    s = SALTS_RE.sub(" ", s)
    s = FORMS_RE.sub(" ", s)
    s = re.sub(r"[^a-z0-9\- ]", " ", s)
    s = " ".join(s.split()).strip("- ")
    if not s or any(w in s for w in SKIP_WORDS):
        return None
    m = CODE_RE.match(s)
    if m:  # codice di sviluppo, es. "vk2735", "imvt-1402", "alks 2680"
        return {"display": s.upper(), "code": True}
    words = s.split()
    for i, w in enumerate(words):
        if len(w) >= 6 and w not in NOT_INN and INN_RE.search(w):
            name = w
            # coniugati e nomi composti: "telisotuzumab vedotin", "zadavotide guraxetan"
            if i + 1 < len(words) and len(words[i + 1]) >= 5 and INN_RE.search(words[i + 1]) and words[i + 1] not in NOT_INN:
                name = f"{w} {words[i + 1]}"
            return {"display": name.capitalize(), "code": False}
    return None


def parse_drug_names(text):
    """Da un nome d'intervento ('Orforglipron (LY3502970) 12 mg', 'DOR/ISL') ai principi attivi riconoscibili."""
    s = (text or "").lower().replace("®", "").replace("™", "")
    s = re.sub(r"\[.*?\]", " ", s)
    inside = re.findall(r"\((.*?)\)", s)
    s = re.sub(r"\(.*?\)", " ", s)
    found = []
    for part in re.split(r"\s*(?:\+|/|,|;|\band\b|\bplus\b|\bwith\b|\bor\b|\bfollowed by\b)\s*", s):
        c = _clean_candidate(part)
        if c:
            found.append(c)
    extra = [c for c in (_clean_candidate(x) for x in inside) if c]
    return found, extra


def intervention_drugs(interv):
    """Un intervento → elenco di farmaci {display, aliases}. Usa anche gli "altri nomi" (codice ↔ nome ufficiale)."""
    main, extra = parse_drug_names(interv.get("name"))
    others = []
    for o in interv.get("other", []):
        f, e = parse_drug_names(o)
        others += f + e
    if len(main) == 1:
        cands = main + extra + others
        named = [c for c in cands if not c["code"]]
        display = (named[0] if named else main[0])["display"]
        return [{"display": display, "aliases": list(dict.fromkeys(c["display"] for c in cands))}]
    if not main:  # es. "DOR/ISL": i nomi veri sono negli "altri nomi"
        return [{"display": c["display"], "aliases": [c["display"]]} for c in others if not c["code"]]
    return [{"display": c["display"], "aliases": [c["display"]]} for c in main]


def ctgov_pipeline_studies(since, cap_p3, cap_p2):
    """Studi industriali di Fase 3 e di Fase 2 attivi, aggiornati nella finestra temporale."""
    active = "AREA[OverallStatus](RECRUITING OR ACTIVE_NOT_RECRUITING OR NOT_YET_RECRUITING OR ENROLLING_BY_INVITATION)"
    base = f"AREA[LeadSponsorClass]INDUSTRY AND {active} AND AREA[LastUpdatePostDate]RANGE[{since},MAX]"
    return (ctgov_search(f"AREA[Phase]PHASE3 AND {base}", "LastUpdatePostDate:desc", cap_p3)
            + ctgov_search(f"AREA[Phase]PHASE2 AND NOT AREA[Phase]PHASE3 AND {base}", "LastUpdatePostDate:desc", cap_p2))


class DrugRegistry:
    def __init__(self, base_drugs):
        self.alias = {}       # chiave normalizzata → id
        self.records = {}     # id → scheda dei farmaci scoperti in automatico
        self.base_ids = set()
        for d in base_drugs:
            self.base_ids.add(d["id"])
            for a in [d["id"], d["inn"], *(d.get("brands") or [])]:
                if drug_key(a):
                    self.alias[drug_key(a)] = d["id"]

    def resolve(self, display, aliases=()):
        for a in (display, *aliases):
            k = drug_key(a)
            if k in self.alias:
                return self.alias[k]
        return None

    def get(self, display, aliases=()):
        found = self.resolve(display, aliases)
        if found:
            return found
        did = slug(display)
        if did in self.records or did in self.base_ids:
            did = f"{did}-{len(self.records)}"
        self.records[did] = {
            "id": did, "inn": display, "brands": [], "companies": Counter(), "areas": set(), "trials": {},
            "events": [], "aliases": set(), "lastActivity": "", "origin": "auto", "regulatory": False,
        }
        for a in (display, *aliases):
            if drug_key(a) and len(drug_key(a)) >= 4:
                self.alias.setdefault(drug_key(a), did)
                self.records[did]["aliases"].add(a)
        return did

    def touch(self, did, date_iso):
        r = self.records.get(did)
        if r and date_iso and date_iso > r["lastActivity"]:
            r["lastActivity"] = date_iso


def add_study_to_registry(reg, study):
    p = study.get("protocolSection", {})
    ident, status = p.get("identificationModule", {}), p.get("statusModule", {})
    phases = (p.get("designModule") or {}).get("phases") or []
    rank = max([PHASE_RANK.get(x, 0) for x in phases] or [0])
    sponsor = clean(p.get("sponsorCollaboratorsModule", {}).get("leadSponsor", {}).get("name"))
    conditions = (p.get("conditionsModule") or {}).get("conditions", [])[:4]
    areas = set(areas_from(f"{' '.join(conditions)} {ident.get('briefTitle', '')}")) - {"other"}
    updated = (status.get("lastUpdatePostDateStruct") or {}).get("date") or ""
    ids = []
    for interv in experimental_interventions(study):
        for dd in intervention_drugs(interv):
            did = reg.get(dd["display"], dd["aliases"])
            ids.append(did)
            r = reg.records.get(did)
            if not r:
                continue  # farmaco già in drugs.base.json: i suoi studi li gestisce la parte dedicata
            r["trials"][ident.get("nctId")] = {"nct": ident.get("nctId"), "acronym": ident.get("acronym"),
                                                "phases": phases, "status": status.get("overallStatus"), "rank": rank}
            if sponsor:
                r["companies"][sponsor] += 1
            r["areas"] |= areas
            reg.touch(did, updated)
    return ids


def fda_first_approval(name, cache, budget, today):
    """Prima approvazione FDA di un principio attivo (cache di 30 giorni in state/fda_status.json)."""
    k = drug_key(name)
    c = cache.get(k)
    if c and c.get("checked", "") >= (today - timedelta(days=30)).isoformat():
        return c
    if budget["left"] <= 0:
        return c
    budget["left"] -= 1
    res = fda_query(f'products.active_ingredients.name:"{name}"', limit=50)
    time.sleep(0.2)
    best = None
    for r in res.get("results", []):
        appno = r.get("application_number", "")
        if not (appno.startswith("NDA") or appno.startswith("BLA")):
            continue
        for s in r.get("submissions", []):
            if s.get("submission_type") == "ORIG" and s.get("submission_status") == "AP":
                d = ymd_to_iso(s.get("submission_status_date"))
                if d and (not best or d < best["date"]):
                    brand = ((r.get("openfda", {}).get("brand_name")) or [p.get("brand_name") for p in r.get("products", [])] or [""])[0]
                    best = {"status": "approved", "date": d, "ref": appno, "url": drugs_fda_url(appno),
                            "brand": brand.title() if brand.isupper() else brand}
    cache[k] = {**(best or {"status": "none"}), "checked": today.isoformat()}
    return cache[k]


def build_auto_pipeline(reg, records_ema, items, studies, today, fda_budget):
    """Collega notizie e studi ai farmaci e restituisce le schede dei farmaci scoperti in automatico."""
    # 1. Studi della pipeline (non finiscono nel feed).
    for st in studies:
        add_study_to_registry(reg, st)

    # 2. Notizie: approvazioni, pareri, nuove indicazioni, studi di Fase 3.
    for it in items:
        ids = []
        if it.get("_interventions"):
            for interv in it["_interventions"]:
                for dd in intervention_drugs(interv):
                    ids.append(reg.get(dd["display"], dd["aliases"]))
        elif it.get("authority") in ("FDA", "EMA") and it.get("inn"):
            cands = parse_drug_names(it["inn"])[0]
            if not cands and re.fullmatch(r"[a-z]{6,}", it["inn"].strip().lower()):
                cands = [{"display": it["inn"].strip().capitalize(), "code": False}]  # es. "ribitol"
            for dd in cands:
                did = reg.get(dd["display"], [it.get("brand") or ""])
                ids.append(did)
                r = reg.records.get(did)
                if r:
                    r["regulatory"] = True
                    if it.get("brand") and it["brand"] not in r["brands"]:
                        r["brands"].append(it["brand"])
        elif it.get("authority") == "PUBMED":
            title = norm_title = " ".join(re.findall(r"[a-z0-9-]+", (it["title"].get("en") or "").lower()))
            for w in set(norm_title.split()):
                did = reg.alias.get(drug_key(w)) if len(w) >= 6 else None
                if did:
                    ids.append(did)
        for did in dict.fromkeys(ids):
            if did not in it["drugs"]:
                it["drugs"].append(did)
            r = reg.records.get(did)
            if not r:
                continue
            r["areas"] |= set(it.get("areas", [])) - {"other"}
            for c in it.get("companies", []):
                r["companies"][c] += 1
            reg.touch(did, it["date"])
            label = pick_label(it)
            if label and it.get("authority") != "PUBMED":
                r["events"].append({"date": it["date"], "authority": it["authority"], "label": label,
                                    "url": (it.get("sources") or [{}])[0].get("url")})

    # 3. Stato regolatorio e fase.
    cache_path = STATE / "fda_status.json"
    cache = json.loads(cache_path.read_text(encoding="utf-8")) if cache_path.exists() else {}
    budget = {"left": fda_budget}
    out = []
    for did, r in reg.records.items():
        code_only = bool(CODE_RE.match(r["inn"].lower()))
        ema, ema_ms = (ema_status_for(records_ema, r["inn"]) if not code_only and records_ema else (None, []))
        fda = None
        if not code_only:
            f = fda_first_approval(r["inn"], cache, budget, today)
            if f and f.get("status") == "approved":
                fda = {k: f[k] for k in ("status", "date", "ref", "url")}
                if f.get("brand") and f["brand"] not in r["brands"]:
                    r["brands"].append(f["brand"])
        # Farmaci affermati (approvati prima del 2015 negli USA o nella UE) senza novità regolatorie:
        # sono terapie di base usate negli studi, non pipeline.
        first_ok = min([x["date"] for x in (fda, ema) if x and x.get("status") in ("approved", "authorised") and x.get("date")] or ["9999"])
        if first_ok < OLD_APPROVAL_CUTOFF and not r["regulatory"]:
            continue
        if ema and ema.get("ref") and ema["ref"] not in r["brands"]:
            r["brands"].append(ema["ref"])
        rank = max([t["rank"] for t in r["trials"].values()] or [0])
        if not rank and any(e["authority"] == "CTGOV" for e in r["events"]):
            rank = 3
        d = {"fda": fda, "ema": ema}
        phase = compute_phase({**d, "trials": [{"rank": rank}]})
        if phase == "preclinical" and ema:
            phase = "filed"  # domanda presentata all'EMA, anche se con parere negativo
        if phase == "preclinical":
            continue  # nessuna informazione utile sulla fase
        milestones = list(r["events"])
        if fda:
            milestones.append({"date": fda["date"], "authority": "FDA", "url": fda["url"],
                               "label": {"it": f"Prima approvazione FDA ({fda['ref']})", "en": f"First FDA approval ({fda['ref']})"}})
        milestones = merge_milestones([], milestones + ema_ms)[-12:]
        trials = sorted(r["trials"].values(), key=lambda t: (-t["rank"], t["status"] != "RECRUITING", t["nct"]))[:8]
        companies = [c for c, _ in r["companies"].most_common(3)]
        out.append({
            "id": did, "inn": r["inn"], "brands": r["brands"][:4], "company": companies[0] if companies else "",
            "companies": companies, "areas": sorted(r["areas"]) or ["other"], "phase": phase,
            "fda": fda, "ema": ema, "milestones": milestones, "trials": trials, "aliases": sorted(r["aliases"])[:8],
            "lastActivity": r["lastActivity"], "origin": "auto", "asOf": today.isoformat(),
        })
    write_json(cache_path, cache)
    log(f"  openFDA: {fda_budget - budget['left']} nuove verifiche di approvazione (cache: {len(cache)})")
    return out


def pick_label(it):
    t = it.get("title") or {}
    return {k: v for k, v in t.items() if k in ("it", "en")} or None


# ---------------------------------------------------------------- main

def merge_milestones(base, extra):
    seen = {(m["date"], m.get("authority"), json.dumps(m.get("label"), sort_keys=True)) for m in base}
    seen_da = {(m["date"], m.get("authority")) for m in base}
    out = list(base)
    for m in extra:
        if (m["date"], m.get("authority")) in seen_da:
            continue  # la tappa curata a mano ha la precedenza
        k = (m["date"], m.get("authority"), json.dumps(m.get("label"), sort_keys=True))
        if k not in seen:
            out.append(m)
            seen.add(k)
    return sorted(out, key=lambda m: m["date"])


def compute_phase(d):
    if (d.get("fda") or {}).get("status") == "approved" or (d.get("ema") or {}).get("status") == "authorised":
        return "approved"
    if (d.get("ema") or {}).get("status") == "opinion":
        return "filed"
    rank = max([t.get("rank", 0) for t in d.get("trials", [])] or [0])
    return PHASE_KEY.get(rank, d.get("phase") or "preclinical")


def attach_drugs(items, drugs):
    """Collega le notizie ai farmaci monitorati in base al principio attivo."""
    for it in items:
        inn = (it.pop("inn", "") or "").lower()
        if not inn:
            continue
        for d in drugs:
            if d["inn"].lower() in inn:
                if d["id"] not in it["drugs"]:
                    it["drugs"].append(d["id"])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=90, help="finestra temporale delle notizie (giorni)")
    ap.add_argument("--include-generics", action="store_true", help="includi generici e biosimilari EMA")
    ap.add_argument("--max-chars", type=int, default=150_000, help="massimo di caratteri da tradurre per esecuzione")
    ap.add_argument("--max-ctgov-results", type=int, default=200, help="massimo di studi di Fase 3 con risultati")
    ap.add_argument("--max-ctgov-started", type=int, default=120, help="massimo di nuovi studi di Fase 3")
    ap.add_argument("--max-pubmed", type=int, default=150, help="massimo di articoli dalle principali riviste")
    ap.add_argument("--max-pipeline-p3", type=int, default=400, help="studi di Fase 3 attivi per la pipeline")
    ap.add_argument("--max-pipeline-p2", type=int, default=300, help="studi di Fase 2 attivi per la pipeline")
    ap.add_argument("--fda-checks", type=int, default=250, help="nuove verifiche di approvazione su openFDA per esecuzione")
    args = ap.parse_args()

    today = date.today()
    since = (today - timedelta(days=args.days)).isoformat()
    until = today.isoformat()
    STATE.mkdir(parents=True, exist_ok=True)

    base = json.loads((DATA / "drugs.base.json").read_text(encoding="utf-8"))["drugs"]
    prev_path = STATE / "ctgov.json"
    previous = json.loads(prev_path.read_text(encoding="utf-8")) if prev_path.exists() else {}
    meta = {"updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "windowDays": args.days, "sources": {}}
    items = []

    # EMA
    try:
        log("EMA: scarico il dataset dei medicinali…")
        records = ema_records()
        ema_news = ema_items(records, since, args.include_generics)
        items += ema_news
        meta["sources"]["ema"] = {"ok": True, "items": len(ema_news)}
        log(f"  {len(ema_news)} eventi dal {since}")
    except Exception as e:
        records = []
        meta["sources"]["ema"] = {"ok": False, "error": str(e)[:200]}
        log("  ERRORE EMA:", e)

    # FDA
    try:
        log("FDA: approvazioni originali (NDA innovative e BLA)…")
        fda_news = fda_items(since, until)
        # Le approvazioni FDA recentissime spesso non hanno ancora il foglietto su openFDA:
        # se lo stesso principio attivo è nel dataset EMA, se ne usa l'area terapeutica.
        ema_mesh = {clean(r.get("international_non_proprietary_name_common_name")).lower().split(" ")[0]:
                    (r.get("therapeutic_area_mesh") or "", r.get("orphan_medicine") == "Yes") for r in records}
        for it in fda_news:
            if it["areas"] == ["other"]:
                key = base_ingredient(it.get("inn", "")).split(" ")[0]
                if key in ema_mesh:
                    it["areas"] = areas_from(*ema_mesh[key])
        items += fda_news
        meta["sources"]["fda"] = {"ok": True, "items": len(fda_news)}
        log(f"  {len(fda_news)} approvazioni dal {since}")
    except Exception as e:
        meta["sources"]["fda"] = {"ok": False, "error": str(e)[:200]}
        log("  ERRORE FDA:", e)

    # Farmaci monitorati: stato regolatorio, studi, pubblicazioni
    drugs_out, snapshot = [], {}
    ct_count = pm_count = 0
    ct_ok = pm_ok = True
    for d in base:
        d = dict(d)
        q = d.get("query", {})
        extra_ms = []
        log(f"· {d['inn']}")
        if q.get("fda"):
            try:
                st, ms = fda_status_for(q["fda"])
                if st:
                    d["fda"] = st
                extra_ms += ms
            except Exception as e:
                log("  FDA:", e)
        if records and q.get("ema"):
            st, ms = ema_status_for(records, q["ema"])
            if st:
                d["ema"] = st
            extra_ms += ms
        if q.get("ctgov"):
            try:
                trials = ctgov_trials(q["ctgov"])
                prev_for_drug = {k: v for k, v in previous.items() if v.get("drug") == d["id"]}
                new_items = ctgov_items(d, trials, prev_for_drug, since, until)
                items += new_items
                ct_count += len(new_items)
                for tr in trials:
                    snapshot[tr["nct"]] = {"drug": d["id"], "status": tr["status"], "rank": tr["rank"]}
                top = sorted([t for t in trials if t["rank"] >= 2], key=lambda t: (-t["rank"], t["status"] != "RECRUITING", t["nct"]))[:6]
                d["trials"] = [{k: t[k] for k in ("nct", "acronym", "phases", "status", "rank")} for t in top]
                # Per la fase non contano gli studi ritirati prima di iniziare.
                d["trials_rank"] = max([t["rank"] for t in trials if t["status"] != "WITHDRAWN"] or [0])
            except Exception as e:
                ct_ok = False
                log("  ClinicalTrials.gov:", e)
        try:
            pubs = pubmed_items(d, since)
            items += pubs
            pm_count += len(pubs)
        except Exception as e:
            pm_ok = False
            log("  PubMed:", e)

        d["milestones"] = merge_milestones(d.get("milestones", []), extra_ms)
        rank = d.pop("trials_rank", 0)
        d["phase"] = compute_phase({**d, "trials": [{"rank": rank}]})
        d.pop("query", None)
        d["asOf"] = today.isoformat()
        drugs_out.append(d)

    # Fonti generali, non limitate ai farmaci monitorati.
    try:
        log("FDA: nuove indicazioni (supplementi di efficacia)…")
        sup = fda_supplement_items(since, until)
        items += sup
        meta["sources"]["fda"]["items"] = meta["sources"].get("fda", {}).get("items", 0) + len(sup)
        log(f"  {len(sup)} nuove indicazioni")
    except Exception as e:
        log("  ERRORE FDA supplementi:", e)
    try:
        log("ClinicalTrials.gov: studi di Fase 3 con risultati o appena avviati…")
        ct = ctgov_global_items(since, until, args.max_ctgov_results, args.max_ctgov_started)
        items += ct
        ct_count += len(ct)
        log(f"  {len(ct)} studi")
    except Exception as e:
        ct_ok = False
        log("  ERRORE ClinicalTrials.gov:", e)
    try:
        log("PubMed: studi clinici sulle principali riviste…")
        pj = pubmed_journal_items(since, args.max_pubmed)
        items += pj
        pm_count += len(pj)
        log(f"  {len(pj)} articoli")
    except Exception as e:
        pm_ok = False
        log("  ERRORE PubMed:", e)

    meta["sources"]["ctgov"] = {"ok": ct_ok, "items": ct_count}
    meta["sources"]["pubmed"] = {"ok": pm_ok, "items": pm_count}

    # Pipeline automatica: farmaci dagli studi di Fase 2/3 attivi e dalle notizie.
    try:
        log("Pipeline: studi industriali di Fase 2 e 3 attivi…")
        studies = ctgov_pipeline_studies(since, args.max_pipeline_p3, args.max_pipeline_p2)
        reg = DrugRegistry(drugs_out)
        auto = build_auto_pipeline(reg, records, items, studies, today, args.fda_checks)
        drugs_out += auto
        meta["sources"]["pipeline"] = {"ok": True, "items": len(auto), "studies": len(studies)}
        log(f"  {len(auto)} farmaci scoperti in automatico da {len(studies)} studi")
    except Exception as e:
        meta["sources"]["pipeline"] = {"ok": False, "error": str(e)[:200]}
        log("  ERRORE pipeline automatica:", e)
    for it in items:
        it.pop("_interventions", None)

    attach_drugs(items, drugs_out)
    # I cambi di stato degli studi si vedono solo confrontando due esecuzioni:
    # quelli già rilevati vengono conservati finché restano nella finestra temporale.
    feed_path = OUT / "feed.json"
    if feed_path.exists():
        old_feed = json.loads(feed_path.read_text(encoding="utf-8")).get("items", [])
        items += [x for x in old_feed if x.get("authority") == "CTGOV" and x.get("date", "") >= since]
    # Elimina duplicati per chiave e ordina dal più recente.
    unique = {}
    for it in items:
        it = {k: v for k, v in it.items() if v is not None}
        unique.setdefault(it["key"], it)
    feed = sorted(unique.values(), key=lambda x: x["date"], reverse=True)

    # Prima si pubblicano i dati (con le traduzioni già in cache), poi si traduce il resto:
    # una traduzione lenta non lascia l'app senza dati aggiornati.
    translate_items(feed, None)
    write_json(OUT / "feed.json", {"generatedAt": meta["updatedAt"], "items": feed})
    write_json(OUT / "drugs.json", {"generatedAt": meta["updatedAt"], "drugs": drugs_out})
    write_json(OUT / "meta.json", meta)
    log(f"Dati pubblicati: {len(feed)} notizie automatiche.")

    # Traduzione in italiano dei testi ufficiali.
    # Traduzione in italiano dei testi ufficiali: in modalità "auto" a ogni aggiornamento,
    # altrimenti solo su richiesta dall'app (scripts/api.py). In entrambi i casi si applicano quelle già salvate.
    available = pick_translator()
    translator = available if TRANSLATE_MODE == "auto" else None
    log("Traduzione: " + (f"automatica con {translator.name}" if translator else
                          f"su richiesta ({available.name})" if available else
                          "nessuna chiave (GEMINI_API_KEY o DEEPL_API_KEY), uso solo le traduzioni salvate"))
    st = translate_items(feed, translator, args.max_chars)
    meta["sources"]["translation"] = {"ok": not st.get("error"), "mode": TRANSLATE_MODE,
                                      "provider": available.name if available else None,
                                      "available": bool(available), "enabled": bool(available), **st}
    log(f"  {st['items']} notizie con traduzioni, {st['charsSent']} caratteri inviati, "
        f"{st['rejected']} scartate dal controllo, {st['pending']} testi in attesa")

    write_json(OUT / "feed.json", {"generatedAt": meta["updatedAt"], "items": feed})
    write_json(OUT / "drugs.json", {"generatedAt": meta["updatedAt"], "drugs": drugs_out})
    write_json(OUT / "meta.json", meta)
    if snapshot:
        write_json(prev_path, snapshot)
    log(f"Fatto: {len(feed)} notizie automatiche, {len(drugs_out)} farmaci monitorati.")


if __name__ == "__main__":
    main()
