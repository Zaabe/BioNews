// Caricamento e filtro dei dati (contenuti editoriali + notizie automatiche da fonti ufficiali).
import { pick } from './util.js';

const db = {
  items: [],
  byId: new Map(),
  drugs: [],
  drugsById: new Map(),
  glossary: {},
  meta: {},
};

async function fetchJSON(url, fallback) {
  try {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    return await r.json();
  } catch {
    return fallback;
  }
}

const cmpDateDesc = (a, b) => String(b.date).localeCompare(String(a.date));

export async function loadData() {
  const [curated, feed, drugs, glossary, meta] = await Promise.all([
    fetchJSON('data/curated.json', { items: [] }),
    fetchJSON('data/feed.json', { items: [] }),
    fetchJSON('data/drugs.json', null),
    fetchJSON('data/glossary.json', {}),
    fetchJSON('data/meta.json', {}),
  ]);
  const drugList = drugs?.drugs || (await fetchJSON('data/drugs.base.json', { drugs: [] })).drugs;

  const curatedItems = curated.items.map((x) => ({ ...x, origin: 'curated' }));
  // Una notizia automatica che descrive lo stesso evento di un contenuto editoriale viene nascosta.
  const covered = new Set(curatedItems.flatMap((x) => x.keys || []));
  const autoItems = (feed.items || [])
    .filter((x) => !covered.has(x.key))
    .map((x) => ({ ...x, origin: 'auto' }));

  db.items = [...curatedItems, ...autoItems].sort(cmpDateDesc);
  db.byId = new Map(db.items.map((x) => [x.id, x]));
  db.drugs = drugList;
  db.drugsById = new Map(drugList.map((d) => [d.id, d]));
  db.glossary = glossary;
  db.meta = meta;
  return db;
}

export const getDB = () => db;

export function matchesWatch(item, watch) {
  return (item.drugs || []).some((d) => watch.drugs.includes(d))
    || (item.companies || []).some((c) => watch.companies.includes(c));
}

function haystack(item) {
  if (!item._hay) {
    const parts = [
      pick(item.title, 'it'), pick(item.title, 'en'),
      ...(item.drugs || []), ...(item.companies || []),
      ...(item.drugs || []).flatMap((id) => db.drugsById.get(id)?.brands || []),
      ...(item.facts || []).map((f) => (typeof f.v === 'string' ? f.v : `${pick(f.v, 'it')} ${pick(f.v, 'en')}`)),
      ...(item.sources || []).map((s) => `${s.name} ${pick(s.detail, 'en')}`),
    ];
    item._hay = parts.join(' ').toLowerCase();
  }
  return item._hay;
}

/**
 * Filtra le notizie.
 * @param {object} f - { type: 'all'|'foryou'|<tipo>, authorities: [], areas: [], query: '' }
 */
export function filterItems(items, f, watch) {
  const q = (f.query || '').trim().toLowerCase();
  return items.filter((it) => {
    if (f.type === 'foryou' && !matchesWatch(it, watch)) return false;
    if (f.type && f.type !== 'all' && f.type !== 'foryou' && it.type !== f.type) return false;
    if (f.authorities?.length && !f.authorities.includes(it.authority)) return false;
    if (f.areas?.length && !(it.areas || []).some((a) => f.areas.includes(a))) return false;
    if (q && !q.split(/\s+/).every((w) => haystack(it).includes(w))) return false;
    return true;
  });
}

export const itemsForDrug = (id) => db.items.filter((x) => (x.drugs || []).includes(id));
