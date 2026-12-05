// Schermate Pipeline (elenco farmaci monitorati) e scheda del singolo farmaco.
import { html, icon, pick, formatDate, toString } from '../util.js';
import { t, lang, PHASES, AREAS } from '../i18n.js';
import { getDB, itemsForDrug } from '../data.js';
import { isWatchedDrug } from '../store.js';
import { phaseBar, newsCard, emptyState, richText } from '../ui.js';
import { search } from '../search.js';

const byPhaseDesc = (a, b) => PHASES.indexOf(b.phase) - PHASES.indexOf(a.phase) || a.inn.localeCompare(b.inn);
/** Data dell'ultima novità: per i farmaci scritti a mano è la notizia o la tappa più recente. */
function activityOf(d) {
  if (d.lastActivity) return d.lastActivity;
  if (d._activity == null) {
    const today = new Date().toISOString().slice(0, 10);
    const dates = [...itemsForDrug(d.id).map((x) => x.date), ...(d.milestones || []).map((m) => m.date)]
      .map(String).filter((x) => x <= today);
    d._activity = dates.sort().pop() || '';
  }
  return d._activity;
}
const byActivity = (a, b) => activityOf(b).localeCompare(activityOf(a)) || byPhaseDesc(a, b);

export function drugCard(d) {
  const L = lang();
  const areas = (d.areas || []).filter((a) => a !== 'other').slice(0, 2).map((a) => t(`area.${a}`));
  const name = d.brands?.[0] && d.brands[0].toLowerCase() !== d.inn.toLowerCase() ? `${d.brands[0]} · ${d.inn}` : d.inn;
  const when = activityOf(d) || d.asOf;
  return html`
    <a class="card drug-card" href="#/drug/${d.id}">
      <div class="card-row">
        <span class="name">${name}</span>
        ${isWatchedDrug(d.id) ? html`<span class="star">${icon('star', { size: 16, fill: true, label: t('following') })}</span>` : ''}
      </div>
      <div class="sub">${[d.company, ...areas, d.modality ? pick(d.modality, L) : ''].filter(Boolean).join(' · ')}</div>
      ${phaseBar(d.phase)}
      ${when ? html`<div class="asof">${t(activityOf(d) ? 'pipeline.activity' : 'pipeline.asof')}: ${formatDate(when, L)}</div>` : ''}
    </a>`;
}

/* ---------- Elenco con ricerca, filtri e pagine ---------- */

const PAGE = 30;
const PHASE_FILTERS = ['all', 'p1', 'p2', 'p3', 'filed', 'approved'];
const pipe = { q: '', phase: 'all', area: '', sort: 'recent', limit: PAGE };

function pipelineResults() {
  const { drugs, items, drugsById } = getDB();
  let list = drugs;
  if (pipe.q.trim()) {
    const r = search(pipe.q, items, drugs, drugsById);
    list = r ? r.drugs : drugs;
  }
  const byArea = pipe.area ? list.filter((d) => (d.areas || []).includes(pipe.area)) : list;
  const counts = Object.fromEntries(PHASE_FILTERS.map((p) => [p, p === 'all' ? byArea.length : byArea.filter((d) => d.phase === p).length]));
  let shown = pipe.phase === 'all' ? byArea : byArea.filter((d) => d.phase === pipe.phase);
  if (!pipe.q.trim()) shown = [...shown].sort(pipe.sort === 'phase' ? byPhaseDesc : byActivity);
  return { shown, counts };
}

function pipelineListHTML() {
  const { shown } = pipelineResults();
  if (!shown.length) return emptyState(t('pipeline.empty'), t('pipeline.empty.sub'));
  const page = shown.slice(0, pipe.limit);
  const more = shown.length - page.length;
  return html`
    ${page.map(drugCard)}
    ${more > 0 ? html`<button type="button" class="btn secondary block" style="margin-top:14px" data-action="pipe-more">${t('feed.more', { n: Math.min(more, PAGE) })}</button>` : ''}`;
}

export function renderPipeline() {
  const { drugs } = getDB();
  const { counts } = pipelineResults();
  const areas = AREAS.filter((a) => a !== 'other' && drugs.some((d) => (d.areas || []).includes(a)));
  return html`
    <header class="page-head"><div><div class="eyebrow">${t('pipeline.sub')}</div><h1>${t('pipeline.title')}</h1></div></header>

    <label class="search">
      ${icon('search', { size: 18, width: 2 })}
      <span class="sr-only">${t('pipeline.search')}</span>
      <input type="search" id="pipe-q" placeholder="${t('pipeline.search')}" value="${pipe.q}" autocomplete="off" enterkeyhint="search">
    </label>

    <div class="chips" role="group" aria-label="${t('pipeline.phase')}">
      ${PHASE_FILTERS.filter((p) => p === 'all' || counts[p]).map((p) => html`
        <button type="button" class="chip" data-action="pipe-phase" data-phase="${p}" aria-pressed="${pipe.phase === p}">
          ${p === 'all' ? t('feed.all') : t(`phase.${p}`)} <span class="chip-count">${counts[p]}</span>
        </button>`)}
    </div>

    <div class="pipe-tools">
      <label class="pipe-area">
        <span class="sr-only">${t('filters.area')}</span>
        <select id="pipe-area" data-change="pipe-area">
          <option value="">${t('pipeline.allareas')}</option>
          ${areas.map((a) => html`<option value="${a}" ${pipe.area === a ? 'selected' : ''}>${t(`area.${a}`)}</option>`)}
        </select>
      </label>
      <div class="segmented compact" role="group" aria-label="${t('search.sort')}">
        <button type="button" data-action="pipe-sort" data-sort="recent" aria-pressed="${pipe.sort === 'recent'}">${t('search.sort.recent')}</button>
        <button type="button" data-action="pipe-sort" data-sort="phase" aria-pressed="${pipe.sort === 'phase'}">${t('pipeline.sort.phase')}</button>
      </div>
    </div>

    <div id="pipe-list">${pipelineListHTML()}</div>
  `;
}

export function refreshPipelineList() {
  const el = document.getElementById('pipe-list');
  if (el) el.innerHTML = toString(pipelineListHTML());
}

export function setPipeline(patch) {
  Object.assign(pipe, patch, 'limit' in patch ? {} : { limit: PAGE });
}

export function pipelineMore() {
  pipe.limit += PAGE;
  refreshPipelineList();
}

const TRIAL_STATUS = {
  it: {
    RECRUITING: 'In reclutamento', NOT_YET_RECRUITING: 'Non ancora in reclutamento', ACTIVE_NOT_RECRUITING: 'Attivo, reclutamento chiuso',
    COMPLETED: 'Completato', TERMINATED: 'Interrotto', SUSPENDED: 'Sospeso', WITHDRAWN: 'Ritirato', ENROLLING_BY_INVITATION: 'Su invito', UNKNOWN: 'Sconosciuto',
  },
  en: {
    RECRUITING: 'Recruiting', NOT_YET_RECRUITING: 'Not yet recruiting', ACTIVE_NOT_RECRUITING: 'Active, not recruiting',
    COMPLETED: 'Completed', TERMINATED: 'Terminated', SUSPENDED: 'Suspended', WITHDRAWN: 'Withdrawn', ENROLLING_BY_INVITATION: 'By invitation', UNKNOWN: 'Unknown',
  },
};

function trialStatus(s) {
  return TRIAL_STATUS[lang()]?.[s] || s || '';
}

function trialPhase(phases) {
  if (!phases?.length) return '';
  const nums = phases.map((p) => p.replace('EARLY_PHASE', '0').replace('PHASE', ''));
  return `${lang() === 'en' ? 'Phase' : 'Fase'} ${nums.join('/')}`;
}

function statusLabel(s) {
  if (!s) return t('status.none');
  return t(`status.${s.status}`);
}

export function renderDrug(id) {
  const L = lang();
  const d = getDB().drugsById.get(id);
  const nav = html`<div class="navbar"><button type="button" class="back" data-action="back">${icon('back', { size: 22, width: 2.2 })}${t('back')}</button>
    ${d ? html`<div class="actions"><button type="button" class="icon-btn plain" data-action="follow-drug" data-drug="${d.id}" aria-pressed="${isWatchedDrug(d.id)}" aria-label="${isWatchedDrug(d.id) ? t('unfollow.drug') : t('follow.drug')}">${icon('star', { fill: isWatchedDrug(d.id) })}</button></div>` : ''}</div>`;
  if (!d) return html`${nav}${emptyState(t('drug.notfound'), '')}`;

  const milestones = [...(d.milestones || [])].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const news = itemsForDrug(id);
  const regulators = [
    { key: 'FDA', s: d.fda },
    { key: 'EMA', s: d.ema },
  ];

  return html`
    ${nav}
    <header class="article-head">
      <h1>${d.brands?.length ? d.brands.join(' / ') : d.inn}</h1>
      <div class="meta">${d.inn} · ${d.company}</div>
    </header>

    <button type="button" class="btn ${isWatchedDrug(d.id) ? 'secondary' : ''} block" data-action="follow-drug" data-drug="${d.id}" aria-pressed="${isWatchedDrug(d.id)}">
      ${icon('star', { size: 18, fill: isWatchedDrug(d.id) })}${isWatchedDrug(d.id) ? t('following') : t('follow.drug')}
    </button>

    <section class="panel">
      <h2 class="section-label">${t('path')}</h2>
      ${phaseBar(d.phase, { large: true, from: 'preclinical' })}
      ${d.asOf ? html`<p class="meta" style="font-size:12px;color:var(--muted);margin-top:10px">${t('pipeline.asof')}: ${formatDate(d.asOf, L)}</p>` : ''}
    </section>

    <section class="panel">
      <dl class="facts" style="grid-template-columns:1fr">
        ${d.modality ? html`<div><dt>${t('drug.modality')}</dt><dd>${pick(d.modality, L)}</dd></div>` : ''}
        ${d.target ? html`<div><dt>${t('drug.target')}</dt><dd>${pick(d.target, L)}</dd></div>` : ''}
        ${d.mechanism ? html`<div><dt>${t('drug.mechanism')}</dt><dd style="font-weight:400;line-height:1.5">${richText(pick(d.mechanism, L))}</dd></div>` : ''}
      </dl>
    </section>

    <h2 class="section">${t('drug.status')}</h2>
    <div class="list">
      ${regulators.map((r) => html`
        ${r.s?.url ? html`<a class="row" href="${r.s.url}" target="_blank" rel="noopener">` : html`<div class="row">`}
          <span class="stack">
            <span class="title">${t(`auth.${r.key}`)}</span>
            <span class="sub">${statusLabel(r.s)}${r.s?.date ? ` · ${formatDate(r.s.date, L)}` : ''}${r.s?.ref ? ` · ${r.s.ref}` : ''}</span>
          </span>
          ${r.s?.url ? html`<span class="chev" style="color:var(--accent)">${icon('external', { size: 18 })}</span></a>` : html`</div>`}
      `)}
    </div>

    ${milestones.length ? html`
      <h2 class="section">${t('drug.timeline')}</h2>
      <div class="panel" style="margin-top:0">
        <ol class="timeline">
          ${milestones.map((m) => html`<li><span class="dot" aria-hidden="true"></span><div class="body">
            <span class="when">${formatDate(m.date, L)} · ${m.authority ? t(`auth.${m.authority}`) : ''}</span>
            <span class="what">${pick(m.label, L)}</span>
            ${m.url ? html`<a href="${m.url}" target="_blank" rel="noopener">${t('sources')}</a>` : ''}
          </div></li>`)}
        </ol>
      </div>` : ''}

    ${d.trials?.length ? html`
      <h2 class="section">${t('drug.trials')}</h2>
      <div class="list">
        ${d.trials.map((tr) => html`
          <a class="row" href="https://clinicaltrials.gov/study/${tr.nct}" target="_blank" rel="noopener">
            <span class="stack"><span class="title">${tr.acronym || tr.nct}</span><span class="sub">${tr.nct} · ${trialPhase(tr.phases)} · ${trialStatus(tr.status)}</span></span>
            <span class="chev">${icon('external', { size: 18 })}</span>
          </a>`)}
      </div>` : ''}

    ${news.length ? html`<h2 class="section">${t('drug.news')}</h2>${news.map((n) => newsCard(n))}` : ''}
  `;
}
