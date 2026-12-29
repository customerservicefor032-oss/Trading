/**
 * Notifications de transition d'état du module « Pullback + Rejet ».
 *
 * Logique pure, sans DOM ni horloge implicite : `nextPrNotification` reçoit
 * l'instant courant. Une seule notification par changement d'état, jamais de
 * répétition tant que l'état ne bouge pas.
 */

import { PR_STATES } from './pullback_rejet.js';

export const PR_NOTIF_TAG = 'pullback-rejet';

export const PR_NOTIF_MODES = {
  ALL: 'all',
  SIGNAL: 'signal',
};

const SIGNAL_STATES = [PR_STATES.SIGNAL_BUY, PR_STATES.SIGNAL_SELL];
const OSCILLATING_STATES = [PR_STATES.MILIEU, PR_STATES.PULLBACK];
const TRACKED_STATES = [
  PR_STATES.CASSURE_RES,
  PR_STATES.CASSURE_SUP,
  PR_STATES.MILIEU,
  PR_STATES.PULLBACK,
  PR_STATES.REJET,
  PR_STATES.SIGNAL_BUY,
  PR_STATES.SIGNAL_SELL,
  PR_STATES.RANGE_H1,
  PR_STATES.CHASSE,
  PR_STATES.RATIO,
];

export const PR_NOTIF_LIMITS = {
  windowMs: 5 * 60 * 1000,
  flipsLimit: 3,
  silenceMs: 10 * 60 * 1000,
};

export const createPrNotifState = (saved = null) => ({
  lastState: saved?.lastState ?? null,
  lastNotified: saved?.lastNotified ?? null,
  flips: Array.isArray(saved?.flips) ? saved.flips : [],
  silencedUntil: saved?.silencedUntil ?? 0,
});

export const isSignalState = (state) => SIGNAL_STATES.includes(state);

/** Nombre de cases cochées, pour le « checklist n/4 » des notifications. */
export function checklistCount(result) {
  const c = (result && result.checklist) || {};
  return [c.sensH1, c.zone, c.rejet, c.bos].filter(Boolean).length;
}

const zoneSide = (result) => (result.direction === 'SELL' ? 'SELL' : 'BUY');

const zoneEdge = (result) => {
  const zone = result.zone;
  if (!zone) return null;
  const ref = Number.isFinite(result.price) ? result.price : result.m1;
  const [low, high] = zoneSide(result) === 'BUY' ? zone.buy : zone.sell;
  return Math.abs(ref - low) <= Math.abs(ref - high) ? low : high;
};

const usd = (value) => (Number.isFinite(value) ? value.toFixed(2) : '—');

/** Texte exact demandé pour chaque état. */
export function prNotificationText(result) {
  const count = checklistCount(result);
  const side = zoneSide(result);
  const state = result.state;
  const base = (body) => ({ title: body, body: result.reason || '', sound: false });

  if (state === PR_STATES.MILIEU) {
    const edge = zoneEdge(result);
    return {
      title: '⚠️ MILIEU : NE PAS ENTRER',
      body: `Prix ${usd(result.price ?? result.m1)} · zone ${side} à ${edge === null ? '—' : usd(edge)} · checklist ${count}/4`,
      sound: false,
    };
  }
  if (state === PR_STATES.PULLBACK) {
    return {
      title: `👀 DANS LA ZONE ${side}`,
      body: `Attendre rejet M1 · checklist ${count}/4`,
      sound: false,
    };
  }
  if (state === PR_STATES.REJET) {
    return {
      title: '🔥 REJET M1',
      body: `${count}/4 · attendre BOS`,
      sound: false,
    };
  }
  if (isSignalState(state)) {
    const levels = result.levels || {};
    const distance = Math.abs((levels.entry ?? 0) - (levels.stopLoss ?? 0));
    const risk = Number.isFinite(result.riskAmount) ? result.riskAmount : distance;
    const unit = result.riskUnit || '$';
    return {
      title: '✅ 4/4 Pullback+Rejet, vérifier capture avant entrée',
      body: `${side} · ${usd(levels.entry)} SL ${usd(levels.stopLoss)} TP ${usd(levels.tp)} · Risque ${usd(risk)} ${unit}`,
      sound: true,
    };
  }
  if (state === PR_STATES.CASSURE_RES || state === PR_STATES.CASSURE_SUP) {
    return {
      title: state,
      body: `Prix ${usd(result.price ?? result.m1)} · pas de rejet · attente du repli dans la zone ${side}`,
      sound: false,
    };
  }
  if (state === PR_STATES.RANGE_H1) {
    return base('⛔ RANGE H1 : PAS DE TRADE');
  }
  if (state === PR_STATES.CHASSE) {
    return base('❌ CHASSE INTERDITE');
  }
  if (state === PR_STATES.RATIO) {
    return base('❌ RATIO TROP FAIBLE');
  }
  return base(state);
}

/**
 * Décide s'il faut notifier, et rend l'état du notificateur à conserver.
 * @param {object} prev état précédent (createPrNotifState)
 * @param {string} state état courant du module
 * @param {number} nowMs instant courant en millisecondes
 * @param {{mode?: string}} options mode = 'all' (défaut) ou 'signal'
 */
export function nextPrNotification(prev, state, nowMs, options = {}) {
  const mode = options.mode === PR_NOTIF_MODES.SIGNAL ? PR_NOTIF_MODES.SIGNAL : PR_NOTIF_MODES.ALL;
  const limits = { ...PR_NOTIF_LIMITS, ...(options.limits || {}) };
  const next = { ...prev, flips: (prev.flips || []).filter((t) => nowMs - t <= limits.windowMs) };

  if (!TRACKED_STATES.includes(state)) {
    next.lastState = state;
    return { notify: false, next, reason: 'etat non notifie' };
  }

  const previousState = prev.lastState;
  next.lastState = state;

  if (state === prev.lastNotified) return { notify: false, next, reason: 'etat inchange' };

  const signal = isSignalState(state);
  if (!signal && mode === PR_NOTIF_MODES.SIGNAL) {
    return { notify: false, next, reason: 'mode signal seulement' };
  }

  const oscillating = OSCILLATING_STATES.includes(state) && OSCILLATING_STATES.includes(previousState) && state !== previousState;
  if (oscillating) next.flips.push(nowMs);
  if (next.flips.length > limits.flipsLimit) next.silencedUntil = nowMs + limits.silenceMs;

  if (!signal && nowMs < next.silencedUntil) {
    /* Marque l'etat comme vu : sinon il serait notifie en retard a la fin du silence. */
    next.lastNotified = state;
    return { notify: false, next, reason: 'silence anti-spam' };
  }

  next.lastNotified = state;
  return { notify: true, next, reason: signal ? 'signal' : 'transition' };
}
