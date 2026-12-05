// Grafici dei risultati degli studi (SVG accessibili, colori dal tema).
import { html, raw, esc, pick } from './util.js';
import { t } from './i18n.js';

function fmt(n, L, digits) {
  return new Intl.NumberFormat(L === 'en' ? 'en-GB' : 'it-IT', {
    minimumFractionDigits: digits ?? 0,
    maximumFractionDigits: digits ?? 2,
  }).format(n);
}

/** Barre orizzontali: una riga per gruppo/braccio dello studio. I valori negativi sono disegnati in modulo. */
export function barChart(chart, L) {
  const W = 320;
  const valueSpace = 64;
  const rowH = 48;
  const bars = chart.bars || [];
  const max = chart.max ?? (Math.max(...bars.map((b) => Math.abs(b.value)), 0) || 1);
  const H = bars.length * rowH;

  const valueText = (b) => b.display ? pick(b.display, L)
    : `${b.value < 0 ? '−' : ''}${fmt(Math.abs(b.value), L, chart.digits)}${chart.suffix || ''}`;

  const rows = bars.map((b, i) => {
    const y = i * rowH;
    const w = Math.max(2, (Math.abs(b.value) / max) * (W - valueSpace));
    return `
      <text class="lbl" x="0" y="${y + 14}">${esc(pick(b.label, L))}</text>
      <rect class="bar${b.highlight ? ' hi' : ''}" x="0" y="${y + 22}" width="${w.toFixed(1)}" height="16" rx="4"></rect>
      <text class="val" x="${(w + 8).toFixed(1)}" y="${y + 35}">${esc(valueText(b))}</text>`;
  }).join('');

  const summary = bars.map((b) => `${pick(b.label, L)}: ${valueText(b)}`).join('; ');

  return html`
    <figure class="chart">
      <figcaption>
        <span class="t">${pick(chart.title, L)}</span>
        ${chart.unit ? html`<span class="u">${pick(chart.unit, L)}</span>` : ''}
      </figcaption>
      ${raw(`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${pick(chart.title, L)}. ${summary}`)}">${rows}</svg>`)}
      <table class="sr-only">
        <caption>${t('chart.data')}</caption>
        <tbody>${bars.map((b) => html`<tr><th scope="row">${pick(b.label, L)}</th><td>${valueText(b)}</td></tr>`)}</tbody>
      </table>
      ${chart.note ? html`<p class="note">${pick(chart.note, L)}</p>` : ''}
    </figure>`;
}

export function renderChart(chart, L) {
  return barChart(chart, L);
}
