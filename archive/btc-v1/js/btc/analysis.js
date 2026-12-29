/**
 * BTCUSD Hybrid Adaptive — moteur indépendant.
 *
 * H1 : direction générale · M15 : structure · M5 : déclenchement.
 * N'importe que les primitives d'indicateurs pures de engine.js (lecture seule).
 * Aucune dépendance à analysis.js, smc.js ou au moteur Gold.
 */

import { adx, atr, ema, macd, rsi } from '../../../../GoldSniperPro_Web/js/engine.js';
import { isProfileValidated, validateProfile } from './profile.js';

export const BTC_MODE = {
  key: 'BTC_HYBRID',
  label: 'BTC HYBRID ADAPTIVE',
  entrySeconds: 300,
  confirmSeconds: 900,
  contextSeconds: 3600,
};

export const BTC_STATE = {
  CONFIRME: 'CONFIRMÉ',
  POTENTIEL: 'POTENTIEL',
  ATTENDRE: 'ATTENDRE',
  PROFIL_NON_VALIDE: 'PROFIL NON VALIDÉ',
  DONNEES: 'DONNÉES INSUFFISANTES',
};

export const DIRECTION = { BUY: 'BUY', SELL: 'SELL', NEUTRE: 'NEUTRE' };

export const REGIME = { BASSE: 'BASSE', NORMALE: 'NORMALE', HAUTE: 'HAUTE', EXCESSIVE: 'EXCESSIVE' };

export const DEFAULT_BTC_SETTINGS = {
  emaFast: 9,
  emaMid: 21,
  emaSlow: 50,
  emaTrend: 200,
  rsiPeriod: 14,
  macdFast: 12,
  macdSlow: 26,
  macdSignal: 9,
  adxPeriod: 14,
  atrPeriod: 14,
  adxMinH1: 20,
  adxMinM5: 22,
  rsiBuyMin: 50,
  rsiBuyMax: 72,
  rsiSellMin: 28,
  rsiSellMax: 50,
  minScore: 75,
  swingSpan: 3,
  lookback: 120,
  atrRegimeLookback: 100,
  atrRegimeLow: 0.2,
  atrRegimeHigh: 0.85,
  falseBreakoutAtr: 0.25,
  liquidityToleranceAtr: 0.15,
  maxSpreadAtrRatio: 0.15,
  maxQuoteAgeSeconds: 60,
  minCandles: 60,
  stopsAtr: 1.5,
  tp1R: 1.0,
  tp2R: 1.5,
  tp3R: 2.0,
  entryZoneAtr: 0.15,
};

const last = (series) => (Array.isArray(series) && series.length ? series.at(-1) : null);
const prev = (series) => (Array.isArray(series) && series.length > 1 ? series.at(-2) : null);
const finite = (value) => typeof value === 'number' && Number.isFinite(value);

/** Bougies clôturées uniquement, triées. */
export function closedCandles(candles, timeframeSeconds, nowEpochSeconds) {
  if (!Array.isArray(candles)) return [];
  return candles
    .filter((candle) => finite(candle?.epochSeconds) && candle.epochSeconds + timeframeSeconds <= nowEpochSeconds)
    .sort((a, b) => a.epochSeconds - b.epochSeconds);
}

/** Pivots confirmés (span bougies de chaque côté). */
export function pivots(candles, span = 3) {
  const highs = [];
  const lows = [];
  for (let i = span; i < candles.length - span; i += 1) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - span; j <= i + span; j += 1) {
      if (j === i) continue;
      if (candles[j].high > candles[i].high) isHigh = false;
      if (candles[j].low < candles[i].low) isLow = false;
    }
    if (isHigh) highs.push({ index: i, price: candles[i].high });
    if (isLow) lows.push({ index: i, price: candles[i].low });
  }
  return { highs, lows };
}

/**
 * Structure : BOS (cassure dans le sens de la structure) et CHOCH (changement de caractère).
 * En tendance monotone, aucun pivot n'existe : on retombe alors sur une
 * comparaison par tiers glissants pour ne pas perdre l'information de structure.
 */
export function marketStructure(candles, span = 3) {
  const empty = { bias: DIRECTION.NEUTRE, bos: null, choch: null, lastHigh: null, lastLow: null, swings: 0 };
  if (!Array.isArray(candles) || candles.length < span * 2 + 5) return empty;

  const { highs, lows } = pivots(candles, span);
  const close = candles.at(-1).close;
  let bias = DIRECTION.NEUTRE;
  let lastHigh = highs.length ? highs.at(-1).price : null;
  let lastLow = lows.length ? lows.at(-1).price : null;

  if (highs.length >= 2 && lows.length >= 2) {
    const higherHighs = highs.at(-1).price > highs.at(-2).price;
    const higherLows = lows.at(-1).price > lows.at(-2).price;
    const lowerHighs = highs.at(-1).price < highs.at(-2).price;
    const lowerLows = lows.at(-1).price < lows.at(-2).price;
    if (higherHighs && higherLows) bias = DIRECTION.BUY;
    else if (lowerHighs && lowerLows) bias = DIRECTION.SELL;
  } else {
    const third = Math.floor(candles.length / 3);
    if (third >= 5) {
      const recent = candles.slice(-third);
      const earlier = candles.slice(-third * 2, -third);
      const recentHigh = Math.max(...recent.map((candle) => candle.high));
      const recentLow = Math.min(...recent.map((candle) => candle.low));
      const earlierHigh = Math.max(...earlier.map((candle) => candle.high));
      const earlierLow = Math.min(...earlier.map((candle) => candle.low));
      if (recentHigh > earlierHigh && recentLow > earlierLow) bias = DIRECTION.BUY;
      else if (recentHigh < earlierHigh && recentLow < earlierLow) bias = DIRECTION.SELL;
      lastHigh = lastHigh ?? earlierHigh;
      lastLow = lastLow ?? earlierLow;
    }
  }

  let bos = null;
  if (lastHigh !== null && close > lastHigh) bos = DIRECTION.BUY;
  else if (lastLow !== null && close < lastLow) bos = DIRECTION.SELL;

  let choch = null;
  if (bias === DIRECTION.BUY && lastLow !== null && close < lastLow) choch = DIRECTION.SELL;
  else if (bias === DIRECTION.SELL && lastHigh !== null && close > lastHigh) choch = DIRECTION.BUY;

  return { bias, bos, choch, lastHigh, lastLow, swings: highs.length + lows.length };
}

/** Pools de liquidité : extrêmes égaux et niveaux les plus proches. */
export function liquidityMap(candles, atrValue, toleranceAtr = 0.15) {
  const empty = { poolHigh: null, poolLow: null, equalHighs: false, equalLows: false };
  if (!Array.isArray(candles) || candles.length < 20 || !finite(atrValue) || atrValue <= 0) return empty;

  const { highs, lows } = pivots(candles, 2);
  const close = candles.at(-1).close;
  const tolerance = atrValue * toleranceAtr;

  const above = highs.filter((pivot) => pivot.price > close).map((pivot) => pivot.price);
  const below = lows.filter((pivot) => pivot.price < close).map((pivot) => pivot.price);

  const equalHighs = above.some((price) => above.some((other) => other !== price && Math.abs(other - price) <= tolerance));
  const equalLows = below.some((price) => below.some((other) => other !== price && Math.abs(other - price) <= tolerance));

  return {
    poolHigh: above.length ? Math.min(...above) : null,
    poolLow: below.length ? Math.max(...below) : null,
    equalHighs,
    equalLows,
  };
}

/** Faux breakout sur la dernière bougie clôturée. */
export function detectFalseBreakout(candles, atrValue, ratio = 0.25) {
  const none = { type: null, level: null };
  if (!Array.isArray(candles) || candles.length < 20 || !finite(atrValue) || atrValue <= 0) return none;

  const window = candles.slice(-21, -1);
  const lastCandle = candles.at(-1);
  const windowHigh = Math.max(...window.map((candle) => candle.high));
  const windowLow = Math.min(...window.map((candle) => candle.low));
  const margin = atrValue * ratio;

  if (lastCandle.high > windowHigh + margin && lastCandle.close < windowHigh) {
    return { type: 'BEARISH_TRAP', level: windowHigh };
  }
  if (lastCandle.low < windowLow - margin && lastCandle.close > windowLow) {
    return { type: 'BULLISH_TRAP', level: windowLow };
  }
  return none;
}

/** Régime de volatilité par rang percentile de l'ATR courant. */
export function volatilityRegime(atrSeries, settings = DEFAULT_BTC_SETTINGS) {
  const values = (atrSeries || []).filter(finite).slice(-settings.atrRegimeLookback);
  if (values.length < 20) return { atr: last(values), regime: null, percentile: null };

  const current = values.at(-1);
  const below = values.filter((value) => value <= current).length;
  const percentile = (below - 1) / (values.length - 1);

  let regime = REGIME.NORMALE;
  if (percentile <= settings.atrRegimeLow) regime = REGIME.BASSE;
  else if (percentile >= 0.95) regime = REGIME.EXCESSIVE;
  else if (percentile >= settings.atrRegimeHigh) regime = REGIME.HAUTE;

  return { atr: current, regime, percentile };
}

/** Direction H1 : tendance de fond. ADX obligatoire. */
export function trendH1(h1, settings = DEFAULT_BTC_SETTINGS) {
  const result = {
    direction: DIRECTION.NEUTRE,
    close: null,
    ema50: null,
    ema200: null,
    adx: null,
    diPlus: null,
    diMinus: null,
    slope: null,
    reasons: [],
  };
  if (!Array.isArray(h1) || h1.length < settings.emaTrend + 10) {
    result.reasons.push(`H1 : ${h1?.length || 0} bougies, ${settings.emaTrend + 10} nécessaires.`);
    return result;
  }

  const closes = h1.map((candle) => candle.close);
  const emaSlow = ema(closes, settings.emaSlow);
  const emaTrend = ema(closes, settings.emaTrend);
  const adxSeries = adx(h1, settings.adxPeriod);

  result.close = closes.at(-1);
  result.ema50 = last(emaSlow);
  result.ema200 = last(emaTrend);
  result.adx = last(adxSeries.adx);
  result.diPlus = last(adxSeries.plusDi);
  result.diMinus = last(adxSeries.minusDi);

  const slopeRef = emaSlow.length > 5 ? emaSlow.at(-6) : null;
  result.slope = finite(result.ema50) && finite(slopeRef) ? result.ema50 - slopeRef : null;

  if (![result.ema50, result.ema200, result.adx, result.diPlus, result.diMinus].every(finite)) {
    result.reasons.push('H1 : indicateurs incomplets.');
    return result;
  }

  if (result.adx < settings.adxMinH1) {
    result.reasons.push(`H1 : ADX ${result.adx.toFixed(1)} < ${settings.adxMinH1}, pas de tendance exploitable.`);
    return result;
  }

  if (result.ema50 > result.ema200 && result.diPlus > result.diMinus) {
    result.direction = DIRECTION.BUY;
    result.reasons.push('H1 : EMA50 > EMA200 et DI+ > DI−.');
  } else if (result.ema50 < result.ema200 && result.diMinus > result.diPlus) {
    result.direction = DIRECTION.SELL;
    result.reasons.push('H1 : EMA50 < EMA200 et DI− > DI+.');
  } else {
    result.reasons.push('H1 : EMA et DI en conflit, direction indécise.');
  }
  return result;
}

/** Déclenchement M5 : alignement court terme + momentum. */
export function triggerM5(m5, settings = DEFAULT_BTC_SETTINGS) {
  const result = {
    direction: DIRECTION.NEUTRE,
    close: null,
    emaFast: null,
    emaMid: null,
    emaSlow: null,
    rsi: null,
    histogram: null,
    previousHistogram: null,
    adx: null,
    diPlus: null,
    diMinus: null,
    checks: {},
    reasons: [],
  };
  if (!Array.isArray(m5) || m5.length < Math.max(settings.emaSlow, settings.adxPeriod * 2) + 10) {
    result.reasons.push('M5 : pas assez de bougies.');
    return result;
  }

  const closes = m5.map((candle) => candle.close);
  const emaFast = ema(closes, settings.emaFast);
  const emaMid = ema(closes, settings.emaMid);
  const emaSlow = ema(closes, settings.emaSlow);
  const rsiSeries = rsi(closes, settings.rsiPeriod);
  const macdSeries = macd(closes, settings.macdFast, settings.macdSlow, settings.macdSignal);
  const adxSeries = adx(m5, settings.adxPeriod);

  result.close = closes.at(-1);
  result.emaFast = last(emaFast);
  result.emaMid = last(emaMid);
  result.emaSlow = last(emaSlow);
  result.rsi = last(rsiSeries);
  result.histogram = last(macdSeries.histogram);
  result.previousHistogram = prev(macdSeries.histogram);
  result.adx = last(adxSeries.adx);
  result.diPlus = last(adxSeries.plusDi);
  result.diMinus = last(adxSeries.minusDi);

  if (![result.emaFast, result.emaMid, result.emaSlow, result.rsi, result.adx].every(finite)) {
    result.reasons.push('M5 : indicateurs incomplets.');
    return result;
  }

  const emaBuy = result.emaFast > result.emaMid && result.emaMid >= result.emaSlow;
  const emaSell = result.emaFast < result.emaMid && result.emaMid <= result.emaSlow;
  const rsiBuy = result.rsi >= settings.rsiBuyMin && result.rsi <= settings.rsiBuyMax;
  const rsiSell = result.rsi >= settings.rsiSellMin && result.rsi <= settings.rsiSellMax;
  const macdBuy = finite(result.histogram) && result.histogram > 0 && result.histogram >= (result.previousHistogram ?? -Infinity);
  const macdSell = finite(result.histogram) && result.histogram < 0 && result.histogram <= (result.previousHistogram ?? Infinity);
  const adxBuy = result.adx >= settings.adxMinM5 && result.diPlus > result.diMinus;
  const adxSell = result.adx >= settings.adxMinM5 && result.diMinus > result.diPlus;

  result.checks = { emaBuy, emaSell, rsiBuy, rsiSell, macdBuy, macdSell, adxBuy, adxSell };

  if (emaBuy && rsiBuy && macdBuy && adxBuy) {
    result.direction = DIRECTION.BUY;
    result.reasons.push('M5 : EMA9 > EMA21, RSI dans la zone, MACD haussier, ADX suffisant.');
  } else if (emaSell && rsiSell && macdSell && adxSell) {
    result.direction = DIRECTION.SELL;
    result.reasons.push('M5 : EMA9 < EMA21, RSI dans la zone, MACD baissier, ADX suffisant.');
  } else {
    if (result.adx < settings.adxMinM5) {
      result.reasons.push(`M5 : ADX ${result.adx.toFixed(1)} < ${settings.adxMinM5}, déclenchement refusé.`);
    } else {
      result.reasons.push('M5 : conditions de déclenchement non réunies.');
    }
  }
  return result;
}

/**
 * Score BUY/SELL sur 100. Chaque composante est explicitée dans `breakdown`.
 */
export function scoreSetup({ trend, structure, trigger, volatility, traps, spreadOk }, settings = DEFAULT_BTC_SETTINGS) {
  const direction =
    trend.direction !== DIRECTION.NEUTRE && trigger.direction === trend.direction
      ? trend.direction
      : trend.direction !== DIRECTION.NEUTRE && trigger.direction === DIRECTION.NEUTRE
        ? trend.direction
        : DIRECTION.NEUTRE;

  const breakdown = [];
  let score = 0;
  const add = (label, points, max) => {
    if (points > 0) score += points;
    breakdown.push({ label, points, max });
  };

  if (direction === DIRECTION.NEUTRE) {
    return { direction, score: 0, breakdown: [{ label: 'Direction indécise', points: 0, max: 100 }] };
  }

  const buy = direction === DIRECTION.BUY;

  const trendAligned = buy ? trend.ema50 > trend.ema200 : trend.ema50 < trend.ema200;
  const slopeAligned = finite(trend.slope) && (buy ? trend.slope > 0 : trend.slope < 0);
  add('Tendance H1 (EMA50/200)', trendAligned ? 14 : 0, 14);
  add('Pente EMA50 H1', slopeAligned ? 6 : 0, 6);
  add('ADX H1', finite(trend.adx) && trend.adx >= settings.adxMinH1 ? 15 : 0, 15);

  const biasAligned = structure.bias === direction;
  add('Structure M15', biasAligned ? 15 : 0, 15);
  const bosAligned = structure.bos === direction || structure.choch === direction;
  add('BOS / CHOCH M15', bosAligned ? 10 : 0, 10);

  add('EMA M5 alignées', (buy ? trigger.checks.emaBuy : trigger.checks.emaSell) ? 10 : 0, 10);
  add('RSI M5 dans la zone', (buy ? trigger.checks.rsiBuy : trigger.checks.rsiSell) ? 10 : 0, 10);
  add('MACD M5', (buy ? trigger.checks.macdBuy : trigger.checks.macdSell) ? 5 : 0, 5);
  add('ADX M5', (buy ? trigger.checks.adxBuy : trigger.checks.adxSell) ? 5 : 0, 5);

  const regimeOk = volatility.regime === REGIME.NORMALE || volatility.regime === REGIME.HAUTE;
  add('Régime de volatilité', regimeOk ? 5 : 0, 5);

  const trapAgainst = (buy && traps.type === 'BEARISH_TRAP') || (!buy && traps.type === 'BULLISH_TRAP');
  add('Pas de piège contre le sens', trapAgainst ? 0 : 5, 5);

  return { direction, score: Math.round(score), breakdown };
}

/**
 * Analyse complète.
 * @returns snapshot prêt pour l'interface et les alertes.
 */
export function analyzeBtc({
  h1 = [],
  m15 = [],
  m5 = [],
  bid = null,
  ask = null,
  nowEpochSeconds,
  quoteAgeSeconds = null,
  settings = DEFAULT_BTC_SETTINGS,
  profile = null,
  feed = null,
} = {}) {
  const now = finite(nowEpochSeconds) ? nowEpochSeconds : Math.floor(Date.now() / 1000);
  const h1c = closedCandles(h1, BTC_MODE.contextSeconds, now);
  const m15c = closedCandles(m15, BTC_MODE.confirmSeconds, now);
  const m5c = closedCandles(m5, BTC_MODE.entrySeconds, now);

  const reasons = [];
  const executionNotes = [];
  const profileVerdict = validateProfile(profile);
  const profileOk = isProfileValidated(profile);

  const snapshot = {
    instrument: 'BTCUSD',
    mode: BTC_MODE.key,
    state: BTC_STATE.ATTENDRE,
    direction: DIRECTION.NEUTRE,
    score: 0,
    scoreBreakdown: [],
    exploitable: false,
    levels: null,
    atr: null,
    regime: null,
    regimePercentile: null,
    spread: null,
    price: null,
    structure: null,
    trend: null,
    trigger: null,
    traps: null,
    liquidity: null,
    gates: {},
    reasons,
    executionNotes,
    profile: { validated: profileOk, missing: profileVerdict.missing, message: profileVerdict.message },
    feed,
    timestamp: now,
  };

  if (m5c.length < settings.minCandles || m15c.length < settings.minCandles || h1c.length < settings.emaTrend + 10) {
    snapshot.state = BTC_STATE.DONNEES;
    reasons.push(
      `Données insuffisantes : H1 ${h1c.length}, M15 ${m15c.length}, M5 ${m5c.length} bougies clôturées.`,
    );
    return snapshot;
  }

  const atrSeries = atr(m5c, settings.atrPeriod);
  const volatility = volatilityRegime(atrSeries, settings);
  const atrValue = volatility.atr;
  snapshot.atr = atrValue;
  snapshot.regime = volatility.regime;
  snapshot.regimePercentile = volatility.percentile;

  if (!finite(atrValue) || atrValue <= 0) {
    snapshot.state = BTC_STATE.DONNEES;
    reasons.push('ATR indisponible : analyse impossible.');
    return snapshot;
  }

  const trend = trendH1(h1c, settings);
  const structure = marketStructure(m15c, settings.swingSpan);
  const trigger = triggerM5(m5c, settings);
  const traps = detectFalseBreakout(m5c, atrValue, settings.falseBreakoutAtr);
  const liquidity = liquidityMap(m5c, atrValue, settings.liquidityToleranceAtr);

  snapshot.trend = trend;
  snapshot.structure = structure;
  snapshot.trigger = trigger;
  snapshot.traps = traps;
  snapshot.liquidity = liquidity;

  const spread = finite(bid) && finite(ask) ? Math.abs(ask - bid) : null;
  snapshot.spread = spread;
  const spreadOk = spread === null ? true : spread <= settings.maxSpreadAtrRatio * atrValue;
  const quoteFresh = quoteAgeSeconds === null ? true : quoteAgeSeconds <= settings.maxQuoteAgeSeconds;

  const close = m5c.at(-1).close;
  snapshot.price = close;

  const scored = scoreSetup({ trend, structure, trigger, volatility, traps, spreadOk }, settings);
  snapshot.direction = scored.direction;
  snapshot.score = scored.score;
  snapshot.scoreBreakdown = scored.breakdown;

  reasons.push(...trend.reasons, ...trigger.reasons);

  const gates = {
    profil: profileOk,
    tendanceH1: trend.direction === scored.direction && scored.direction !== DIRECTION.NEUTRE,
    structureM15: structure.bias === scored.direction || structure.bos === scored.direction || structure.choch === scored.direction,
    declencheurM5: trigger.direction === scored.direction && scored.direction !== DIRECTION.NEUTRE,
    adxH1: finite(trend.adx) && trend.adx >= settings.adxMinH1,
    adxM5: finite(trigger.adx) && trigger.adx >= settings.adxMinM5,
    score: scored.score >= settings.minScore,
    spread: spreadOk,
    cotation: quoteFresh,
    volatilite: volatility.regime !== null && volatility.regime !== REGIME.EXCESSIVE,
  };
  snapshot.gates = gates;

  if (!spreadOk) reasons.push(`Spread ${spread.toFixed(2)} trop large pour l'ATR ${atrValue.toFixed(2)}.`);
  if (!quoteFresh) reasons.push(`Cotation vieille de ${Math.round(quoteAgeSeconds)} s.`);
  if (volatility.regime === REGIME.EXCESSIVE) reasons.push('Volatilité excessive : signal suspendu.');

  if (scored.direction !== DIRECTION.NEUTRE) {
    const sign = scored.direction === DIRECTION.BUY ? 1 : -1;
    const stop = close - sign * settings.stopsAtr * atrValue;
    const risk = Math.abs(close - stop);
    snapshot.levels = {
      entryLow: close - sign * settings.entryZoneAtr * atrValue,
      entryHigh: close + sign * settings.entryZoneAtr * atrValue,
      stopLoss: stop,
      tp1: close + sign * settings.tp1R * risk,
      tp2: close + sign * settings.tp2R * risk,
      tp3: close + sign * settings.tp3R * risk,
      riskPerUnit: risk,
      rewardRisk1: settings.tp1R,
      rewardRisk2: settings.tp2R,
      rewardRisk3: settings.tp3R,
    };
  }

  const allGates = Object.values(gates).every(Boolean);

  if (!profileOk) {
    snapshot.state = BTC_STATE.PROFIL_NON_VALIDE;
    snapshot.exploitable = false;
    snapshot.levels = null;
    executionNotes.push(`${profileVerdict.message} Aucun signal exploitable tant que le profil n'est pas renseigné.`);
    return snapshot;
  }

  if (allGates) {
    snapshot.state = BTC_STATE.CONFIRME;
    snapshot.exploitable = true;
  } else if (scored.direction !== DIRECTION.NEUTRE && scored.score >= settings.minScore) {
    snapshot.state = BTC_STATE.POTENTIEL;
    snapshot.exploitable = false;
    const failed = Object.entries(gates)
      .filter(([, ok]) => !ok)
      .map(([name]) => name);
    executionNotes.push(`Confirmations manquantes : ${failed.join(', ')}.`);
  } else {
    snapshot.state = BTC_STATE.ATTENDRE;
    snapshot.exploitable = false;
  }

  return snapshot;
}
