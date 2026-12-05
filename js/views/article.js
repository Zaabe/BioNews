// Schermata Articolo: spiegazione a due livelli, glossario, grafici, fasi e fonti.
import { html, icon, pick, pickLang, formatDate } from '../util.js';
// pickLang indica se un testo è disponibile solo nella lingua originale della fonte.
import { t, lang } from '../i18n.js';
import { getDB } from '../data.js';
import { getState, isWatchedDrug, isWatchedCompany } from '../store.js';
import { richText, tagFor, phaseBar, emptyState } from '../ui.js';
import { renderChart } from '../charts.js';

function paragraphs(list) {
  return (Array.isArray(list) ? list : [list]).filter(Boolean).map((p) => {
    const m = /^##\s+(.*)$/.exec(p);
    return m ? html`<h2>${m[1]}</h2>` : html`<p>${richText(p)}</p>`;
  });
}

// Articoli per cui l'utente ha chiesto di vedere il testo originale invece della traduzione automatica.
const showOriginal = new Set();
export function toggleOriginal(id) {
  showOriginal.has(id) ? showOriginal.delete(id) : showOriginal.add(id);
}

/* ---------- Traduzione su richiesta ---------- */

const translating = new Set();
const TRANSLATABLE = ['title', 'summary', 'indication', 'warning'];
const enOnly = (v) => v && typeof v === 'object' && !Array.isArray(v) && v.en && v.it == null;

/** Vero se la notizia ha testi solo in inglese e sul server c'è un traduttore. */
export function needsTranslation(item, L = lang()) {
  if (L !== 'it' || !getDB().meta.sources?.translation?.available) return false;
  return TRANSLATABLE.some((f) => enOnly(item[f])) || enOnly(item.explain?.technical) || enOnly(item.explain?.simple);
}

/** Chiede al server la traduzione di una notizia. Restituisce 'ok', 'partial' o un codice d'errore. */
export async function translateItem(id) {
  const item = getDB().byId.get(id);
  if (!item) return 'not_found';
  if (translating.has(id)) return 'in_progress';
  translating.add(id);
  try {
    const res = await fetch('api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return data.error || 'unavailable';
    Object.assign(item, data.item || {});
    delete item._sf; // indici di ricerca da ricalcolare con il testo italiano
    delete item._hay;
    return data.pending ? 'partial' : 'ok';
  } catch {
    return 'unavailable';
  } finally {
    translating.delete(id);
  }
}

export function renderArticle(id) {
  const L = lang();
  const { byId, drugsById } = getDB();
  const item = byId.get(id);
  if (!item) {
    return html`${navbar(null)}${emptyState(t('feed.empty'), '')}`;
  }
  const level = getState().level;
  const drug = drugsById.get(item.drugs?.[0]);
  // { by, fields } se alcuni testi sono tradotti automaticamente (riguarda solo la lettura in italiano).
  const mt = L === 'it' ? item.translated : null;
  const original = mt && showOriginal.has(item.id);
  // Lingua per i campi tradotti a macchina: quella dell'utente, oppure l'originale se richiesto.
  const TL = original ? 'en' : L;
  const explainObj = item.explain?.[level] || item.explain?.technical || item.explain?.simple;
  const explainIsMT = mt?.fields.includes('explain') && explainObj === item.explain?.technical;
  const explain = pick(explainObj, explainIsMT ? TL : L);
  const explainLang = pickLang(explainObj, explainIsMT ? TL : L);
  const brief = pick(item.brief, L);
  const briefLang = pickLang(item.brief, L);
  const hasLevels = item.explain?.simple && item.explain?.technical;
  const field = (f) => {
    const l = mt?.fields.includes(f) ? TL : L;
    return { text: pick(item[f], l), lang: pickLang(item[f], l) };
  };
  const summary = field('summary');
  const indication = field('indication');
  const warning = field('warning');
  const langAttr = (l) => (l !== L ? html`lang="${l}"` : '');
  const untranslated = (l) => (l !== L && !original ? html`<p class="origin-note">${t('origin.en')}</p>` : '');

  return html`
    ${navbar(item, drug)}
    <article>
      <header class="article-head">
        <div class="card-row" style="justify-content:flex-start;gap:8px">${tagFor(item)}<span class="meta">${formatDate(item.date, L, 'long')}</span></div>
        <h1 ${langAttr(field('title').lang)}>${field('title').text}</h1>
        ${summary.text ? html`<p class="lead" ${langAttr(summary.lang)}>${summary.text}</p>` : ''}
        <div class="meta">
          ${(item.companies || []).map((c, i) => html`${i ? ' · ' : ''}<button type="button" data-action="follow-company" data-company="${c}" aria-pressed="${isWatchedCompany(c)}" title="${isWatchedCompany(c) ? t('following') : t('follow')}">${c}${isWatchedCompany(c) ? ' ★' : ''}</button>`)}
          ${drug ? html` · ${drug.brands?.length ? `${drug.brands.join(', ')} (${drug.inn})` : drug.inn}` : ''}
        </div>
      </header>

      ${hasLevels ? html`
        <div class="segmented" role="group" aria-label="${t('level.label')}">
          <button type="button" data-action="level" data-level="simple" aria-pressed="${level === 'simple'}">${t('level.simple')}</button>
          <button type="button" data-action="level" data-level="technical" aria-pressed="${level === 'technical'}">${t('level.technical')}</button>
        </div>` : ''}

      ${needsTranslation(item, L) ? html`
        <div class="mt-note">
          <p>${t('mt.offer')}</p>
          <button type="button" class="btn" data-action="translate" data-id="${item.id}" ${translating.has(item.id) ? 'disabled' : ''}>
            ${translating.has(item.id) ? t('mt.translating') : t('mt.translate')}
          </button>
        </div>` : ''}

      ${mt ? html`
        <div class="mt-note">
          <p>${t(original ? 'mt.showing.original' : 'mt.note', { by: mt.by })}</p>
          <button type="button" class="btn secondary" data-action="toggle-original" data-id="${item.id}">${t(original ? 'mt.show.translation' : 'mt.show.original')}</button>
        </div>` : ''}

      ${brief?.length ? html`
        <section class="panel" ${langAttr(briefLang)}>
          <h2 class="section-label">${t('brief')}</h2>
          <ul class="bullets">${brief.map((b) => html`<li><span>${richText(b)}</span></li>`)}</ul>
        </section>` : ''}

      ${indication.text ? html`
        <section class="panel">
          <h2 class="section-label">${t(item.indicationScope === 'current' ? 'indication.current' : item.type === 'opinion' ? 'indication.proposed' : 'indication')}</h2>
          <p class="indication" ${langAttr(indication.lang)}>${indication.text}</p>
          ${untranslated(indication.lang)}
        </section>` : ''}

      ${explain?.length ? html`
        <section class="prose" ${langAttr(explainLang)}>
          ${paragraphs(explain)}
          ${untranslated(explainLang)}
        </section>` : ''}

      ${drug?.phase ? html`
        <section class="panel">
          <h2 class="section-label">${t('path')}</h2>
          ${phaseBar(drug.phase, { large: true, from: 'preclinical' })}
          <a href="#/drug/${drug.id}" class="btn secondary block" style="margin-top:14px">${drug.brands?.[0] || drug.inn}: ${t('drug.timeline').toLowerCase()} ${icon('chevron', { size: 16 })}</a>
        </section>` : ''}

      ${item.facts?.length ? html`
        <section class="panel">
          <h2 class="section-label">${t('study')}</h2>
          <dl class="facts">${item.facts.map((f) => html`<div><dt>${pick(f.k, L)}</dt><dd>${typeof f.v === 'string' ? f.v : pick(f.v, L)}</dd></div>`)}</dl>
        </section>` : ''}

      ${(item.charts || []).map((c) => renderChart(c, L))}

      ${warning.text ? html`
        <div class="warning">${icon('warning', { size: 22 })}<p ${langAttr(warning.lang)}>${richText(warning.text)}</p></div>
        ${untranslated(warning.lang)}` : ''}

      <h2 class="section">${t('primary.sources')}</h2>
      <div class="list">
        ${(item.sources || []).map((s) => html`
          <a class="row" href="${s.url}" target="_blank" rel="noopener">
            <span class="stack"><span class="title">${s.name}</span><span class="sub">${pick(s.detail, L)}</span></span>
            <span class="chev" style="color:var(--accent)">${icon('external', { size: 18 })}</span>
          </a>`)}
      </div>
      <p class="meta" style="font-size:13px;color:var(--muted);margin-top:12px">${item.origin === 'curated' ? t('origin.curated') : t('origin.auto')}</p>
    </article>
  `;
}

function navbar(item, drug) {
  return html`
    <div class="navbar">
      <button type="button" class="back" data-action="back">${icon('back', { size: 22, width: 2.2 })}${t('back')}</button>
      ${item ? html`<div class="actions">
        <button type="button" class="icon-btn plain" data-action="share" data-id="${item.id}" aria-label="${t('share')}">${icon('share')}</button>
        ${drug ? html`<button type="button" class="icon-btn plain" data-action="follow-drug" data-drug="${drug.id}" aria-pressed="${isWatchedDrug(drug.id)}" aria-label="${isWatchedDrug(drug.id) ? t('unfollow.drug') : t('follow.drug')}">${icon('star', { fill: isWatchedDrug(drug.id) })}</button>` : ''}
      </div>` : ''}
    </div>`;
}
