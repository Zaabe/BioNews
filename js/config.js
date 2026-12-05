// Configurazione delle notifiche push (Web Push).
// Lasciare vuoto finché non c'è un server che invia le notifiche: l'app userà solo gli avvisi locali.
export const config = {
  vapidPublicKey: '', // chiave pubblica VAPID (base64url)
  pushEndpoint: '', // URL del server che salva le iscrizioni, es. https://api.example.org/subscribe
};
