/**
 * Notifications du moteur scalp M5/M15.
 *
 * Quatre événements, tag unique « scalp » :
 *   POTENTIEL  65-69, silencieux, jamais une entrée ;
 *   CONFIRMÉ   ≥ 70, avec son, une fois par sens + bougie ;
 *   INVALIDÉ   le potentiel retombe sous 65 ou change de sens ;
 *   EXPIRÉ     un confirmé non pris au bout de 3 bougies M5 (15 min).
 *
 * États séparés de ceux du module Pullback + Rejet : ni le même tag, ni les
 * mêmes clés, ni le même stockage.
 */

export const SCALP_NOTIF_TAG = 'scalp';

export const SCALP_MODES = { ALL: 'all', CONFIRM: 'confirm' };

export const SCALP_NOTIF_LIMITS = {
  windowMs: 5 * 60 * 1000,
  flipsLimit: 3,
  silenceMs: 10 * 60 * 1000,
  expireMs: 15 * 60 * 1000,
};

export const createScalpNotifState = (saved = null) => ({
  lastKind: saved?.lastKind ?? null,
  lastDirection: saved?.lastDirection ?? null,
  lastPotential: saved?.lastPotential ?? null,
  lastConfirmedKey: saved?.lastConfirmedKey ?? null,
  confirmedAt: saved?.confirmedAt ?? 0,
  confirmedEntry: saved?.confirmedEntry ?? null,
  confirmedStop: saved?.confirmedStop ?? null,
  confirmedTp1: saved?.confirmedTp1 ?? null,
  expiredKey: saved?.expiredKey ?? null,
  lastRangeKey: saved?.lastRangeKey ?? null,
  flips: Array.isArray(saved?.flips) ? saved.flips : [],
  silencedUntil: saved?.silencedUntil ?? 0,
});

const usd = (v) => (Number.isFinite(v) ? v.toFixed(2) : '—');
const sideOf = (direction) => (direction === 'SELL' ? 'SELL' : 'BUY');

/** Textes imposés pour chaque événement. */
export function scalpNotificationText(view) {
  const side = sideOf(view.direction);
  const l = view.levels || {};

  if (view.event === 'potentiel') {
    return {
      title: `👀 POTENTIEL ${side} · score ${view.score ?? '—'}/100 · prix ${usd(view.price)}`,
      body: `Entrée prévue ${usd(l.entry)} · SL ${usd(l.stopLoss)} · TP ${usd(l.tp1)}\n⚠️ NE PAS ENTRER, attendre confirmation 70+`,
      sound: false,
    };
  }
  if (view.event === 'confirme') {
    return {
      title: `✅ ${side} CONFIRMÉ · score ${view.score ?? '—'}/100 · régime ${view.regime || 'TENDANCE'}`,
      body: `Entrée ${usd(l.entry)} · SL ${usd(l.stopLoss)} · TP1 ${usd(l.tp1)} · TP2 ${usd(l.tp2)}\nRisque 0.01 lot : ${usd(view.risk)}$ · ADX ${Number.isFinite(view.adx) ? Math.round(view.adx) : '—'}`,
      sound: true,
    };
  }
  if (view.event === 'invalide') {
    return {
      title: `❌ POTENTIEL ${side} ANNULÉ`,
      body: `score retombé à ${view.score ?? '—'}`,
      sound: false,
    };
  }
  if (view.event === 'expire') {
    return view.why === 'prix'
      ? { title: '⏰ SIGNAL EXPIRÉ, prix déjà parti', body: 'Ne pas chasser le prix.', sound: false }
      : { title: '⏰ SIGNAL EXPIRÉ', body: 'Ne pas chasser le prix.', sound: false };
  }
  if (view.event === 'range_signal') {
    return {
      title: `✅ REJET ${side} EN RANGE`,
      body: `Entrée ${usd(l.entry)} · SL ${usd(l.stopLoss)} · TP1 milieu ${usd(l.tp1)} · TP2 bord ${usd(l.tp2)}`,
      sound: false,
    };
  }
  if (view.event === 'range_veille') {
    return { title: '👀 RANGE M15 · surveillance', body: view.reason || 'Aucun rejet pour le moment.', sound: false };
  }
  return { title: 'Scalp', body: view.reason || '', sound: false };
}

/**
 * @param {object} prev état du notificateur
 * @param {{kind: string, direction?: string|null, triggerEpoch?: number|null}} view vue courante
 * @param {number} nowMs instant courant
 * @param {{mode?: string}} options mode = 'all' (défaut) ou 'confirm'
 */
export function nextScalpNotification(prev, view, nowMs, options = {}) {
  const mode = options.mode === SCALP_MODES.CONFIRM ? SCALP_MODES.CONFIRM : SCALP_MODES.ALL;
  const limits = { ...SCALP_NOTIF_LIMITS, ...(options.limits || {}) };
  const next = { ...prev, flips: (prev.flips || []).filter((t) => nowMs - t <= limits.windowMs) };
  const finish = (event, reason, why = null) => {
    next.lastKind = view.kind;
    next.lastDirection = view.direction || null;
    return { notify: Boolean(event), event: event || null, next, reason, why };
  };

  /* EXPIRÉ : prix déjà parti, plus de 3 bougies M5, ou signal remplacé. */
  if (prev.confirmedAt && prev.lastConfirmedKey && prev.expiredKey !== prev.lastConfirmedKey) {
    const buy = prev.confirmedDirection === 'BUY';
    const price = Number.isFinite(view.price) ? view.price : null;
    let moved = false;
    if (price !== null && Number.isFinite(prev.confirmedEntry) && Number.isFinite(prev.confirmedStop) && Number.isFinite(prev.confirmedTp1)) {
      const hitStop = buy ? price <= prev.confirmedStop : price >= prev.confirmedStop;
      const distance = Math.abs(prev.confirmedTp1 - prev.confirmedEntry);
      const progress = distance > 0
        ? (buy ? price - prev.confirmedEntry : prev.confirmedEntry - price) / distance
        : 0;
      moved = hitStop || progress >= 0.5;
    }
    const stale = nowMs - prev.confirmedAt >= limits.expireMs;
    const replaced = view.kind === 'confirme' && `${view.direction}|${view.triggerEpoch}` !== prev.lastConfirmedKey;
    if (moved || stale || replaced) {
      next.expiredKey = prev.lastConfirmedKey;
      next.confirmedAt = 0;
      return finish('expire', moved ? 'prix déjà parti' : 'confirmé expiré', moved ? 'prix' : 'temps');
    }
  }

  /* INVALIDÉ : le potentiel disparaît ou change de sens. */
  const nowPotential = view.kind === 'potentiel' ? view.direction : null;
  if (prev.lastPotential && nowPotential !== prev.lastPotential && view.kind !== 'confirme') {
    next.lastPotential = nowPotential;
    if (mode === SCALP_MODES.ALL) {
      next.lastKind = view.kind;
      next.lastDirection = prev.lastPotential;
      return { notify: true, event: 'invalide', next, reason: 'potentiel annulé' };
    }
  }
  next.lastPotential = nowPotential;

  /* CONFIRMÉ : une fois par sens + bougie, passe toujours. */
  if (view.kind === 'confirme') {
    const key = `${view.direction}|${view.triggerEpoch}`;
    if (key !== prev.lastConfirmedKey) {
      next.lastConfirmedKey = key;
      next.confirmedAt = nowMs;
      const l = view.levels || {};
      next.confirmedDirection = view.direction || null;
      next.confirmedEntry = Number.isFinite(l.entry) ? l.entry : null;
      next.confirmedStop = Number.isFinite(l.stopLoss) ? l.stopLoss : null;
      next.confirmedTp1 = Number.isFinite(l.tp1) ? l.tp1 : null;
      return finish('confirme', 'signal confirmé');
    }
    return finish(null, 'confirmé déjà notifié');
  }

  /* POTENTIEL : silencieux, une fois par sens, avec anti-spam. */
  if (view.kind === 'potentiel') {
    next.flips.push(nowMs);
    if (next.flips.length > limits.flipsLimit) next.silencedUntil = nowMs + limits.silenceMs;
    if (mode === SCALP_MODES.CONFIRM) return finish(null, 'mode confirmé seulement');
    if (prev.lastPotential === view.direction && prev.lastKind === 'potentiel') return finish(null, 'potentiel déjà notifié');
    if (nowMs < next.silencedUntil) return finish(null, 'silence anti-spam');
    return finish('potentiel', 'potentiel');
  }

  /* RANGE : rejet ou surveillance, silencieux. */
  if (view.kind === 'range_signal' || view.kind === 'range_veille') {
    const key = `${view.kind}|${view.direction || ''}`;
    if (key === prev.lastRangeKey) return finish(null, 'range inchangé');
    next.lastRangeKey = key;
    if (nowMs < next.silencedUntil) return finish(null, 'silence anti-spam');
    return finish(view.kind, view.kind);
  }

  return finish(null, 'rien à signaler');
}
