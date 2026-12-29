/**
 * Module « Pullback + Rejet » — XAUUSD, M1 déclencheur, M15 zones, H1 sens.
 *
 * Totalement séparé de la stratégie existante : ce fichier ne modifie ni le
 * moteur de signal, ni le score, ni les seuils, ni les SL/TP, ni le lot, ni
 * le magic. Il lit les bougies H1/M15/M1 et rend un état à afficher.
 *
 * Séquence exigée :
 *   1. sens H1 par fractales 2 bougies (sommets et creux croissants = BUY,
 *      décroissants = SELL, sinon RANGE et aucun signal) ;
 *   2. zone M15 : support = dernier creux, résistance = dernier sommet,
 *      largeur 1,5 $ ;
 *   3. déclencheur M1 dans la zone : mèche >= 60 % de la bougie, puis clôture
 *      au-delà du micro-swings (BOS) ; valable 3 bougies M1 ;
 *   4. SL à 0,3 $ au-delà du rejet, TP sur la zone opposée, ratio >= 1,5.
 */

export const PR_STATES = {
  RANGE_H1: '⛔ RANGE H1 : PAS DE TRADE',
  MILIEU: '⚠️ MILIEU : NE PAS ENTRER',
  CHASSE: '❌ CHASSE INTERDITE',
  PULLBACK: '👀 PULLBACK EN COURS',
  REJET: '🔥 REJET DÉTECTÉ, ATTENDRE BOS',
  RATIO: '❌ RATIO TROP FAIBLE',
  SIGNAL_BUY: '✅ SIGNAL BUY',
  CASSURE_RES: '📉 CASSURE RÉSISTANCE : ATTENTE PULLBACK',
  CASSURE_SUP: '📈 CASSURE SUPPORT : ATTENTE PULLBACK',
  SIGNAL_SELL: '✅ SIGNAL SELL',
  ATTENTE: '⏳ ATTENTE',
  DONNEES: '⏳ DONNÉES INSUFFISANTES',
};

export const PR_DEFAULTS = {
  fractal: 2,
  zoneWidth: 1.5,
  wickRatio: 0.6,
  stopBuffer: 0.3,
  minRatio: 1.5,
  chaseRatio: 0.7,
  validCandles: 3,
  approachUsd: 1.5,
  minH1: 20,
  minM15: 20,
  minM1: 20,
};

const isHigh = (candles, index, k) => {
  const h = candles[index].high;
  for (let d = 1; d <= k; d++) {
    if (index - d < 0 || index + d >= candles.length) return false;
    if (candles[index - d].high >= h || candles[index + d].high >= h) return false;
  }
  return true;
};

const isLow = (candles, index, k) => {
  const l = candles[index].low;
  for (let d = 1; d <= k; d++) {
    if (index - d < 0 || index + d >= candles.length) return false;
    if (candles[index - d].low <= l || candles[index + d].low <= l) return false;
  }
  return true;
};

/** Fractales confirmées : les k dernières bougies sont exclues, elles Répainttraient. */
export function swings(candles, k = PR_DEFAULTS.fractal) {
  const highs = [];
  const lows = [];
  const last = candles.length - 1 - k;
  for (let i = k; i <= last; i++) {
    if (isHigh(candles, i, k)) highs.push({ index: i, price: candles[i].high, epochSeconds: candles[i].epochSeconds });
    if (isLow(candles, i, k)) lows.push({ index: i, price: candles[i].low, epochSeconds: candles[i].epochSeconds });
  }
  return { highs, lows };
}

/** Sens H1 : sommets ET creux croissants = BUY, décroissants = SELL, sinon RANGE. */
export function h1Mode(h1, k = PR_DEFAULTS.fractal) {
  const { highs, lows } = swings(h1, k);
  if (highs.length < 2 || lows.length < 2) return { mode: 'RANGE', reason: 'Pas assez de swings H1 pour trancher.' };
  const high = highs.at(-1);
  const prevHigh = highs.at(-2);
  const low = lows.at(-1);
  const prevLow = lows.at(-2);
  const up = high.price > prevHigh.price && low.price > prevLow.price;
  const down = high.price < prevHigh.price && low.price < prevLow.price;
  const mode = up ? 'BUY' : down ? 'SELL' : 'RANGE';
  return {
    mode,
    high,
    prevHigh,
    low,
    prevLow,
    reason:
      mode === 'BUY'
        ? `Sommets ${high.price.toFixed(2)} > ${prevHigh.price.toFixed(2)} et creux ${low.price.toFixed(2)} > ${prevLow.price.toFixed(2)}.`
        : mode === 'SELL'
          ? `Sommets ${high.price.toFixed(2)} < ${prevHigh.price.toFixed(2)} et creux ${low.price.toFixed(2)} < ${prevLow.price.toFixed(2)}.`
          : 'Sommets et creux ne montent ni ne descendent ensemble : aucun sens autorisé.',
  };
}

/** Support = dernier creux swing M15, résistance = dernier sommet swing M15. */
export function m15Zone(m15, k = PR_DEFAULTS.fractal, width = PR_DEFAULTS.zoneWidth) {
  const { highs, lows } = swings(m15, k);
  if (!highs.length || !lows.length) return null;
  const support = lows.at(-1).price;
  const resistance = highs.at(-1).price;
  if (!(resistance > support)) return null;
  return {
    support,
    resistance,
    range: resistance - support,
    buy: [support, support + width],
    sell: [resistance - width, resistance],
  };
}

const wickShare = (candle) => {
  const range = candle.high - candle.low;
  if (!(range > 0)) return { bottom: 0, top: 0 };
  const bodyLow = Math.min(candle.open, candle.close);
  const bodyHigh = Math.max(candle.open, candle.close);
  return { bottom: (bodyLow - candle.low) / range, top: (candle.high - bodyHigh) / range };
};

/** Dernier micro-sommet / micro-creux M1 strictement avant un index. */
const microBefore = (m1, index, direction, k = 1) => {
  for (let i = index - 1; i >= k; i--) {
    if (direction === 'BUY' && isHigh(m1, i, k)) return { index: i, price: m1[i].high };
    if (direction === 'SELL' && isLow(m1, i, k)) return { index: i, price: m1[i].low };
  }
  return null;
};

/**
 * Cherche le rejet puis le BOS dans les `validCandles` dernières bougies M1.
 * @returns {{ phase: 'rejet'|'bos', candle: object, index: number, micro: object, bos: object|null }}
 */
export function m1Trigger(m1, direction, zone, opt = PR_DEFAULTS) {
  const [zoneLow, zoneHigh] = direction === 'BUY' ? zone.buy : zone.sell;
  const from = Math.max(opt.validCandles + 1, m1.length - (opt.validCandles + 1));
  for (let i = m1.length - 1; i >= from; i--) {
    const candle = m1[i];
    const share = wickShare(candle);
    const inZone =
      direction === 'BUY'
        ? candle.low >= zoneLow - 0.01 && candle.low <= zoneHigh + 0.01
        : candle.high <= zoneHigh + 0.01 && candle.high >= zoneLow - 0.01;
    const wick = direction === 'BUY' ? share.bottom : share.top;
    if (!inZone || wick < opt.wickRatio) continue;

    const micro = microBefore(m1, i, direction, 1);
    if (!micro) continue;

    for (let j = i + 1; j < m1.length; j++) {
      const after = m1[j];
      const broke = direction === 'BUY' ? after.close > micro.price : after.close < micro.price;
      if (broke) return { phase: 'bos', candle, index: i, micro, bos: { index: j, close: after.close, epochSeconds: after.epochSeconds } };
    }
    return { phase: 'rejet', candle, index: i, micro, bos: null };
  }
  return null;
}

/**
 * État complet à afficher.
 * @param {object} input
 * @param {Array} input.h1  bougies H1 {epochSeconds, open, high, low, close}
 * @param {Array} input.m15 bougies M15
 * @param {Array} input.m1  bougies M1
 * @param {number} input.price prix courant (bid/ask milieu)
 */
export function evaluatePullbackRejet({ h1 = [], m15 = [], m1 = [], price = null, settings = {} }) {
  const opt = { ...PR_DEFAULTS, ...settings };
  const checklist = { sensH1: false, zone: false, rejet: false, bos: false };
  const base = { state: PR_STATES.DONNEES, checklist, ratio: null, levels: null, zone: null, h1: null };

  if (h1.length < opt.minH1 || m15.length < opt.minM15 || m1.length < opt.minM1) {
    return { ...base, reason: `Bougies insuffisantes (H1 ${h1.length}, M15 ${m15.length}, M1 ${m1.length}).` };
  }

  const h1dir = h1Mode(h1, opt.fractal);
  const zone = m15Zone(m15, opt.fractal, opt.zoneWidth);
  const h1Last = h1.at(-1).close;
  const m15Last = m15.at(-1).close;
  const m1Last = m1.at(-1).close;
  const ref = Number.isFinite(price) ? price : m1Last;
  const context = { h1: h1Last, m15: m15Last, m1: m1Last, price: ref, h1dir, zone };

  if (!zone) return { ...base, ...context, reason: 'Swings M15 introuvables : zone indisponible.' };

  if (h1dir.mode === 'RANGE') {
    return { ...base, ...context, state: PR_STATES.RANGE_H1, reason: h1dir.reason };
  }

  const direction = h1dir.mode;
  checklist.sensH1 = true;

  const [zoneLow, zoneHigh] = direction === 'BUY' ? zone.buy : zone.sell;
  const otherZone = direction === 'BUY' ? zone.sell : zone.buy;
  const inOwnZone = ref >= zoneLow && ref <= zoneHigh;
  const inOtherZone = ref >= otherZone[0] && ref <= otherZone[1];
  const between = direction === 'BUY' ? ref > zoneHigh && ref < otherZone[0] : ref < zoneLow && ref > otherZone[1];

  const progress = direction === 'BUY' ? (ref - zone.support) / zone.range : (zone.resistance - ref) / zone.range;
  const levelsFor = (entry, stopLoss, tp) => {
    const risk = Math.abs(entry - stopLoss);
    const reward = Math.abs(tp - entry);
    return { entry, stopLoss, tp, risk, reward, ratio: risk > 0 ? reward / risk : null };
  };

  const trigger = inOwnZone ? m1Trigger(m1, direction, zone, opt) : null;

  if (inOwnZone && trigger) {
    checklist.zone = true;
    checklist.rejet = true;
    const entry = trigger.phase === 'bos' ? trigger.bos.close : m1Last;
    const stopLoss = direction === 'BUY'
      ? trigger.candle.low - opt.stopBuffer
      : trigger.candle.high + opt.stopBuffer;
    const tp = direction === 'BUY' ? zone.resistance : zone.support;
    const levels = levelsFor(entry, stopLoss, tp);
    if (trigger.phase === 'bos') checklist.bos = true;

    if (levels.ratio === null || levels.ratio < opt.minRatio) {
      return { ...base, ...context, direction, state: PR_STATES.RATIO, checklist, levels, reason:
        `Objectif ${tp.toFixed(2)} pour un stop de ${levels.risk.toFixed(2)} : ratio ${levels.ratio === null ? '—' : levels.ratio.toFixed(2)} sous ${opt.minRatio}.` };
    }
    if (trigger.phase === 'bos' && checklist.bos && checklist.sensH1 && checklist.zone && checklist.rejet) {
      return {
        ...base,
        ...context,
        direction,
        state: direction === 'BUY' ? PR_STATES.SIGNAL_BUY : PR_STATES.SIGNAL_SELL,
        checklist,
        levels,
        triggerCandleEpoch: trigger.bos.epochSeconds,
        rejectionEpoch: trigger.candle.epochSeconds,
        validUntilEpoch: trigger.bos.epochSeconds + opt.validCandles * 60,
        reason: `Rejet en zone ${direction === 'BUY' ? 'd’achat' : 'de vente'} puis clôture au-delà du micro-${direction === 'BUY' ? 'sommet' : 'creux'} M1.`,
      };
    }
    return {
      ...base,
      ...context,
      direction,
      state: PR_STATES.REJET,
      checklist,
      levels,
      reason: `Rejet détecté, micro-${direction === 'BUY' ? 'sommet' : 'creux'} M1 à franchir (${trigger.micro.price.toFixed(2)}).`,
    };
  }

  if (inOtherZone) {
    return { ...base, ...context, direction, state: PR_STATES.CHASSE, checklist, reason:
      `Prix dans la zone opposée : ${direction === 'BUY' ? 'achat' : 'vente'} trop tardif, la zone du sens est loin.` };
  }
  if (inOwnZone) {
    checklist.zone = true;
    return { ...base, ...context, direction, state: PR_STATES.REJET, checklist, reason: 'Prix dans la zone, aucun rejet M1 conforme pour le moment.' };
  }
  if (between) {
    return { ...base, ...context, direction, state: PR_STATES.MILIEU, checklist, reason:
      `Prix entre les zones ${zone.buy[1].toFixed(2)} et ${zone.sell[0].toFixed(2)} : milieu du range.` };
  }
  /* Clôture au-delà de la zone sans rejet : cassure. On ne court pas après le
     prix, on attend son retour dans la zone. */
  if (m1Last > zone.resistance) {
    return { ...base, ...context, direction, state: PR_STATES.CASSURE_RES, checklist, reason:
      `Clôture ${m1Last.toFixed(2)} au-dessus de la résistance ${zone.resistance.toFixed(2)} sans rejet : cassure, attente du pullback dans la zone.` };
  }
  if (m1Last < zone.support) {
    return { ...base, ...context, direction, state: PR_STATES.CASSURE_SUP, checklist, reason:
      `Clôture ${m1Last.toFixed(2)} sous le support ${zone.support.toFixed(2)} sans rejet : cassure, attente du pullback dans la zone.` };
  }
  if (progress > opt.chaseRatio) {
    return { ...base, ...context, direction, state: PR_STATES.CHASSE, checklist, reason:
      `${Math.round(progress * 100)} % du range déjà parcouru sans repli.` };
  }
  const distance = direction === 'BUY' ? ref - zoneHigh : zoneLow - ref;
  if (distance > 0 && distance <= opt.approachUsd) {
    return { ...base, ...context, direction, state: PR_STATES.PULLBACK, checklist, reason:
      `Prix à ${distance.toFixed(2)} $ de la zone, repli en cours.` };
  }
  return { ...base, ...context, direction, state: PR_STATES.ATTENTE, checklist, reason:
    `Prix à ${Math.abs(distance).toFixed(2)} $ de la zone, rien à faire.` };
}

/** Clé d'alerte : une seule alerte par signal confirmé. */
export const prAlertKey = (result) =>
  result && result.triggerCandleEpoch ? `${result.direction}|${result.triggerCandleEpoch}` : null;
