// Ricerca intelligente: capisce italiano e inglese, farmaci, target e categorie,
// e ordina i risultati per pertinenza.
import { pick, daysAgo } from './util.js';

/*
 * Concetti: ogni voce collega i modi di dire una cosa (italiano e inglese) alle parole che si trovano
 * nei testi ufficiali, quasi sempre in inglese, ed eventualmente a un'area terapeutica o a un tipo di notizia.
 *  keys: come può scriverlo l'utente · terms: cosa cercare nei testi · area/type: filtro equivalente
 */
const CONCEPTS = [
  // Aree e malattie
  { keys: ['cancro', 'cancri', 'tumore', 'tumori', 'neoplasia', 'neoplasie', 'oncologia', 'oncologico', 'oncologici', 'cancer', 'tumor', 'tumour', 'oncology'],
    terms: ['cancer', 'tumor', 'tumour', 'carcinoma', 'neoplasm', 'oncolog', 'malignan', 'metasta', 'lymphoma', 'leukemia', 'leukaemia', 'myeloma', 'sarcoma', 'melanoma', 'glioma', 'nsclc'], area: 'oncology' },
  { keys: ['tumore al polmone', 'tumore del polmone', 'cancro al polmone', 'cancro del polmone', 'polmone', 'lung cancer', 'nsclc'], terms: ['lung=', 'lungs=', 'lung cancer', 'nsclc', 'sclc', 'polmon'] },
  { keys: ['tumore al seno', 'cancro al seno', 'carcinoma mammario', 'seno', 'mammella', 'mammario', 'breast cancer', 'breast'], terms: ['breast', 'mammar', 'seno'] },
  { keys: ['prostata', 'prostate'], terms: ['prostat'] },
  { keys: ['colon', 'colorettale', 'colon retto', 'colorectal'], terms: ['colorectal', 'colon', 'rectal', 'colorett'] },
  { keys: ['pancreas', 'pancreatico', 'pancreatic'], terms: ['pancrea'] },
  { keys: ['leucemia', 'leucemie', 'leukemia'], terms: ['leukemia', 'leukaemia', 'leucemi'] },
  { keys: ['linfoma', 'linfomi', 'lymphoma'], terms: ['lymphoma', 'linfom'] },
  { keys: ['mieloma', 'myeloma'], terms: ['myeloma', 'mielom'] },
  { keys: ['ovaio', 'ovarico', 'ovarian'], terms: ['ovar'] },
  { keys: ['vescica', 'uroteliale', 'bladder'], terms: ['bladder', 'urothelial', 'vescic'] },
  { keys: ['stomaco', 'gastrico', 'gastric'], terms: ['gastric', 'stomach'] },
  { keys: ['cervello', 'glioma', 'glioblastoma', 'brain tumor'], terms: ['brain', 'glioma', 'glioblastoma', 'cerebr'] },

  { keys: ['hiv', 'aids'], terms: ['hiv', 'aids', 'antiretroviral', 'pre exposure prophylaxis', 'profilassi pre esposizione'] },
  { keys: ['epatite', 'hepatitis', 'hbv', 'hcv'], terms: ['hepatitis', 'hbv', 'hcv', 'epatit'] },
  { keys: ['covid', 'covid 19', 'sars cov 2', 'coronavirus'], terms: ['covid', 'sars cov', 'coronavirus'] },
  { keys: ['influenza', 'flu'], terms: ['influenza'] },
  { keys: ['vaccino', 'vaccini', 'vaccinazione', 'vaccine', 'vaccines'], terms: ['vaccin', 'immunization', 'immunisation'] },
  { keys: ['antibiotico', 'antibiotici', 'antibiotic', 'antibacterial'], terms: ['antibiotic', 'antibacterial', 'antimicrob', 'bacteri'] },
  { keys: ['infezione', 'infezioni', 'infettive', 'malattie infettive', 'infection', 'infectious'], terms: ['infection', 'infectious', 'infezion'], area: 'infectious' },
  { keys: ['rsv', 'virus respiratorio sinciziale'], terms: ['rsv', 'respiratory syncytial'] },
  { keys: ['tubercolosi', 'tuberculosis', 'tbc'], terms: ['tuberculosis'] },

  { keys: ['diabete', 'diabetico', 'diabetes', 'diabete di tipo 2', 'diabete tipo 2', 'type 2 diabetes'], terms: ['diabet', 'glycemic', 'hba1c', 'glicat'] },
  { keys: ['obesita', 'obeso', 'obesi', 'sovrappeso', 'dimagrimento', 'perdita di peso', 'obesity', 'weight loss', 'overweight'], terms: ['obes', 'overweight', 'weight loss', 'weight management', 'weight reduction', 'sovrappeso', 'peso corporeo'] },
  { keys: ['colesterolo', 'ipercolesterolemia', 'cholesterol', 'ldl'], terms: ['cholesterol', 'ldl', 'lipid', 'lipoprotein', 'colesterol'] },
  { keys: ['metabolismo', 'metabolico', 'metabolic'], terms: ['metabolic'], area: 'metabolic' },

  { keys: ['alzheimer', 'demenza', 'dementia'], terms: ['alzheimer', 'dementia', 'demenz'] },
  { keys: ['parkinson'], terms: ['parkinson'] },
  { keys: ['sclerosi multipla', 'multiple sclerosis'], terms: ['multiple sclerosis', 'sclerosi multipla'] },
  { keys: ['sla', 'als', 'sclerosi laterale amiotrofica'], terms: ['amyotrophic', 'als'] },
  { keys: ['epilessia', 'convulsioni', 'epilepsy', 'seizure'], terms: ['epilep', 'seizure'] },
  { keys: ['emicrania', 'migraine'], terms: ['migraine', 'emicrani'] },
  { keys: ['depressione', 'depression'], terms: ['depress'] },
  { keys: ['schizofrenia', 'schizophrenia', 'psicosi'], terms: ['schizophren', 'psychos'] },
  { keys: ['ansia', 'anxiety'], terms: ['anxiety', 'ansia'] },
  { keys: ['neurologia', 'neurologico', 'psichiatria', 'neurology', 'psychiatry'], terms: ['neurolog', 'psychiatr'], area: 'neurology' },

  { keys: ['cuore', 'cardiaco', 'cardiologia', 'cardiovascolare', 'heart', 'cardiac', 'cardiovascular'], terms: ['heart', 'cardiac', 'cardio', 'cardiovascular'], area: 'cardiovascular' },
  { keys: ['scompenso cardiaco', 'insufficienza cardiaca', 'heart failure'], terms: ['heart failure'] },
  { keys: ['ipertensione', 'pressione alta', 'hypertension'], terms: ['hypertension', 'blood pressure', 'ipertension'] },
  { keys: ['infarto', 'myocardial infarction'], terms: ['myocardial infarction', 'infarct'] },
  { keys: ['ictus', 'stroke'], terms: ['stroke', 'ictus'] },
  { keys: ['trombosi', 'anticoagulante', 'thrombosis', 'anticoagulant'], terms: ['thromb', 'anticoagul', 'embolism'] },
  { keys: ['fibrillazione atriale', 'atrial fibrillation'], terms: ['atrial fibrillation'] },

  { keys: ['artrite', 'artrite reumatoide', 'arthritis'], terms: ['arthritis', 'artrit'] },
  { keys: ['psoriasi', 'psoriasis'], terms: ['psoria'] },
  { keys: ['lupus'], terms: ['lupus'] },
  { keys: ['dermatite', 'dermatite atopica', 'eczema', 'atopic dermatitis'], terms: ['dermatitis', 'eczema', 'atopic'] },
  { keys: ['colite', 'crohn', 'mici', 'malattie infiammatorie intestinali', 'ibd'], terms: ['colitis', 'crohn', 'inflammatory bowel'] },
  { keys: ['autoimmune', 'autoimmuni', 'immunologia', 'immunology'], terms: ['autoimmun', 'immunolog'], area: 'immunology' },

  { keys: ['asma', 'asthma'], terms: ['asthma', 'asma'] },
  { keys: ['bpco', 'copd'], terms: ['copd', 'chronic obstructive'] },
  { keys: ['fibrosi cistica', 'cystic fibrosis'], terms: ['cystic fibrosis'] },
  { keys: ['respiratorio', 'polmonare', 'respiratory', 'pulmonary'], terms: ['respiratory', 'pulmonary'], area: 'respiratory' },

  { keys: ['anemia', 'anaemia'], terms: ['anemi', 'anaemi'] },
  { keys: ['emofilia', 'hemophilia', 'haemophilia'], terms: ['hemophilia', 'haemophilia', 'emofil'] },
  { keys: ['anemia falciforme', 'falciforme', 'sickle cell'], terms: ['sickle', 'falciform'] },
  { keys: ['talassemia', 'thalassemia', 'thalassaemia'], terms: ['thalass', 'talassem'] },
  { keys: ['ematologia', 'sangue', 'hematology'], terms: ['hematolog', 'haematolog', 'blood'], area: 'hematology' },

  { keys: ['fegato', 'epatico', 'cirrosi', 'liver', 'mash', 'nash'], terms: ['liver', 'hepatic', 'cirrhosis', 'steatohepatitis', 'mash', 'nash', 'fegat'] },
  { keys: ['reflusso', 'reflux'], terms: ['reflux', 'reflusso'] },
  { keys: ['intestino', 'bowel', 'gastroenterologia'], terms: ['bowel', 'intestin', 'gastro'], area: 'gastro' },
  { keys: ['occhio', 'occhi', 'oculare', 'vista', 'oftalmologia', 'eye', 'ocular'], terms: ['eye', 'ocular', 'ophthalm', 'retina', 'macular', 'occh'], area: 'ophthalmology' },
  { keys: ['maculopatia', 'degenerazione maculare', 'macular degeneration', 'amd'], terms: ['macular'] },
  { keys: ['glaucoma'], terms: ['glaucoma'] },
  { keys: ['rene', 'reni', 'renale', 'nefrologia', 'kidney', 'renal'], terms: ['kidney', 'renal', 'nephr'], area: 'nephrology' },
  { keys: ['osteoporosi', 'ossa', 'osso', 'osteoporosis', 'bone'], terms: ['osteopor', 'bone', 'fracture'] },
  { keys: ['malattie rare', 'malattia rara', 'rare disease', 'orfano', 'orphan'], terms: ['rare disease', 'orphan'], area: 'rare' },

  // Target e meccanismi
  { keys: ['glp 1', 'glp1', 'glp 1 ra', 'incretina', 'incretine', 'agonista glp 1'], terms: ['glp 1', 'glp1', 'incretin', 'semaglutide', 'tirzepatide', 'orforglipron', 'retatrutide', 'liraglutide'] },
  { keys: ['her2'], terms: ['her2', 'erbb2'] },
  { keys: ['egfr'], terms: ['egfr'] },
  { keys: ['kras'], terms: ['kras'] },
  { keys: ['pd 1', 'pd1', 'pd l1', 'pdl1', 'checkpoint', 'immunoterapia', 'immunotherapy'], terms: ['pd 1', 'pd l1', 'pd1', 'checkpoint', 'pembrolizumab', 'nivolumab', 'atezolizumab', 'durvalumab', 'cemiplimab', 'immunotherap'] },
  { keys: ['jak', 'jak inibitore', 'jak inhibitor'], terms: ['jak', 'janus kinase', 'upadacitinib', 'baricitinib', 'ruxolitinib', 'tofacitinib', 'povorcitinib'] },
  { keys: ['btk'], terms: ['btk', 'bruton'] },
  { keys: ['parp'], terms: ['parp'] },
  { keys: ['cdk4 6', 'cdk4', 'cdk 4 6'], terms: ['cdk4', 'cdk 4'] },
  { keys: ['il 17', 'il17'], terms: ['il 17', 'il17', 'secukinumab', 'ixekizumab', 'bimekizumab'] },
  { keys: ['il 23', 'il23'], terms: ['il 23', 'il23', 'risankizumab', 'guselkumab', 'icotrokinra'] },
  { keys: ['amiloide', 'beta amiloide', 'amyloid'], terms: ['amyloid', 'amiloid', 'lecanemab', 'donanemab', 'trontinemab'] },
  { keys: ['tau'], terms: ['tau'] },
  { keys: ['adc', 'coniugato', 'anticorpo coniugato', 'antibody drug conjugate'], terms: ['antibody drug conjugate', 'adc', 'deruxtecan', 'vedotin', 'govitecan', 'tirumotecan'] },
  { keys: ['bispecifico', 'bispecifici', 'bispecific'], terms: ['bispecific', 'bispecifi'] },
  { keys: ['anticorpo', 'anticorpi', 'monoclonale', 'antibody', 'monoclonal'], terms: ['antibod', 'monoclonal', 'anticorp'] },
  { keys: ['terapia genica', 'gene therapy', 'aav'], terms: ['gene therapy', 'aav', 'gene transfer', 'autotemcel'] },
  { keys: ['crispr', 'editing genetico', 'gene editing'], terms: ['crispr', 'gene edit', 'base edit'] },
  { keys: ['car t', 'cart', 'terapia cellulare', 'cell therapy'], terms: ['car t', 'chimeric antigen', 'cell therapy', 'autoleucel', 'ciloleucel'] },
  { keys: ['mrna'], terms: ['mrna'] },
  { keys: ['sirna', 'rna interferente', 'antisenso', 'antisense', 'aso'], terms: ['sirna', 'antisense', 'oligonucleotide', 'rna interference'] },

  // Tipi di notizia
  { keys: ['approvazione', 'approvazioni', 'approvato', 'approvati', 'approval', 'approved'], terms: ['approv'], type: 'approval' },
  { keys: ['parere chmp', 'chmp', 'parere'], terms: ['chmp', 'opinion'], type: 'opinion' },
  { keys: ['fase 3', 'fase iii', 'phase 3', 'phase iii'], terms: ['phase 3', 'phase iii', 'fase 3'] },
  { keys: ['fase 2', 'fase ii', 'phase 2', 'phase ii'], terms: ['phase 2', 'phase ii', 'fase 2'] },
  { keys: ['nuova indicazione', 'nuove indicazioni', 'new indication'], terms: ['new indication', 'nuova indicazione'] },
];

const STOPWORDS = new Set(['di', 'del', 'della', 'dello', 'dei', 'degli', 'delle', 'da', 'per', 'il', 'lo', 'la', 'i', 'gli', 'le',
  'un', 'uno', 'una', 'e', 'ed', 'o', 'con', 'su', 'in', 'al', 'alla', 'allo', 'ai', 'agli', 'alle', 'nel', 'nella', 'nei',
  'the', 'of', 'for', 'and', 'or', 'with', 'to', 'a', 'an', 'in', 'on', 'farmaco', 'farmaci', 'drug', 'drugs', 'notizie', 'news']);

/** minuscole, senza accenti, solo lettere e cifre separate da uno spazio. */
export function norm(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const CONCEPT_INDEX = new Map();
CONCEPTS.forEach((c) => c.keys.forEach((k) => CONCEPT_INDEX.set(norm(k), c)));
const MAX_KEY_WORDS = Math.max(...[...CONCEPT_INDEX.keys()].map((k) => k.split(' ').length));

/** Divide la ricerca in gruppi: un concetto noto (con i suoi sinonimi) oppure una parola libera. */
export function parseQuery(q) {
  const words = norm(q).split(' ').filter(Boolean);
  const groups = [];
  for (let i = 0; i < words.length;) {
    let matched = null;
    for (let n = Math.min(MAX_KEY_WORDS, words.length - i); n >= 1 && !matched; n -= 1) {
      const key = words.slice(i, i + n).join(' ');
      if (CONCEPT_INDEX.has(key)) matched = { key, n, concept: CONCEPT_INDEX.get(key) };
    }
    if (matched) {
      const c = matched.concept;
      groups.push({ label: matched.key, terms: [...new Set([matched.key, ...c.terms.map((x) => (x.endsWith('=') ? `${norm(x)}=` : norm(x)))])], area: c.area, type: c.type });
      i += matched.n;
    } else {
      const w = words[i];
      if (!STOPWORDS.has(w)) groups.push({ label: w, terms: [w] });
      i += 1;
    }
  }
  return groups;
}

/*
 * Una parola corta (≤ 3 caratteri, es. "hiv", "als", "pd 1") deve comparire intera;
 * una più lunga basta che sia l'inizio di una parola ("tumor" trova "tumors").
 */
function termIn(text, term) {
  if (!text || !term) return 0;
  const padded = ` ${text} `;
  // "lung=" vale solo come parola intera: altrimenti "lung" troverebbe anche l'italiano "lunga".
  if (term.endsWith('=')) return padded.includes(` ${term.slice(0, -1)} `) ? 1 : 0;
  if (padded.includes(` ${term} `)) return 1; // parola intera
  if (term.replace(/ /g, '').length > 3 && padded.includes(` ${term}`)) return 0.8; // inizio di parola
  if (term.length >= 5 && !term.includes(' ') && text.replace(/ /g, '').includes(term)) return 0.5; // es. "glp1" in "glp 1"
  return 0;
}

const FIELD_WEIGHTS = { name: 14, title: 10, company: 7, summary: 5, indication: 4, tag: 3, facts: 3, body: 2 };

function itemFields(item, drugsById) {
  if (!item._sf) {
    const both = (v) => (v == null ? '' : typeof v === 'string' ? v : Array.isArray(v) ? v.join(' ') : `${pick(v, 'it')} ${pick(v, 'en')}`);
    const drugs = (item.drugs || []).map((id) => drugsById.get(id)).filter(Boolean);
    item._sf = {
      name: norm([...drugs.flatMap((d) => [d.inn, ...(d.brands || [])]), item.inn || ''].join(' ')),
      title: norm(both(item.title)),
      company: norm((item.companies || []).join(' ')),
      summary: norm(both(item.summary)),
      indication: norm(both(item.indication)),
      tag: norm(both(item.tag)),
      facts: norm((item.facts || []).map((f) => both(f.v)).join(' ')),
      body: norm([
        both(item.brief?.it), both(item.brief?.en),
        ...['simple', 'technical'].flatMap((l) => [both(item.explain?.[l]?.it), both(item.explain?.[l]?.en)]),
        both(item.warning),
      ].join(' ')),
    };
  }
  return item._sf;
}

function scoreGroup(fields, group, item) {
  let best = 0;
  for (const [f, w] of Object.entries(FIELD_WEIGHTS)) {
    for (const term of group.terms) {
      const m = termIn(fields[f], term);
      if (m) best = Math.max(best, w * m);
    }
  }
  if (group.area && (item.areas || []).includes(group.area)) best = Math.max(best, 6);
  if (group.type && item.type === group.type) best = Math.max(best, 5);
  return best;
}

/**
 * Cerca tra le notizie e i farmaci monitorati.
 * Tutti i gruppi devono trovare corrispondenza; se nessuna notizia li soddisfa tutti,
 * restituisce quelle che ne soddisfano almeno uno (risultati parziali).
 */
export function search(query, items, drugs, drugsById) {
  const groups = parseQuery(query);
  if (!groups.length) return null;

  const scoreItem = (item, needAll) => {
    const fields = itemFields(item, drugsById);
    let total = 0;
    let hits = 0;
    for (const g of groups) {
      const s = scoreGroup(fields, g, item);
      if (s) { total += s; hits += 1; } else if (needAll) return 0;
    }
    if (!hits) return 0;
    const recency = 1 + 0.4 * (1 - Math.min(daysAgo(item.date), 120) / 120);
    return (total + (item.origin === 'curated' ? 2 : 0)) * recency * (hits / groups.length);
  };

  let partial = false;
  let found = items.map((item) => ({ item, score: scoreItem(item, true) })).filter((r) => r.score > 0);
  if (!found.length && groups.length > 1) {
    partial = true;
    found = items.map((item) => ({ item, score: scoreItem(item, false) })).filter((r) => r.score > 0);
  }
  found.sort((a, b) => b.score - a.score || String(b.item.date).localeCompare(String(a.item.date)));

  // Farmaci della Pipeline: nome, marchi, azienda, target, tipo, meccanismo, aree.
  const drugHits = drugs.map((d) => {
    const f = {
      name: norm([d.inn, ...(d.brands || []), ...(d.aliases || []), d.id].join(' ')),
      company: norm((d.companies || [d.company]).join(' ')),
      body: norm([pick(d.target, 'it'), pick(d.target, 'en'), pick(d.modality, 'it'), pick(d.modality, 'en'),
        pick(d.mechanism, 'it'), pick(d.mechanism, 'en')].join(' ')),
    };
    let total = 0;
    for (const g of groups) {
      let s = 0;
      for (const term of g.terms) {
        s = Math.max(s, termIn(f.name, term) * 14, termIn(f.company, term) * 7, termIn(f.body, term) * 4);
      }
      if (g.area && (d.areas || []).includes(g.area)) s = Math.max(s, 4);
      if (!s) return null;
      total += s;
    }
    return { drug: d, score: total };
  }).filter(Boolean).sort((a, b) => b.score - a.score).map((r) => r.drug);

  // Anche i farmaci protagonisti delle notizie più pertinenti (es. "alzheimer" → lecanemab, donanemab),
  // se nella loro scheda la malattia non è scritta per esteso.
  const strong = found.filter((r) => r.score >= 10 * groups.length).slice(0, 30);
  for (const r of strong) {
    for (const id of r.item.drugs || []) {
      const d = drugsById.get(id);
      if (d && !drugHits.includes(d)) drugHits.push(d);
    }
  }

  // Aree suggerite: quelle legate ai concetti trovati nella ricerca.
  const areas = [...new Set(groups.map((g) => g.area).filter(Boolean))];

  return { groups, results: found, drugs: drugHits, areas, partial };
}
