// Avvio dell'app: router, tab bar, gestione degli eventi.
import { html, icon, toString, debounce, pick } from './util.js';
import { t } from './i18n.js';
import { loadData, getDB } from './data.js';
import { getState, setState, toggleIn, isWatchedDrug, isWatchedCompany } from './store.js';
import { closeSheet, openTerm, toast } from './ui.js';
import { renderFeed, setType, setQuery, openFilters, toggleFilter, resetFilters, showMore, setSort, applySearchArea } from './views/feed.js';
import { renderArticle, toggleOriginal, translateItem } from './views/article.js';
import { renderPipeline, renderDrug, setPipeline, pipelineMore, refreshPipelineList } from './views/pipeline.js';
import { renderWatch } from './views/watch.js';
import { renderDigest, setDigestPeriod } from './views/digest.js';
import { renderSettings } from './views/settings.js';
import { enableNotifications, disableNotifications, notifyNewWatchItems, unseenWatchItems, markSeen } from './notify.js';

const view = document.getElementById('view');
const tabbar = document.getElementById('tabbar');

const TABS = [
  { key: 'feed', icon: 'feed', label: 'tab.feed' },
  { key: 'pipeline', icon: 'pipeline', label: 'tab.pipeline' },
  { key: 'watch', icon: 'star', label: 'tab.watch' },
  { key: 'digest', icon: 'digest', label: 'tab.digest' },
  { key: 'settings', icon: 'settings', label: 'tab.settings' },
];

/* ---------- Router ---------- */

function parseRoute(hash = location.hash) {
  const [, name = 'feed', param] = (hash || '#/feed').split('/');
  return { name, param: param ? decodeURIComponent(param) : null };
}

const scrollMemory = new Map();
let goingBack = false;

/*
 * Cronologia di navigazione della sessione: parte da una scheda (Feed, Pipeline…) e arriva alla pagina
 * attuale, es. ['#/pipeline', '#/drug/orforglipron', '#/article/pubmed-123'].
 * "Indietro" torna alla pagina precedente di questa lista; se non c'è (app appena aperta su un link)
 * torna alla scheda a cui la pagina appartiene.
 */
const TAB_KEYS = new Set(TABS.map((tab) => tab.key));
const nav = [location.hash || '#/feed'];

function trackNavigation(hash) {
  if (nav.length >= 2 && nav[nav.length - 2] === hash) {
    nav.pop(); // indietro: pulsante dell'app, gesto di iOS o tasto del browser
    goingBack = true;
  } else if (TAB_KEYS.has(parseRoute(hash).name)) {
    nav.splice(0, nav.length, hash); // una scheda è sempre una nuova radice
  } else if (nav[nav.length - 1] !== hash) {
    nav.push(hash);
  }
}

function parentTab(hash = location.hash) {
  const { name } = parseRoute(hash);
  return { article: 'feed', drug: 'pipeline' }[name] || name;
}

function render({ keepScroll = false } = {}) {
  const { name, param } = parseRoute();
  const views = {
    feed: renderFeed,
    article: () => renderArticle(param),
    pipeline: renderPipeline,
    drug: () => renderDrug(param),
    watch: renderWatch,
    digest: renderDigest,
    settings: renderSettings,
  };
  const fn = views[name] || renderFeed;
  view.innerHTML = toString(fn());
  renderTabbar(name);

  if (name === 'watch') { markSeen(); renderTabbar(name); }

  const titleText = view.querySelector('h1')?.textContent?.trim();
  document.title = titleText && titleText !== 'BioNews' ? `${titleText} · BioNews` : 'BioNews';

  if (!keepScroll) {
    const y = goingBack ? (scrollMemory.get(location.hash) || 0) : 0;
    window.scrollTo(0, y);
  }
  goingBack = false;
}

function renderTabbar() {
  // Scheda attiva: quella da cui è partita la navigazione (un articolo aperto dalla Pipeline resta in Pipeline).
  const root = parseRoute(nav[0]).name;
  const active = TAB_KEYS.has(root) ? root : parentTab();
  const unseen = unseenWatchItems().length;
  tabbar.innerHTML = toString(TABS.map((tab) => html`
    <a href="#/${tab.key}" ${tab.key === active ? html`aria-current="page"` : ''}>
      ${icon(tab.icon, { size: 24, fill: tab.key === 'watch' && tab.key === active })}
      ${tab.key === 'watch' && unseen ? html`<span class="badge" aria-label="${unseen}">${unseen}</span>` : ''}
      ${t(tab.label)}
    </a>`));
}

let lastHash = location.hash;
window.addEventListener('hashchange', () => {
  scrollMemory.set(lastHash, window.scrollY);
  lastHash = location.hash;
  trackNavigation(location.hash || '#/feed');
  closeSheet();
  render();
  view.focus({ preventScroll: true });
});

/* ---------- Tema e lingua ---------- */

function applyPrefs() {
  const s = getState();
  const root = document.documentElement;
  if (s.theme === 'light' || s.theme === 'dark') root.dataset.theme = s.theme;
  else delete root.dataset.theme;
  root.lang = s.lang;
}

/* ---------- Eventi ---------- */

const actions = {
  'feed-type': (el) => { setType(el.dataset.type); render({ keepScroll: true }); },
  'feed-more': () => showMore(),
  'pipe-phase': (el) => { setPipeline({ phase: el.dataset.phase }); render({ keepScroll: true }); },
  'pipe-sort': (el) => { setPipeline({ sort: el.dataset.sort }); render({ keepScroll: true }); },
  'pipe-more': () => pipelineMore(),
  'search-sort': (el) => setSort(el.dataset.sort),
  'search-area': (el) => { applySearchArea(el.dataset.key); render(); },  'open-filters': () => openFilters(),
  'toggle-filter': (el) => { toggleFilter(el.dataset.group, el.dataset.key); rerenderBehindSheet(); },
  'reset-filters': () => { resetFilters(); rerenderBehindSheet(); },
  'close-sheet': () => closeSheet(),
  term: (el) => openTerm(el.dataset.term),
  level: (el) => { setState({ level: el.dataset.level }); render({ keepScroll: true }); },
  back: () => {
    if (nav.length >= 2) {
      history.back(); // la pagina precedente è nella cronologia del browser: così anche il gesto di iOS resta coerente
    } else {
      goingBack = true;
      location.hash = `#/${parentTab()}`;
    }
  },
  share: async (el) => {
    const item = getDB().byId.get(el.dataset.id);
    const url = location.href;
    const title = pick(item?.title, getState().lang);
    if (navigator.share) {
      try { await navigator.share({ title, url }); } catch { /* annullato */ }
    } else {
      try { await navigator.clipboard.writeText(url); toast(t('toast.copied')); } catch { /* non disponibile */ }
    }
  },
  'follow-drug': (el) => {
    const id = el.dataset.drug;
    const was = isWatchedDrug(id);
    toggleIn('watch', 'drugs', id);
    toast(was ? t('toast.unfollowed') : t('toast.followed'));
    render({ keepScroll: true });
  },
  'follow-company': (el) => {
    const c = el.dataset.company;
    const was = isWatchedCompany(c);
    toggleIn('watch', 'companies', c);
    toast(was ? t('toast.unfollowed') : t('toast.followed'));
    render({ keepScroll: true });
  },
  'enable-notifications': async () => {
    const res = await enableNotifications();
    render({ keepScroll: true });
    if (res === 'on') notifyNewWatchItems();
  },
  'digest-period': (el) => { setDigestPeriod(el.dataset.period); render({ keepScroll: true }); },
  'toggle-original': (el) => { toggleOriginal(el.dataset.id); render({ keepScroll: true }); },
  translate: async (el) => {
    const id = el.dataset.id;
    const job = translateItem(id);
    render({ keepScroll: true }); // mostra subito "Traduzione in corso…"
    const result = await job;
    if (result === 'in_progress') return;
    if (parseRoute().param === id) render({ keepScroll: true });
    const msg = {
      ok: 'mt.done', partial: 'mt.partial', busy: 'mt.err.busy', rejected: 'mt.err.rejected',
      no_translator: 'mt.err.unavailable', not_found: 'mt.err.unavailable', unavailable: 'mt.err.unavailable',
    }[result] || 'mt.err.unavailable';
    toast(t(msg));
  },
};

function rerenderBehindSheet() {
  if (parseRoute().name === 'feed') render({ keepScroll: true });
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const fn = actions[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el); }
});

// Tocco sullo sfondo del bottom sheet → chiude.
document.getElementById('sheet').addEventListener('click', (e) => {
  if (e.target.id === 'sheet') closeSheet();
});

const onSearch = debounce((v) => setQuery(v), 150);
const onPipeSearch = debounce((v) => { setPipeline({ q: v }); refreshPipelineList(); }, 150);
document.addEventListener('input', (e) => {
  if (e.target.id === 'feed-q') onSearch(e.target.value);
  if (e.target.id === 'pipe-q') onPipeSearch(e.target.value);
});

document.addEventListener('change', async (e) => {
  const el = e.target.closest('[data-change]');
  if (!el) return;
  const v = el.value;
  switch (el.dataset.change) {
    case 'lang': setState({ lang: v }); break;
    case 'theme': setState({ theme: v }); break;
    case 'level': setState({ level: v }); break;
    case 'digest-freq': setState((s) => ({ digest: { ...s.digest, period: v } })); break;
    case 'pipe-area': setPipeline({ area: v }); render({ keepScroll: true }); return;
    case 'digest-hour': setState((s) => ({ digest: { ...s.digest, hour: Number(v) } })); break;
    case 'notifications':
      if (el.checked) await enableNotifications();
      else disableNotifications();
      break;
    default: return;
  }
  applyPrefs();
  render({ keepScroll: true });
});

/* ---------- Avvio ---------- */

async function start() {
  applyPrefs();
  await loadData();
  if (!getState().lastSeen) markSeen(); // primo avvio: nessuna notifica arretrata
  render();
  notifyNewWatchItems();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker non registrato', err));
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'navigate' && e.data.url) location.hash = e.data.url.replace(/^.*#/, '#');
    });
  }
}

start();
