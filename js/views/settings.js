// Schermata Impostazioni: lingua, tema, livello di spiegazione, notifiche, digest, fonti.
import { html, icon, formatDate } from '../util.js';
import { t, lang } from '../i18n.js';
import { getDB } from '../data.js';
import { getState } from '../store.js';
import { notificationStatus } from '../notify.js';

const SOURCES = [
  { name: 'openFDA · Drugs@FDA', url: 'https://open.fda.gov/apis/drug/drugsfda/', key: 'fda' },
  { name: 'EMA · Medicines data', url: 'https://www.ema.europa.eu/en/medicines/download-medicine-data', key: 'ema' },
  { name: 'ClinicalTrials.gov', url: 'https://clinicaltrials.gov/data-api/api', key: 'ctgov' },
  { name: 'PubMed · NCBI E-utilities', url: 'https://www.ncbi.nlm.nih.gov/books/NBK25501/', key: 'pubmed' },
];

function select(id, action, value, options, label) {
  return html`
    <div class="opt-row">
      <label for="${id}">${label}</label>
      <select id="${id}" data-change="${action}">
        ${options.map(([v, l]) => html`<option value="${v}" ${String(v) === String(value) ? 'selected' : ''}>${l}</option>`)}
      </select>
    </div>`;
}

export function renderSettings() {
  const L = lang();
  const s = getState();
  const notif = notificationStatus();
  const meta = getDB().meta;
  const hours = Array.from({ length: 24 }, (_, h) => [h, `${String(h).padStart(2, '0')}:00`]);

  return html`
    <header class="page-head"><h1>${t('settings.title')}</h1></header>

    <section class="settings-group">
      <h2 class="section-label">${t('settings.display')}</h2>
      <div class="list">
        ${select('set-lang', 'lang', s.lang, [['it', 'Italiano'], ['en', 'English']], t('settings.lang'))}
        ${select('set-theme', 'theme', s.theme, [['system', t('settings.theme.system')], ['light', t('settings.theme.light')], ['dark', t('settings.theme.dark')]], t('settings.theme'))}
      </div>
    </section>

    <section class="settings-group">
      <h2 class="section-label">${t('settings.content')}</h2>
      <div class="list">
        ${select('set-level', 'level', s.level, [['simple', t('level.simple')], ['technical', t('level.technical')]], t('settings.level'))}
      </div>
    </section>

    <section class="settings-group">
      <h2 class="section-label">${t('settings.notifications')}</h2>
      <div class="list">
        <div class="opt-row">
          <label for="set-notif">${t('watch.notify.title')}</label>
          <span class="switch"><input type="checkbox" role="switch" id="set-notif" data-change="notifications" ${notif === 'on' ? 'checked' : ''} ${['needs-install', 'unsupported', 'denied'].includes(notif) ? 'disabled' : ''}><span></span></span>
        </div>
      </div>
      <p class="hint">${notif === 'needs-install' ? t('watch.notify.ios') : notif === 'denied' ? t('watch.notify.denied') : notif === 'unsupported' ? t('watch.notify.unsupported') : t('watch.notify.off')}</p>
    </section>

    <section class="settings-group">
      <h2 class="section-label">${t('settings.digest')}</h2>
      <div class="list">
        ${select('set-digest', 'digest-freq', s.digest.period, [['daily', t('settings.digest.daily')], ['weekly', t('settings.digest.weekly')]], t('settings.digest.freq'))}
        ${select('set-hour', 'digest-hour', s.digest.hour, hours, t('settings.digest.hour'))}
      </div>
    </section>

    <section class="settings-group">
      <h2 class="section-label">${t('settings.sources')}</h2>
      <div class="list">
        ${SOURCES.map((src) => html`
          <a class="row" href="${src.url}" target="_blank" rel="noopener">
            <span class="stack"><span class="title">${src.name}</span>
            ${meta.sources?.[src.key] ? html`<span class="sub">${meta.sources[src.key].ok === false
              ? (L === 'en' ? 'Last update failed' : 'Ultimo aggiornamento non riuscito')
              : `${meta.sources[src.key].items ?? 0} ${L === 'en' ? 'news in the period' : 'notizie nel periodo'}`}</span>` : ''}</span>
            <span class="chev">${icon('external', { size: 18 })}</span>
          </a>`)}
      </div>
      ${meta.sources?.translation ? html`<p class="hint">${t('settings.translation')}: ${meta.sources.translation.enabled
        ? `${meta.sources.translation.provider} · ${meta.sources.translation.mode === 'auto' ? t('settings.translation.on') : t('settings.translation.ondemand')}${meta.sources.translation.error ? ` (${t('settings.translation.error')})` : ''}`
        : t('settings.translation.off')}</p>` : ''}
      ${meta.updatedAt ? html`<p class="hint">${t('settings.lastupdate')}: ${formatDate(meta.updatedAt.slice(0, 10), L, 'long')} ${meta.updatedAt.slice(11, 16)} UTC</p>` : ''}
    </section>

    <section class="settings-group">
      <h2 class="section-label">${t('settings.about')}</h2>
      <p class="hint" style="margin-top:0">${t('settings.disclaimer')}</p>
    </section>
  `;
}
