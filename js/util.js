// Piccole utilità per costruire HTML in modo sicuro (escape automatico dei valori).

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

/** Marca una stringa come HTML già sicuro. */
export const raw = (s) => ({ __raw: String(s ?? '') });

function render(v) {
  if (v == null || v === false || v === true) return '';
  if (Array.isArray(v)) return v.map(render).join('');
  if (typeof v === 'object' && '__raw' in v) return v.__raw;
  return esc(v);
}

/** Template tag: i valori interpolati vengono escapati, salvo quelli prodotti da html`` o raw(). */
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => {
    if (i >= vals.length) { out += s; return; }
    const v = vals[i];
    // Dentro un attributo (es. aria-pressed="${bool}") i booleani diventano "true"/"false";
    // altrove false/true non producono nulla, per i rendering condizionali.
    const inAttr = typeof v === 'boolean' && /=\s*"$/.test(s);
    out += s + (inAttr ? String(v) : render(v));
  });
  return raw(out);
}

export const toString = (h) => render(h);

/** Restituisce il testo nella lingua richiesta da un oggetto {it, en} (o una stringa). */
export function pick(obj, lang) {
  if (obj == null) return '';
  if (typeof obj === 'string' || Array.isArray(obj)) return obj;
  return obj[lang] ?? obj.it ?? obj.en ?? '';
}

/** Lingua effettiva di un campo bilingue: se manca la traduzione, indica la lingua originale. */
export function pickLang(obj, lang) {
  if (obj == null || typeof obj === 'string' || Array.isArray(obj)) return lang;
  if (obj[lang] != null) return lang;
  return obj.it != null ? 'it' : 'en';
}

/** Date in formato "AAAA-MM-GG", "AAAA-MM" o "AAAA". */
export function parseDate(iso) {
  if (!iso) return null;
  const [y, m = 1, d = 1] = String(iso).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatDate(iso, lang, style = 'short') {
  if (!iso) return '';
  const parts = String(iso).split('-').length;
  const opts = { timeZone: 'UTC', year: 'numeric' };
  if (parts >= 2) opts.month = style === 'long' ? 'long' : 'short';
  if (parts >= 3) opts.day = 'numeric';
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'it-IT', opts).format(parseDate(iso));
}

export function daysAgo(iso, now = new Date()) {
  const d = parseDate(iso);
  if (!d) return Infinity;
  return Math.floor((now - d) / 86400000);
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/** Icone SVG a tratto (stile SF Symbols semplificato). */
const ICONS = {
  feed: 'M4 6h16M4 12h16M4 18h10',
  pipeline: 'M4 4v16h16M8 15l4-4 3 3 5-6',
  star: 'M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z',
  digest: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-3.5-3.5',
  filter: 'M4 6h16M7 12h10M10 18h4',
  back: 'M15 5l-7 7 7 7',
  chevron: 'M9 5l7 7-7 7',
  share: 'M12 3v12M7 8l5-5 5 5M5 13v7h14v-7',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  warning: 'M12 3l10 18H2zM12 10v5M12 18v.5',
  bell: 'M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0',
  close: 'M6 6l12 12M18 6L6 18',
  check: 'M5 12l5 5 9-10',
};

export function icon(name, { size = 22, fill = false, label = null, width = 1.8 } = {}) {
  const d = ICONS[name] || '';
  const a11y = label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"';
  return raw(`<svg ${a11y} width="${size}" height="${size}" viewBox="0 0 24 24" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`);
}
