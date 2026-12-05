// Schermate Pipeline (elenco farmaci monitorati) e scheda del singolo farmaco.
import { html, icon, pick, formatDate } from '../util.js';
import { t, lang, PHASES } from '../i18n.js';
import { getDB, itemsForDrug } from '../data.js';
import { isWatchedDrug } from '../store.js';
import { phaseBar, newsCard, emptyState, richText } from '../ui.js';

const byPhaseDesc = (a, b) => PHASES.indexOf(b.phase) - PHASES.indexOf(a.phase) || a.inn.localeCompare(b.inn);

export function drugCard(d) {
  const L = lang();
  return html`
    <a class="card drug-card" href="#/drug/${d.id}">
      <div class="card-row">
        <span class="name">${d.brands?.[0] ? `${d.brands[0]} · ${d.inn}` : d.inn}</span>
        ${isWatchedDrug(d.id) ? html`<span class="star">${icon('star', { size: 16, fill: true, label: t('following') })}</span>` : ''}
      </div>
      <div class="sub">${d.company} · ${(d.areas || []).map((a) => t(`area.${a}`)).join(', ')}${d.modality ? ` · ${pick(d.modality, L)}` : ''}</div>
      ${phaseBar(d.phase)}
      ${d.asOf ? html`<div class="asof">${t('pipeline.asof')}: ${formatDate(d.asOf, L)}</div>` : ''}
    </a>`;
}

export function renderPipeline() {
  const drugs = [...getDB().drugs].sort(byPhaseDesc);
  return html`
    <header class="page-head"><div><div class="eyebrow">${t('pipeline.sub')}</div><h1>${t('pipeline.title')}</h1></div></header>
    ${drugs.length ? drugs.map(drugCard) : emptyState(t('feed.empty'), '')}
  `;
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
