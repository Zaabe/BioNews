// Schermata Digest: riepilogo del periodo, con numeri per tipo e notizie dalla watchlist.
import { html, daysAgo, formatDate } from '../util.js';
import { t, lang, TYPES } from '../i18n.js';
import { getDB, matchesWatch } from '../data.js';
import { getState } from '../store.js';
import { newsCard } from '../ui.js';

const PERIODS = { daily: 1, weekly: 7, monthly: 30 };
const session = { period: null };

export function setDigestPeriod(p) { session.period = p; }

export function renderDigest() {
  const L = lang();
  const s = getState();
  const period = session.period || s.digest.period;
  const days = PERIODS[period] ?? 1;
  const all = getDB().items;
  const inPeriod = all.filter((x) => daysAgo(x.date) < days);
  const byType = TYPES.map((k) => ({ k, n: inPeriod.filter((x) => x.type === k).length })).filter((x) => x.n);
  const fromWatch = inPeriod.filter((x) => matchesWatch(x, s.watch));
  // In evidenza: prima i contenuti editoriali, poi i più recenti.
  const top = [...inPeriod].sort((a, b) => (a.origin === 'curated' ? -1 : 0) - (b.origin === 'curated' ? -1 : 0)).slice(0, 6);
  const fallback = all.slice(0, 5);

  return html`
    <header class="page-head">
      <div><div class="eyebrow">${formatDate(new Date().toISOString().slice(0, 10), L, 'long')}</div><h1>${t('digest.title')}</h1></div>
    </header>

    <div class="segmented" role="group" aria-label="${t('digest.period.label')}">
      ${Object.keys(PERIODS).map((p) => html`<button type="button" data-action="digest-period" data-period="${p}" aria-pressed="${p === period}">${t(`digest.${p}`)}</button>`)}
    </div>

    ${inPeriod.length ? html`
      <div class="stats">
        ${byType.map((x) => html`<div class="stat"><div class="n">${x.n}</div><div class="l">${t(`type.${x.k}.pl`)}</div></div>`)}
      </div>
      ${fromWatch.length ? html`<h2 class="section">${t('digest.fromwatch')}</h2>${fromWatch.map((x) => newsCard(x))}` : ''}
      <h2 class="section">${t('digest.top')}</h2>
      ${top.map((x) => newsCard(x))}
    ` : html`
      <div class="empty" style="margin-top:14px"><strong>${t('digest.empty')}</strong>${t('digest.empty.sub')}</div>
      <h2 class="section">${t('feed.latest')}</h2>
      ${fallback.map((x) => newsCard(x))}
    `}
  `;
}
