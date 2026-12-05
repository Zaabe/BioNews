// Schermata Watchlist: farmaci e aziende seguiti, novità e attivazione notifiche.
import { html, icon } from '../util.js';
import { t } from '../i18n.js';
import { getDB, matchesWatch } from '../data.js';
import { getState } from '../store.js';
import { newsCard, emptyState } from '../ui.js';
import { drugCard } from './pipeline.js';
import { notificationStatus } from '../notify.js';

export function notifyPanel() {
  const st = notificationStatus();
  const msg = {
    on: t('watch.notify.on'),
    off: t('watch.notify.off'),
    'needs-install': t('watch.notify.ios'),
    denied: t('watch.notify.denied'),
    unsupported: t('watch.notify.unsupported'),
  }[st];
  return html`
    <section class="panel" style="display:flex;gap:12px;align-items:flex-start">
      <span style="color:var(--accent);flex:none">${icon('bell')}</span>
      <div style="display:flex;flex-direction:column;gap:10px;flex:1">
        <strong>${t('watch.notify.title')}</strong>
        <p style="font-size:15px;line-height:1.45;color:var(--text-2)">${msg}</p>
        ${st === 'off' ? html`<button type="button" class="btn" data-action="enable-notifications">${t('watch.notify.enable')}</button>` : ''}
      </div>
    </section>`;
}

export function renderWatch() {
  const s = getState();
  const { drugsById, items } = getDB();
  const drugs = s.watch.drugs.map((id) => drugsById.get(id)).filter(Boolean);
  const companies = s.watch.companies;
  const updates = items.filter((x) => matchesWatch(x, s.watch)).slice(0, 10);

  if (!drugs.length && !companies.length) {
    return html`
      <header class="page-head"><h1>${t('watch.title')}</h1></header>
      ${emptyState(t('watch.empty'), t('watch.empty.sub'), html`<div><a class="btn" href="#/pipeline">${t('watch.browse')}</a></div>`)}
      ${notifyPanel()}`;
  }

  return html`
    <header class="page-head"><h1>${t('watch.title')}</h1></header>
    ${notifyPanel()}

    ${drugs.length ? html`<h2 class="section">${t('watch.drugs')}</h2>${drugs.map(drugCard)}` : ''}

    ${companies.length ? html`
      <h2 class="section">${t('watch.companies')}</h2>
      <div class="list">
        ${companies.map((c) => html`<div class="row"><span class="title">${c}</span>
          <button type="button" class="btn secondary" style="min-height:36px;padding:0 12px" data-action="follow-company" data-company="${c}" aria-label="${t('unfollow.drug')}: ${c}">${icon('close', { size: 16 })}</button></div>`)}
      </div>` : ''}

    <h2 class="section">${t('watch.updates')}</h2>
    ${updates.length ? updates.map((x) => newsCard(x)) : emptyState(t('feed.empty'), '')}
  `;
}
