// Componenti condivisi: testo con glossario, bottom sheet, toast, schede notizia, barra delle fasi.
import { html, raw, esc, pick, pickLang, formatDate, icon, toString } from './util.js';
import { t, lang, PHASES } from './i18n.js';
import { getDB, matchesWatch } from './data.js';
import { getState } from './store.js';

/**
 * Converte testo semplice in HTML sicuro, trasformando:
 *  [[chiave]] o [[chiave|testo]] → termine del glossario toccabile
 *  **testo** → grassetto
 */
export function richText(text) {
  const { glossary } = getDB();
  let s = esc(text);
  s = s.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, key, label) => {
    const k = key.trim();
    const shown = label || pick(glossary[k]?.term, lang()) || k;
    if (!glossary[k]) return shown;
    return `<button type="button" class="term" data-action="term" data-term="${esc(k)}">${shown}</button>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return raw(s);
}

/* ---------- Bottom sheet ---------- */

const sheet = () => document.getElementById('sheet');

export function openSheet(content, { label } = {}) {
  const el = sheet();
  el.innerHTML = toString(html`<div class="sheet-inner"><div class="grabber" aria-hidden="true"></div>${content}</div>`);
  if (label) el.setAttribute('aria-label', label);
  if (!el.open) el.showModal();
}

export function closeSheet() {
  const el = sheet();
  if (el.open) el.close();
}

export function openTerm(key) {
  const g = getDB().glossary[key];
  if (!g) return;
  const L = lang();
  openSheet(html`
    <div class="sheet-head">
      <h2>${pick(g.term, L)}</h2>
      <button type="button" class="icon-btn" data-action="close-sheet" aria-label="${t('close')}">${icon('close', { size: 18 })}</button>
    </div>
    <p>${richText(pick(g.def, L))}</p>
    ${g.see?.length ? html`<p style="margin-top:12px;font-size:14px">${t('glossary')}: ${g.see.map((k, i) => html`${i ? ', ' : ''}<button type="button" class="term" data-action="term" data-term="${k}">${pick(getDB().glossary[k]?.term, L) || k}</button>`)}</p>` : ''}
  `, { label: t('glossary') });
}

/* ---------- Toast ---------- */

let toastTimer;
export function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

/* ---------- Etichette ---------- */

export function tagFor(item) {
  const L = lang();
  const cls = item.negative ? 'negative' : item.type;
  const label = pick(item.tag, L) || t(`type.${item.type}`);
  return html`<span class="tag ${cls}">${label}</span>`;
}

export function sourceChips(item, max = 3) {
  const names = [...new Set((item.sources || []).map((s) => s.name))].slice(0, max);
  return html`<div class="src-chips">${names.map((n) => html`<span class="src-chip">${n}</span>`)}</div>`;
}

/* ---------- Barra delle fasi ---------- */

export function phaseBar(phase, { large = false, from = 'p1' } = {}) {
  if (!PHASES.includes(phase)) return ''; // fase sconosciuta: meglio nessuna barra che una barra vuota
  const start = PHASES.indexOf(from);
  const steps = PHASES.slice(start);
  const idx = steps.indexOf(phase);
  return html`
    <div class="phasebar${large ? ' lg' : ''}" role="img" aria-label="${t('path')}: ${t(`phase.${phase}`)}">
      ${steps.map((p, i) => html`<div class="seg${i <= idx ? ' on' : ''}${i === idx ? ' current' : ''}"><i></i><span>${t(`phase.${p}`)}</span></div>`)}
    </div>`;
}

/* ---------- Schede notizia ---------- */

function companiesLine(item) {
  return (item.companies || []).join(' · ');
}

/** Segnala i titoli disponibili solo nella lingua originale della fonte. */
function titleWithLang(item, L) {
  const tl = pickLang(item.title, L);
  return tl === L ? pick(item.title, L)
    : html`<span lang="${tl}">${pick(item.title, L)}</span> <span class="lang-badge" title="${t('origin.en')}">${tl.toUpperCase()}</span>`;
}

export function newsCard(item, { feature = false } = {}) {
  const L = lang();
  const watched = matchesWatch(item, getState().watch);
  const drug = getDB().drugsById.get(item.drugs?.[0]);
  const date = formatDate(item.date, L);
  if (feature) {
    return html`
      <a class="card feature" href="#/article/${encodeURIComponent(item.id)}">
        <div class="card-row">${tagFor(item)}<span class="meta">${date}</span></div>
        <h2>${titleWithLang(item, L)}</h2>
        ${item.summary ? html`<p class="summary">${pick(item.summary, L)}</p>` : ''}
        ${drug?.phase ? html`<div style="margin-top:14px">${phaseBar(drug.phase)}</div>` : ''}
        <div class="card-foot">
          <span class="meta">${watched ? html`<span class="star">${icon('star', { size: 14, fill: true, label: t('following') })}</span> ` : ''}${companiesLine(item)}</span>
          ${sourceChips(item)}
        </div>
      </a>`;
  }
  return html`
    <a class="card" href="#/article/${encodeURIComponent(item.id)}">
      <div class="card-row" style="justify-content:flex-start">${tagFor(item)}${companiesLine(item) ? html`<span class="meta">${companiesLine(item)}</span><span class="meta when">· ${date}</span>` : html`<span class="meta when">${date}</span>`}</div>
      <h3>${titleWithLang(item, L)}</h3>
      <div class="card-row">
        <span class="meta">${t('sources')}: ${[...new Set((item.sources || []).map((s) => s.name))].join(', ')}</span>
        ${watched ? html`<span class="star">${icon('star', { size: 16, fill: true, label: t('following') })}</span>` : ''}
      </div>
    </a>`;
}

export function emptyState(title, sub, action) {
  return html`<div class="empty"><strong>${title}</strong>${sub}${action || ''}</div>`;
}
