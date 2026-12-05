// Schermata Feed: ricerca, filtri per tipo/autorità/area, notizia in evidenza e lista.
import { html, icon, formatDate, toString, daysAgo } from '../util.js';
import { t, lang, TYPES, AUTHORITIES, AREAS } from '../i18n.js';
import { getDB, filterItems } from '../data.js';
import { getState, setState } from '../store.js';
import { newsCard, emptyState, openSheet } from '../ui.js';
import { search } from '../search.js';
import { drugCard } from './pipeline.js';

// Stato della sessione (non salvato): tipo selezionato, ricerca, ordinamento, quante notizie mostrare.
const PAGE = 30;
const session = { type: 'all', query: '', sort: 'relevance', limit: PAGE };

export function showMore() {
  session.limit += PAGE;
  refreshList();
}

function counts(items) {
  const c = {};
  items.forEach((x) => { c[x.type] = (c[x.type] || 0) + 1; });
  return c;
}

/** Notizie dopo tipo, filtri e watchlist (senza la ricerca testuale). */
function baseItems() {
  const s = getState();
  return filterItems(getDB().items, { ...session, ...s.filters, query: '' }, s.watch);
}

function searchState() {
  if (!session.query.trim()) return null;
  const db = getDB();
  return search(session.query, baseItems(), db.drugs, db.drugsById);
}

function results() {
  const r = searchState();
  return r ? r.results.map((x) => x.item) : baseItems();
}

/* ---------- Risultati di ricerca ---------- */

function searchHTML(r) {
  const q = session.query.trim();
  const ordered = session.sort === 'recent'
    ? [...r.results].sort((a, b) => String(b.item.date).localeCompare(String(a.item.date)))
    : r.results;
  const shown = ordered.slice(0, session.limit);
  const more = ordered.length - shown.length;

  if (!ordered.length && !r.drugs.length) {
    return emptyState(t('search.empty', { q }), t('search.empty.sub'));
  }
  return html`
    ${r.areas.length ? html`
      <div class="search-areas">
        ${r.areas.map((a) => html`<button type="button" class="chip" data-action="search-area" data-key="${a}">${t('search.area', { area: t(`area.${a}`) })}</button>`)}
      </div>` : ''}

    ${r.drugs.length ? html`
      <h2 class="section">${t('search.drugs')} <span class="section-count">${r.drugs.length}</span></h2>
      ${r.drugs.map(drugCard)}` : ''}

    ${ordered.length ? html`
      <div class="search-head">
        <h2 class="section">${t('search.news')} <span class="section-count">${ordered.length}</span></h2>
        <div class="segmented compact" role="group" aria-label="${t('search.sort')}">
          <button type="button" data-action="search-sort" data-sort="relevance" aria-pressed="${session.sort === 'relevance'}">${t('search.sort.relevance')}</button>
          <button type="button" data-action="search-sort" data-sort="recent" aria-pressed="${session.sort === 'recent'}">${t('search.sort.recent')}</button>
        </div>
      </div>
      ${r.partial ? html`<p class="section-sub">${t('search.partial')}</p>` : ''}
      ${shown.map((x) => newsCard(x.item))}
      ${more > 0 ? html`<button type="button" class="btn secondary block" style="margin-top:14px" data-action="feed-more">${t('feed.more', { n: Math.min(more, PAGE) })}</button>` : ''}
    ` : html`<p class="section-sub" style="margin-top:16px">${t('search.nonews')}</p>`}
  `;
}

export function setSort(sort) {
  session.sort = sort;
  session.limit = PAGE;
  refreshList();
}

/** Dalla ricerca "cancro" al filtro "Oncologia": mostra tutta l'area, in ordine di data. */
export function applySearchArea(area) {
  session.query = '';
  session.limit = PAGE;
  setState((st) => ({ filters: { ...st.filters, areas: [area] } }));
}

function listHTML() {
  const r = searchState();
  if (r) return searchHTML(r);
  const items = baseItems();
  const s = getState();
  if (!items.length) {
    if (session.type === 'foryou' && !s.watch.drugs.length && !s.watch.companies.length) {
      return emptyState(t('feed.foryou.empty'), t('feed.foryou.empty.sub'), html`<div><a class="btn" href="#/pipeline">${t('watch.browse')}</a></div>`);
    }
    return emptyState(t('feed.empty'), t('feed.empty.sub'));
  }
  // Le notizie sono quelle dentro la finestra temporale; gli articoli editoriali più vecchi
  // diventano "Approfondimenti" in fondo, invece di sembrare notizie del giorno.
  const windowDays = getDB().meta.windowDays || 90;
  const isDeep = (x) => x.origin === 'curated' && daysAgo(x.date) > windowDays;
  const news = items.filter((x) => !isDeep(x));
  const deep = items.filter(isDeep);

  // In evidenza: un contenuto editoriale recente, altrimenti l'evento regolatorio più recente.
  const first = news.find((x) => x.origin === 'curated')
    || news.find((x) => x.type === 'approval' || x.type === 'opinion')
    || news[0];
  const rest = news.filter((x) => x !== first);
  const shown = rest.slice(0, session.limit);
  const more = rest.length - shown.length;
  return html`
    ${first ? newsCard(first, { feature: true }) : ''}
    ${shown.length ? html`<h2 class="section">${t('feed.latest')} <span class="section-count">${news.length}</span></h2>${shown.map((x) => newsCard(x))}` : ''}
    ${more > 0 ? html`<button type="button" class="btn secondary block" style="margin-top:14px" data-action="feed-more">${t('feed.more', { n: Math.min(more, PAGE) })}</button>` : ''}
    ${deep.length ? html`
      <h2 class="section">${t('feed.deep')}</h2>
      <p class="section-sub">${t('feed.deep.sub')}</p>
      ${deep.map((x) => newsCard(x))}` : ''}
  `;
}

export function renderFeed() {
  const L = lang();
  const s = getState();
  const nFilters = s.filters.authorities.length + s.filters.areas.length;
  const c = counts(getDB().items);
  const chips = [
    { key: 'all', label: t('feed.all') },
    { key: 'foryou', label: t('feed.foryou') },
    ...TYPES.filter((k) => c[k]).map((k) => ({ key: k, label: t(`type.${k}.pl`) })),
  ];
  const today = new Intl.DateTimeFormat(L === 'en' ? 'en-GB' : 'it-IT', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

  return html`
    <header class="page-head">
      <div>
        <div class="eyebrow">${today}</div>
        <h1>BioNews</h1>
      </div>
      <button type="button" class="icon-btn" data-action="open-filters" aria-label="${t('feed.filters')}${nFilters ? ` (${nFilters})` : ''}">
        ${icon('filter')}${nFilters ? html`<span class="count" aria-hidden="true">${nFilters}</span>` : ''}
      </button>
    </header>

    <label class="search">
      ${icon('search', { size: 18, width: 2 })}
      <span class="sr-only">${t('feed.search.label')}</span>
      <input type="search" id="feed-q" placeholder="${t('feed.search')}" value="${session.query}" autocomplete="off" enterkeyhint="search">
    </label>

    <div class="chips" role="group" aria-label="${t('feed.filters')}">
      ${chips.map((ch) => html`<button type="button" class="chip" data-action="feed-type" data-type="${ch.key}" aria-pressed="${session.type === ch.key}">
        ${ch.key === 'foryou' ? icon('star', { size: 14, fill: session.type === 'foryou' }) : ''}${ch.label}</button>`)}
    </div>

    <div id="feed-list">${listHTML()}</div>

    ${getDB().meta.updatedAt ? html`<p class="meta" style="text-align:center;margin-top:20px;font-size:13px;color:var(--muted)">${t('feed.updated')}: ${formatDate(getDB().meta.updatedAt.slice(0, 10), L)}</p>` : ''}
  `;
}

export function refreshList() {
  const el = document.getElementById('feed-list');
  if (el) el.innerHTML = toString(listHTML());
}

export function setType(type) {
  session.type = type;
  session.limit = PAGE;
}

export function setQuery(q) {
  session.query = q;
  session.limit = PAGE;
  refreshList();
}

export function getQuery() {
  return session.query;
}

/* ---------- Foglio dei filtri ---------- */

function filtersSheet() {
  const s = getState();
  const items = getDB().items;
  const presentAuth = new Set(items.map((x) => x.authority));
  const presentAreas = new Set(items.flatMap((x) => x.areas || []));
  const opt = (group, key, label) => html`<button type="button" class="chip" data-action="toggle-filter" data-group="${group}" data-key="${key}" aria-pressed="${s.filters[group].includes(key)}">${label}</button>`;
  const n = results().length;
  return html`
    <div class="sheet-head">
      <h2>${t('filters.title')}</h2>
      <button type="button" class="icon-btn" data-action="close-sheet" aria-label="${t('close')}">${icon('close', { size: 18 })}</button>
    </div>
    <fieldset>
      <legend>${t('filters.authority')}</legend>
      <div class="opts">${AUTHORITIES.filter((a) => presentAuth.has(a) || s.filters.authorities.includes(a)).map((a) => opt('authorities', a, t(`auth.${a}`)))}</div>
    </fieldset>
    <fieldset>
      <legend>${t('filters.area')}</legend>
      <div class="opts">${AREAS.filter((a) => presentAreas.has(a) || s.filters.areas.includes(a)).map((a) => opt('areas', a, t(`area.${a}`)))}</div>
    </fieldset>
    <div class="sheet-actions">
      <button type="button" class="btn secondary" data-action="reset-filters">${t('filters.reset')}</button>
      <button type="button" class="btn" data-action="close-sheet">${t('filters.apply')} (${n})</button>
    </div>`;
}

export function openFilters() {
  openSheet(filtersSheet(), { label: t('filters.title') });
}

export function toggleFilter(group, key) {
  session.limit = PAGE;
  setState((st) => {
    const set = new Set(st.filters[group]);
    set.has(key) ? set.delete(key) : set.add(key);
    return { filters: { ...st.filters, [group]: [...set] } };
  });
  openFilters();
}

export function resetFilters() {
  setState((st) => ({ filters: { ...st.filters, authorities: [], areas: [] } }));
  openFilters();
}
