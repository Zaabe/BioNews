// Notifiche per la watchlist.
// - Avvisi locali: all'apertura dell'app, le novità dei farmaci seguiti generano una notifica di sistema.
// - Web Push (anche ad app chiusa): attivo solo se in config.js sono impostati chiave VAPID e endpoint del server.
import { config } from './config.js';
import { getState, setState } from './store.js';
import { getDB, matchesWatch } from './data.js';
import { pick } from './util.js';

export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function notificationStatus() {
  if (!('Notification' in window) || !('serviceWorker' in navigator)) {
    // Su iPhone l'API compare solo quando l'app è aperta dalla schermata Home.
    return isIOS() && !isStandalone() ? 'needs-install' : 'unsupported';
  }
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission === 'granted' && getState().notifications) return 'on';
  return 'off';
}

function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function subscribePush() {
  if (!config.vapidPublicKey || !config.pushEndpoint || !('PushManager' in window)) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(config.vapidPublicKey),
  });
  await fetch(config.pushEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub, watch: getState().watch, lang: getState().lang }),
  });
}

/** Da chiamare dentro un gesto dell'utente (tocco su un pulsante). */
export async function enableNotifications() {
  const status = notificationStatus();
  if (status === 'needs-install' || status === 'unsupported' || status === 'denied') return status;
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'off';
  setState({ notifications: true });
  try { await subscribePush(); } catch (e) { console.warn('Iscrizione push non riuscita', e); }
  return 'on';
}

export function disableNotifications() {
  setState({ notifications: false });
}

/** Notizie della watchlist più recenti dell'ultima visita (per badge e avvisi). */
export function unseenWatchItems() {
  const s = getState();
  if (!s.lastSeen) return [];
  return getDB().items.filter((x) => matchesWatch(x, s.watch) && String(x.date) > s.lastSeen);
}

export async function notifyNewWatchItems() {
  const items = unseenWatchItems();
  if ('setAppBadge' in navigator) {
    try { items.length ? await navigator.setAppBadge(items.length) : await navigator.clearAppBadge(); } catch { /* non supportato */ }
  }
  if (notificationStatus() !== 'on') return;
  const s = getState();
  const fresh = items.filter((x) => !s.notified.includes(x.id)).slice(0, 3);
  if (!fresh.length) return;
  const reg = await navigator.serviceWorker.ready;
  for (const x of fresh) {
    await reg.showNotification(pick(x.title, s.lang), {
      body: (x.companies || []).join(' · '),
      tag: x.id,
      icon: 'icons/icon-192.png',
      data: { url: `#/article/${encodeURIComponent(x.id)}` },
    });
  }
  setState({ notified: [...s.notified, ...fresh.map((x) => x.id)].slice(-200) });
}

/** Segna come viste tutte le notizie fino alla più recente. */
export function markSeen() {
  const newest = getDB().items[0]?.date;
  if (newest) setState({ lastSeen: String(newest) });
}
