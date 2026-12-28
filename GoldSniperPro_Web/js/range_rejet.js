/**
 * Régime RANGE du scalp M5/M15 : rejet support/résistance M15.
 *
 * Mesuré avant écriture, sur 2636 bougies M5 et 1246 M15 (ADX M15 < 20) :
 *   TP milieu   : 17 trades · 53 % · +12,5 R · +0,74 R/trade
 *                 sans chevauchement : 16 trades · 50 % · +9,4 R
 *   TP bord     : 15 trades · 33 % · +17,6 R · +1,17 R/trade
 *                 sans chevauchement : 14 trades · 36 % · +18,6 R
 * Échantillon court : à surveiller, pas une preuve.
 *
 * Module séparé : ne touche ni au moteur, ni au score, ni aux seuils.
 */

export const RANGE_DEFAULTS = {
  adxMax: 20,
  minRange: 4,
  zone: 0.5,
  wickRatio: 0.4,
  stopBuffer: 0.5,
  fractal: 2,
};

export const RANGE_STATES = {
  TENDANCE: 'RÉGIME TENDANCE',
  VEILLE: '👀 RANGE : SURVEILLANCE',
  SIGNAL_BUY: '✅ REJET SUPPORT (BUY)',
  SIGNAL_SELL: '✅ REJET RÉSISTANCE (SELL)',
  RANGE_ETROIT: '❌ RANGE TROP ÉTROIT',
  DONNEES: '⏳ DONNÉES INSUFFISANTES',
};

const isFractalHigh = (c, i, k) => {
  for (let d = 1; d <= k; d++) {
    if (i - d < 0 || i + d >= c.length) return false;
    if (c[i - d].high >= c[i].high || c[i + d].high >= c[i].high) return false;
  }
  return true;
};

const isFractalLow = (c, i, k) => {
  for (let d = 1; d <= k; d++) {
    if (i - d < 0 || i + d >= c.length) return false;
    if (c[i - d].low <= c[i].low || c[i + d].low <= c[i].low) return false;
  }
  return true;
};

export function m15Range(m15, k = RANGE_DEFAULTS.fractal) {
  const highs = [];
  const lows = [];
  for (let i = k; i <= m15.length - 1 - k; i++) {
    if (isFractalHigh(m15, i, k)) highs.push(m15[i].high);
    if (isFractalLow(m15, i, k)) lows.push(m15[i].low);
  }
  if (!highs.length || !lows.length) return null;
  const resistance = highs.at(-1);
  const support = lows.at(-1);
  if (!(resistance > support)) return null;
  return { support, resistance, mid: (support + resistance) / 2 };
}

/**
 * @param {{m5: Array, m15: Array, adxM15: number|null, price: number|null}} input
 */
export function evaluateRangeRejet({ m5 = [], m15 = [], adxM15 = null, price = null, settings = {} }) {
  const opt = { ...RANGE_DEFAULTS, ...settings };
  if (m15.length < 40 || m5.length < 40) {
    return { state: RANGE_STATES.DONNEES, regime: null, reason: `Bougies insuffisantes (M15 ${m15.length}, M5 ${m5.length}).` };
  }
  if (!Number.isFinite(adxM15)) {
    return { state: RANGE_STATES.DONNEES, regime: null, reason: 'ADX M15 indisponible.' };
  }
  if (adxM15 >= opt.adxMax) {
    return { state: RANGE_STATES.TENDANCE, regime: 'TENDANCE', adxM15, reason: `ADX M15 ${adxM15.toFixed(1)} ≥ ${opt.adxMax} : le moteur de tendance décide.` };
  }

  const box = m15Range(m15, opt.fractal);
  if (!box) return { state: RANGE_STATES.DONNEES, regime: 'RANGE', adxM15, reason: 'Swings M15 introuvables.' };
  const span = box.resistance - box.support;
  if (span < opt.minRange) {
    return { state: RANGE_STATES.RANGE_ETROIT, regime: 'RANGE', adxM15, box, span, reason: `Range de ${span.toFixed(2)} $ sous ${opt.minRange} $ : pas de place pour un objectif.` };
  }

  const c = m5.at(-1);
  const bodyLow = Math.min(c.open, c.close);
  const bodyHigh = Math.max(c.open, c.close);
  const totalRange = c.high - c.low;
  const lowWick = totalRange > 0 ? (bodyLow - c.low) / totalRange : 0;
  const highWick = totalRange > 0 ? (c.high - bodyHigh) / totalRange : 0;

  const touchSupport = c.low <= box.support + opt.zone && c.close > box.support + opt.zone && lowWick >= opt.wickRatio;
  const touchResistance = c.high >= box.resistance - opt.zone && c.close < box.resistance - opt.zone && highWick >= opt.wickRatio;

  const build = (side) => {
    const buy = side === 'BUY';
    const entry = c.close;
    const stopLoss = buy ? box.support - opt.stopBuffer : box.resistance + opt.stopBuffer;
    const risk = Math.abs(entry - stopLoss);
    const tpMid = box.mid;
    const tpEdge = buy ? box.resistance : box.support;
    const ratio = (tp) => (risk > 0 ? Math.abs(tp - entry) / risk : null);
    return {
      direction: side,
      entry,
      stopLoss,
      risk,
      tp1: tpMid,
      tp2: tpEdge,
      ratioMid: ratio(tpMid),
      ratioEdge: ratio(tpEdge),
      triggerCandleEpoch: c.epochSeconds,
    };
  };

  const base = { regime: 'RANGE', adxM15, box, span, price: Number.isFinite(price) ? price : c.close };

  if (touchSupport && !touchResistance) {
    return { ...base, state: RANGE_STATES.SIGNAL_BUY, levels: build('BUY'), reason: `Rejet du support ${box.support.toFixed(2)} avec ${Math.round(lowWick * 100)} % de mèche basse.` };
  }
  if (touchResistance && !touchSupport) {
    return { ...base, state: RANGE_STATES.SIGNAL_SELL, levels: build('SELL'), reason: `Rejet de la résistance ${box.resistance.toFixed(2)} avec ${Math.round(highWick * 100)} % de mèche haute.` };
  }
  return {
    ...base,
    state: RANGE_STATES.VEILLE,
    reason: `Support ${box.support.toFixed(2)} · résistance ${box.resistance.toFixed(2)} · milieu ${box.mid.toFixed(2)}.`,
  };
}

export const rangeSignalKey = (result) =>
  result && result.levels && result.levels.triggerCandleEpoch ? `${result.levels.direction}|${result.levels.triggerCandleEpoch}` : null;
