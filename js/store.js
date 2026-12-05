// Stato dell'utente salvato sul dispositivo (preferenze, watchlist, filtri).

const KEY = 'bionews:v1';

const DEFAULTS = {
  lang: 'it',
  theme: 'system', // system | light | dark
  level: 'simple', // simple | technical
  watch: { drugs: [], companies: [] },
  filters: { types: [], authorities: [], areas: [] },
  digest: { period: 'daily', hour: 8 },
  notifications: false,
  lastSeen: null, // ISO della data più recente vista nell'ultima apertura
  notified: [], // id delle notizie già notificate
};

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    return {
      ...DEFAULTS,
      ...saved,
      watch: { ...DEFAULTS.watch, ...(saved.watch || {}) },
      filters: { ...DEFAULTS.filters, ...(saved.filters || {}) },
      digest: { ...DEFAULTS.digest, ...(saved.digest || {}) },
    };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

let state = load();
const listeners = new Set();

export const getState = () => state;

export function setState(patch) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage non disponibile */ }
  listeners.forEach((fn) => fn(state));
}

export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export function toggleIn(listName, groupKey, value) {
  setState((s) => {
    const group = { ...s[listName] };
    const list = new Set(group[groupKey] || []);
    list.has(value) ? list.delete(value) : list.add(value);
    group[groupKey] = [...list];
    return { [listName]: group };
  });
}

export const isWatchedDrug = (id) => state.watch.drugs.includes(id);
export const isWatchedCompany = (name) => state.watch.companies.includes(name);
