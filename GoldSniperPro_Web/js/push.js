/**
 * Abonnement aux alertes 24/7.
 *
 * Le navigateur crée un abonnement Web Push ; un robot GitHub Actions (gratuit)
 * surveille le marché et envoie le signal, même téléphone verrouillé.
 */

export const VAPID_PUBLIC_KEY =
  'BDNJClzjYZqEPUhayoizTPIM0D9HHN8oRaat7HB0o1gCDZdFQIh1Bm1ShLj5dqDBEQK-mqU5z9PVthKx_45il3o';

export const SUBSCRIPTION_SECRET_URL =
  'https://github.com/customerservicefor032-oss/Trading/settings/secrets/actions/new';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

export async function subscribeToPush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    throw new Error("Ce navigateur ne gère pas les notifications push (iPhone : installe l'app depuis l'écran d'accueil).");
  }
  if (Notification.permission !== 'granted') {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('Autorisation refusée.');
  }

  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ||
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
    }));

  return subscription.toJSON();
}

export async function currentSubscription() {
  if (!('serviceWorker' in navigator)) return null;
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  return subscription ? subscription.toJSON() : null;
}

export async function unsubscribeFromPush() {
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (subscription) await subscription.unsubscribe();
}
