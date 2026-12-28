/**
 * Notifications de transition du moteur scalp M5/M15.
 *
 * Même mécanique que le module Pullback + Rejet, mais état, textes et tag
 * séparés : « scalp ». Les deux notificateurs ne partagent rien, pour que les
 * deux flux ne se remplacent pas l'un l'autre sur iPhone.
 */

export const SCALP_NOTIF_TAG = 'scalp';

export const SCALP_STATES = {
  SIGNAL_BUY: 'SIGNAL_BUY',
  SIGNAL_SELL: 'SIGNAL_SELL',
  FORMATION: 'FORMATION',
  RANGE_SIGNAL_BUY: 'RANGE_SIGNAL_BUY',
  RANGE_SIGNAL_SELL: 'RANGE_SIGNAL_SELL',
  RANGE_VEILLE: 'RANGE_VEILLE',
  RIEN: 'RIEN',
};

const TRACKED = [
  SCALP_STATES.SIGNAL_BUY,
  SCALP_STATES.SIGNAL_SELL,
  SCALP_STATES.FORMATION,
  SCALP_STATES.RANGE_SIGNAL_BUY,
  SCALP_STATES.RANGE_SIGNAL_SELL,
  SCALP_STATES.RANGE_VEILLE,
];
const OSCILLATING = [SCALP_STATES.FORMATION, SCALP_STATES.RANGE_VEILLE];
const SOUND_STATES = [SCALP_STATES.SIGNAL_BUY, SCALP_STATES.SIGNAL_SELL];

export const SCALP_NOTIF_LIMITS = { windowMs: 5 * 60 * 1000, flipsLimit: 3, silenceMs: 10 * 60 * 1000 };

export const createScalpNotifState = (saved = null) => ({
  lastState: saved?.lastState ?? null,
  lastNotified: saved?.lastNotified ?? null,
  flips: Array.isArray(saved?.flips) ? saved.flips : [],
  silencedUntil: saved?.silencedUntil ?? 0,
});

export const isScalpSound = (state) => SOUND_STATES.includes(state);

const usd = (v) => (Number.isFinite(v) ? v.toFixed(2) : '—');

/**
 * @param {{state: string, score?: number|null, scoreV2?: number|null, direction?: string|null,
 *   levels?: object|null, reason?: string|null}} view
 */
export function scalpNotificationText(view) {
  const s = view.state;
  if (s === SCALP_STATES.SIGNAL_BUY || s === SCALP_STATES.SIGNAL_SELL) {
    const side = s === SCALP_STATES.SIGNAL_BUY ? 'BUY' : 'SELL';
    const l = view.levels || {};
    const risk = Math.abs((l.entry ?? 0) - (l.stopLoss ?? 0));
    return {
      title: `✅ SIGNAL ${side} M5 · note ${view.score ?? '—'}/100`,
      body: `Entrée ${usd(l.entry)} · SL ${usd(l.stopLoss)} · TP1 ${usd(l.tp1)} · risque ${usd(risk)} $`,
      sound: true,
    };
  }
  if (s === SCALP_STATES.FORMATION) {
    return {
      title: `🟡 EN FORMATION · note ${view.score ?? '—'}/100`,
      body: `Pas d'entrée : il manque ${70 - (view.score ?? 0)} point(s). Score v2 : ${view.scoreV2 ?? '—'}/100`,
      sound: false,
    };
  }
  if (s === SCALP_STATES.RANGE_SIGNAL_BUY || s === SCALP_STATES.RANGE_SIGNAL_SELL) {
    const side = s === SCALP_STATES.RANGE_SIGNAL_BUY ? 'BUY' : 'SELL';
    const l = view.levels || {};
    return {
      title: `✅ REJET ${side} EN RANGE`,
      body: `Entrée ${usd(l.entry)} · SL ${usd(l.stopLoss)} · TP milieu ${usd(l.tp1)} · TP bord ${usd(l.tp2)}`,
      sound: false,
    };
  }
  if (s === SCALP_STATES.RANGE_VEILLE) {
    return {
      title: '👀 RANGE M15 · surveillance',
      body: view.reason || 'Aucun rejet pour le moment.',
      sound: false,
    };
  }
  return { title: 'Scalp', body: view.reason || 'État sans notification.', sound: false };
}

export function nextScalpNotification(prev, state, nowMs, options = {}) {
  const limits = { ...SCALP_NOTIF_LIMITS, ...(options.limits || {}) };
  const next = { ...prev, flips: (prev.flips || []).filter((t) => nowMs - t <= limits.windowMs) };

  if (!TRACKED.includes(state)) {
    next.lastState = state;
    return { notify: false, next, reason: 'etat non notifie' };
  }
  const previousState = prev.lastState;
  next.lastState = state;
  if (state === prev.lastNotified) return { notify: false, next, reason: 'etat inchange' };

  const sound = SOUND_STATES.includes(state);
  const oscillating = OSCILLATING.includes(state) && OSCILLATING.includes(previousState) && state !== previousState;
  if (oscillating) next.flips.push(nowMs);
  if (next.flips.length > limits.flipsLimit) next.silencedUntil = nowMs + limits.silenceMs;

  if (!sound && nowMs < next.silencedUntil) {
    next.lastNotified = state;
    return { notify: false, next, reason: 'silence anti-spam' };
  }
  next.lastNotified = state;
  return { notify: true, next, reason: sound ? 'signal' : 'transition' };
}
