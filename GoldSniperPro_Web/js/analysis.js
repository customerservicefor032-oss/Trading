/* Analyse directionnelle — portage de engine/analysis/*.kt (DirectionalAnalyzer,
   MarketStructure, PriceAction, CandleAggregator, AnalysisInputs).
   Le score mesure la qualité d'une configuration, jamais une probabilité de gain. */

import { adx, atr, ema, macd, planPosition, rsi } from './engine.js';
import { smcReading } from './smc.js';
import { SESSIONS, nyLabel, sessionOf } from './session.js';

export const MODES = {
  M5_SCALPING: {
    key: 'M5_SCALPING',
    label: 'SCALPING M5',
    entryLabel: 'M5',
    confirmLabel: 'M15',
    contextLabel: 'H1',
    entrySeconds: 300,
    confirmSeconds: 900,
    contextSeconds: 3600,
    stopsAtr: 1.2,
  },
  M15_SCALPING: {
    key: 'M15_SCALPING',
    label: 'SCALPING M15',
    entryLabel: 'M15',
    confirmLabel: 'H1',
    contextLabel: 'H4',
    entrySeconds: 900,
    confirmSeconds: 3600,
    contextSeconds: 14400,
    stopsAtr: 1.5,
  },
};

export const DEFAULT_ANALYSIS_SETTINGS = {
  emaFast: 9,
  emaMid: 21,
  emaSlow: 50,
  emaTrend: 200,
  rsiPeriod: 14,
  adxPeriod: 14,
  atrPeriod: 14,
  rsiBuyMin: 52,
  rsiBuyMax: 70,
  rsiSellMin: 30,
  rsiSellMax: 48,
  adxMin: 20,
  adxStrong: 35,
  directionMargin: 15,
  confirmScore: 70,
  maxSpreadUsd: 1.5,
  maxSpreadAtrRatio: 0.3,
  maxCandleAgeSeconds: 900,
  maxQuoteAgeSeconds: 90,
  swingSpan: 2,
  lookback: 120,
  minCandles: 60,
  tp1R: 1.0,
  tp2R: 1.5,
  tp3R: 2.0,
  entryZoneAtr: 0.15,
  minStopUsd: 5,
  slippageUsd: 0.2,
  smcGuard: true,
  sessionMode: 'NY_ONLY',
  points: { ema: 20, structure: 20, rsi: 10, macd: 10, adx: 15, confirmation: 15, context: 10 },
};

export const NEUTRE = 'NEUTRE';
export const BUY = 'BUY';
export const SELL = 'SELL';

export const STATE = { POTENTIEL: 'POTENTIEL', CONFIRME: 'CONFIRMÉ', ATTENDRE: 'ATTENDRE' };

const TREND = { HAUSSIERE: 'HH / HL', BAISSIERE: 'LH / LL', INDECISE: 'Indécise' };

const num = (value) => (value == null ? '—' : value.toFixed(2).replace('.', ','));

/* ------------------------------------------------------------------ agrégation */

export function periodStart(epochSeconds, periodSeconds) {
  return epochSeconds - (((epochSeconds % periodSeconds) + periodSeconds) % periodSeconds);
}

export function aggregate(source, sourceSeconds, targetSeconds) {
  if (!source.length || targetSeconds <= sourceSeconds) return [];
  if (targetSeconds % sourceSeconds !== 0) throw new Error('timeframe non multiple');
  const perPeriod = targetSeconds / sourceSeconds;
  const buckets = new Map();
  for (const candle of source) {
    const start = periodStart(candle.epochSeconds, targetSeconds);
    if (!buckets.has(start)) buckets.set(start, []);
    buckets.get(start).push(candle);
  }
  const out = [];
  for (const [start, group] of buckets) {
    if (group.length !== perPeriod) continue;
    out.push({
      epochSeconds: start,
      open: group[0].open,
      high: Math.max(...group.map((c) => c.high)),
      low: Math.min(...group.map((c) => c.low)),
      close: group[group.length - 1].close,
    });
  }
  return out.sort((a, b) => a.epochSeconds - b.epochSeconds);
}

export function closedOnly(candles, seconds, nowEpochSeconds) {
  return candles.filter((c) => c.epochSeconds + seconds <= nowEpochSeconds);
}

export function prepareInputs(modeKey, m5, m15, nowEpochSeconds) {
  const mode = MODES[modeKey];
  const h1 = aggregate(m15, 900, 3600);
  if (modeKey === 'M5_SCALPING') {
    return {
      mode,
      entry: closedOnly(m5, 300, nowEpochSeconds),
      confirm: closedOnly(m15, 900, nowEpochSeconds),
      context: closedOnly(h1, 3600, nowEpochSeconds),
    };
  }
  const h4 = aggregate(h1, 3600, 14400);
  return {
    mode,
    entry: closedOnly(m15, 900, nowEpochSeconds),
    confirm: closedOnly(h1, 3600, nowEpochSeconds),
    context: closedOnly(h4, 14400, nowEpochSeconds),
  };
}

/* ------------------------------------------------------------------- structure */

export function marketStructure(candles, span = 2, lookback = 120) {
  const empty = {
    trend: TREND.INDECISE,
    lastSwingHigh: null,
    lastSwingLow: null,
    bosUp: false,
    bosDown: false,
    chochUp: false,
    chochDown: false,
    support: null,
    resistance: null,
    pullback: false,
  };
  if (candles.length < span * 2 + 3) return empty;

  const window = candles.slice(-Math.min(lookback, candles.length));
  const swingHighs = [];
  const swingLows = [];
  for (let i = span; i < window.length - span; i++) {
    const high = window[i].high;
    const low = window[i].low;
    let isHigh = true;
    let isLow = true;
    for (let k = 1; k <= span; k++) {
      if (!(window[i - k].high < high && window[i + k].high < high)) isHigh = false;
      if (!(window[i - k].low > low && window[i + k].low > low)) isLow = false;
    }
    if (isHigh) swingHighs.push(i);
    if (isLow) swingLows.push(i);
  }

  const lastHighIndex = swingHighs.length ? swingHighs[swingHighs.length - 1] : null;
  const lastLowIndex = swingLows.length ? swingLows[swingLows.length - 1] : null;
  const prevHighIndex = swingHighs.length > 1 ? swingHighs[swingHighs.length - 2] : null;
  const prevLowIndex = swingLows.length > 1 ? swingLows[swingLows.length - 2] : null;

  const lastHigh = lastHighIndex == null ? null : window[lastHighIndex].high;
  const lastLow = lastLowIndex == null ? null : window[lastLowIndex].low;
  const prevHigh = prevHighIndex == null ? null : window[prevHighIndex].high;
  const prevLow = prevLowIndex == null ? null : window[prevLowIndex].low;

  let trend = TREND.INDECISE;
  if (lastHigh != null && lastLow != null && prevHigh != null && prevLow != null) {
    if (lastHigh > prevHigh && lastLow > prevLow) trend = TREND.HAUSSIERE;
    else if (lastHigh < prevHigh && lastLow < prevLow) trend = TREND.BAISSIERE;
  }

  const lastIndex = window.length - 1;
  const lastClose = window[lastIndex].close;
  const bosUp = lastHigh != null && lastHighIndex != null && lastHighIndex < lastIndex && lastClose > lastHigh;
  const bosDown = lastLow != null && lastLowIndex != null && lastLowIndex < lastIndex && lastClose < lastLow;
  const chochUp = bosUp && trend === TREND.BAISSIERE;
  const chochDown = bosDown && trend === TREND.HAUSSIERE;

  const lowsBelow = swingLows.map((i) => window[i].low).filter((v) => v <= lastClose);
  const highsAbove = swingHighs.map((i) => window[i].high).filter((v) => v >= lastClose);
  const support = lowsBelow.length ? Math.max(...lowsBelow) : null;
  const resistance = highsAbove.length ? Math.min(...highsAbove) : null;

  return {
    trend,
    lastSwingHigh: lastHigh,
    lastSwingLow: lastLow,
    bosUp,
    bosDown,
    chochUp,
    chochDown,
    support,
    resistance,
    pullback: false,
  };
}

/* ---------------------------------------------------------------- price action */

const WICK_RANGE_RATIO = 0.5;
const WICK_BODY_RATIO = 2.0;
const PIN_BODY_RATIO = 1 / 3;
const PIN_WICK_RATIO = 0.6;

export function priceAction(candles, atrValue = null) {
  if (candles.length < 6) return [];
  const events = [];
  const pin = pinBar(candles);
  if (pin) events.push(pin);
  const eng = engulfing(candles);
  if (eng) events.push(eng);
  const fb = falseBreakout(candles);
  if (fb) events.push(fb);
  const rej = rejectionWick(candles);
  if (rej) events.push(rej);
  const rt = retest(candles, atrValue);
  if (rt) events.push(rt);
  return events;
}

function pinBar(candles) {
  const c = candles[candles.length - 1];
  const range = c.high - c.low;
  if (range <= 0) return null;
  const body = Math.abs(c.close - c.open);
  const lowerWick = Math.min(c.open, c.close) - c.low;
  const upperWick = c.high - Math.max(c.open, c.close);
  if (body > range * PIN_BODY_RATIO) return null;
  if (lowerWick >= range * PIN_WICK_RATIO) {
    return { name: 'Pin bar haussier', direction: BUY, detail: `mèche basse ${num(lowerWick)} sur un range de ${num(range)}` };
  }
  if (upperWick >= range * PIN_WICK_RATIO) {
    return { name: 'Pin bar baissier', direction: SELL, detail: `mèche haute ${num(upperWick)} sur un range de ${num(range)}` };
  }
  return null;
}

function engulfing(candles) {
  const prev = candles[candles.length - 2];
  const last = candles[candles.length - 1];
  const prevBull = prev.close > prev.open;
  const lastBull = last.close > last.open;
  const prevBodyHigh = Math.max(prev.open, prev.close);
  const prevBodyLow = Math.min(prev.open, prev.close);
  if (!prevBull && lastBull && last.close >= prevBodyHigh && last.open <= prevBodyLow) {
    return { name: 'Engulfing haussier', direction: BUY, detail: 'corps avalé à la hausse' };
  }
  if (prevBull && !lastBull && last.close <= prevBodyLow && last.open >= prevBodyHigh) {
    return { name: 'Engulfing baissier', direction: SELL, detail: 'corps avalé à la baisse' };
  }
  return null;
}

function falseBreakout(candles) {
  const last = candles[candles.length - 1];
  const before = candles.slice(Math.max(0, candles.length - 4), candles.length - 1);
  if (!before.length) return null;
  const priorHigh = Math.max(...before.map((c) => c.high));
  const priorLow = Math.min(...before.map((c) => c.low));
  if (last.high > priorHigh && last.close < priorHigh) {
    return { name: 'Fausse cassure haussière', direction: SELL, detail: `dépassement de ${num(priorHigh)} puis clôture en dessous` };
  }
  if (last.low < priorLow && last.close > priorLow) {
    return { name: 'Fausse cassure baissière', direction: BUY, detail: `percée de ${num(priorLow)} puis clôture au-dessus` };
  }
  return null;
}

function rejectionWick(candles) {
  const c = candles[candles.length - 1];
  const range = c.high - c.low;
  if (range <= 0) return null;
  const body = Math.abs(c.close - c.open);
  const lowerWick = Math.min(c.open, c.close) - c.low;
  const upperWick = c.high - Math.max(c.open, c.close);
  const oppositeMax = range * 0.25;
  if (lowerWick >= range * WICK_RANGE_RATIO && lowerWick >= body * WICK_BODY_RATIO && upperWick <= oppositeMax) {
    return { name: 'Rejet par le bas', direction: BUY, detail: 'mèche basse dominante' };
  }
  if (upperWick >= range * WICK_RANGE_RATIO && upperWick >= body * WICK_BODY_RATIO && lowerWick <= oppositeMax) {
    return { name: 'Rejet par le haut', direction: SELL, detail: 'mèche haute dominante' };
  }
  return null;
}

function retest(candles, atrValue) {
  if (atrValue == null || atrValue <= 0) return null;
  const window = candles.slice(-8);
  if (window.length < 8) return null;
  const last = window[window.length - 1];
  const priorHigh = Math.max(...window.slice(0, 6).map((c) => c.high));
  const priorLow = Math.min(...window.slice(0, 6).map((c) => c.low));
  const brokeUp = window.slice(5, 7).some((c) => c.close > priorHigh);
  const brokeDown = window.slice(5, 7).some((c) => c.close < priorLow);
  const tolerance = atrValue * 0.15;
  if (brokeUp && Math.abs(last.close - priorHigh) <= tolerance) {
    return { name: 'Retest de résistance cassée', direction: BUY, detail: `retour à ${num(priorHigh)} à ${num(Math.abs(last.close - priorHigh))} du niveau` };
  }
  if (brokeDown && Math.abs(last.close - priorLow) <= tolerance) {
    return { name: 'Retest de support cassé', direction: SELL, detail: `retour à ${num(priorLow)} à ${num(Math.abs(last.close - priorLow))} du niveau` };
  }
  return null;
}

/* ------------------------------------------------------------------ analyseur */

function read(candles, label, fastPeriod, slowPeriod) {
  if (candles.length < slowPeriod + 1) {
    return { label, emaFast: null, emaSlow: null, close: null, aligned: false, direction: NEUTRE, candles: candles.length };
  }
  const closes = candles.map((c) => c.close);
  const fast = ema(closes, fastPeriod).at(-1);
  const slow = ema(closes, slowPeriod).at(-1);
  const close = closes[closes.length - 1];
  let direction = NEUTRE;
  if (fast != null && slow != null) {
    if (fast > slow && close > fast) direction = BUY;
    else if (fast < slow && close < fast) direction = SELL;
  }
  return { label, emaFast: fast, emaSlow: slow, close, aligned: direction !== NEUTRE, direction, candles: candles.length };
}

function structureConfirmed(direction, structure) {
  if (direction === BUY) {
    return (structure.bosUp || structure.chochUp) && structure.trend === TREND.HAUSSIERE;
  }
  if (direction === SELL) {
    return (structure.bosDown || structure.chochDown) && structure.trend === TREND.BAISSIERE;
  }
  return false;
}

function pullbackTest(last, emaMid, structure) {
  if (emaMid == null) return false;
  if (structure.trend === TREND.HAUSSIERE) return last.low <= emaMid && last.close >= emaMid;
  if (structure.trend === TREND.BAISSIERE) return last.high >= emaMid && last.close <= emaMid;
  return false;
}

function factors({ buy, close, emaFast, emaMid, emaSlow, emaTrend, rsiValue, histogram, previousHistogram, adxValue, structure, confirmation, context, settings }) {
  const p = settings.points;
  const sign = buy ? 1 : -1;
  const out = [];

  const conditions = [
    emaFast != null && emaMid != null && (emaFast - emaMid) * sign > 0,
    emaMid != null && emaSlow != null && (emaMid - emaSlow) * sign > 0,
    emaSlow != null && emaTrend != null && (emaSlow - emaTrend) * sign > 0,
    emaTrend != null && (close - emaTrend) * sign > 0,
  ];
  const emaPoints = conditions.filter(Boolean).length * (p.ema / 4);
  out.push({
    label: 'Alignement EMA 9/21/50/200',
    points: emaPoints,
    maxPoints: p.ema,
    positive: emaPoints >= p.ema * 0.6,
  });

  const breakout = buy ? structure.bosUp || structure.chochUp : structure.bosDown || structure.chochDown;
  const trendOk = structure.trend === (buy ? TREND.HAUSSIERE : TREND.BAISSIERE);
  const structurePoints = breakout && trendOk ? p.structure : breakout || trendOk ? p.structure * 0.5 : 0;
  out.push({
    label: `Structure ${buy ? 'HH/HL' : 'LH/LL'} et cassure`,
    points: structurePoints,
    maxPoints: p.structure,
    positive: structurePoints >= p.structure * 0.5,
  });

  const rsiOk = buy
    ? rsiValue >= settings.rsiBuyMin && rsiValue <= settings.rsiBuyMax
    : rsiValue >= settings.rsiSellMin && rsiValue <= settings.rsiSellMax;
  out.push({
    label: `RSI ${num(rsiValue)} dans la zone ${buy ? 'achat' : 'vente'}`,
    points: rsiOk ? p.rsi : 0,
    maxPoints: p.rsi,
    positive: rsiOk,
  });

  const histPositive = histogram != null && histogram * sign > 0;
  const accelerating = histPositive && previousHistogram != null && Math.abs(histogram) > Math.abs(previousHistogram);
  const macdPoints = (histPositive ? p.macd * 0.7 : 0) + (accelerating ? p.macd * 0.3 : 0);
  out.push({
    label: 'MACD histogramme',
    points: macdPoints,
    maxPoints: p.macd,
    positive: macdPoints >= p.macd * 0.7,
  });

  let adxPoints = 0;
  if (adxValue >= settings.adxStrong) adxPoints = p.adx;
  else if (adxValue > settings.adxMin) {
    adxPoints = (p.adx * (adxValue - settings.adxMin)) / (settings.adxStrong - settings.adxMin);
  }
  out.push({ label: `ADX ${num(adxValue)}`, points: adxPoints, maxPoints: p.adx, positive: adxPoints >= p.adx * 0.5 });

  const confirmOk = confirmation.aligned && confirmation.direction === (buy ? BUY : SELL);
  out.push({
    label: `Confirmation ${confirmation.label}`,
    points: confirmOk ? p.confirmation : 0,
    maxPoints: p.confirmation,
    positive: confirmOk,
  });

  const contextOk = context.close != null && context.emaFast != null && (context.close - context.emaFast) * sign > 0;
  out.push({
    label: `Contexte ${context.label}`,
    points: contextOk ? p.context : 0,
    maxPoints: p.context,
    positive: contextOk,
  });

  return out;
}

function levels(direction, close, atrValue, mode, capitalUsd, riskPercent, settings, spreadUsd) {
  if (direction === NEUTRE) return null;
  const sign = direction === BUY ? 1 : -1;
  const stop = close - sign * mode.stopsAtr * atrValue;
  const risk = Math.abs(close - stop);
  if (risk <= 0) return null;
  // Le volume se calcule sur un risque plus large que la seule distance au stop :
  // demi-spread d'entrée et slippage estimé s'ajoutent au risque réel.
  const sizingRisk = risk + Math.max(0, spreadUsd ?? 0) / 2 + Math.max(0, settings.slippageUsd ?? 0);
  const plan = planPosition(capitalUsd, riskPercent, sizingRisk);
  return {
    direction,
    entryLow: close - sign * settings.entryZoneAtr * atrValue,
    entryHigh: close + sign * settings.entryZoneAtr * atrValue,
    stopLoss: stop,
    tp1: close + sign * settings.tp1R * risk,
    tp2: close + sign * settings.tp2R * risk,
    tp3: close + sign * settings.tp3R * risk,
    riskPerUnit: risk,
    sizingRiskUsd: sizingRisk,
    rewardRisk1: settings.tp1R,
    rewardRisk2: settings.tp2R,
    rewardRisk3: settings.tp3R,
    lots: plan.lots,
    minLotRiskUsd: plan.riskPerLot * 0.01,
    riskBudgetUsd: plan.budget,
    message: plan.message,
  };
}

export function analyze({
  modeKey,
  entryCandles,
  confirmCandles,
  contextCandles,
  bid = null,
  ask = null,
  nowEpochSeconds,
  quoteAgeSeconds = null,
  capitalUsd = 50,
  riskPercent = 0.5,
  settings = DEFAULT_ANALYSIS_SETTINGS,
}) {
  const mode = MODES[modeKey];
  const entry = closedOnly(entryCandles, mode.entrySeconds, nowEpochSeconds);
  const confirm = closedOnly(confirmCandles, mode.confirmSeconds, nowEpochSeconds);
  const context = closedOnly(contextCandles, mode.contextSeconds, nowEpochSeconds);

  const blocked = (reason, price = null, trigger = null) => ({
    mode,
    direction: NEUTRE,
    state: STATE.ATTENDRE,
    score: 0,
    factors: [],
    levels: null,
    price,
    spread: null,
    atr: null,
    adx: null,
    rsi: null,
    structure: null,
    confirmation: null,
    context: null,
    triggerCandleEpoch: trigger,
    analyzedAtEpoch: nowEpochSeconds,
    reasons: [reason],
    executionBlocked: true,
    priceAction: [],
  });

  if (entry.length < settings.minCandles) {
    return blocked(
      `Historique ${mode.entryLabel} insuffisant : ${entry.length} bougies clôturées, ` +
        `${settings.minCandles} nécessaires.`,
      entry.length ? entry[entry.length - 1].close : null,
    );
  }

  const last = entry[entry.length - 1];
  const closeAge = nowEpochSeconds - (last.epochSeconds + mode.entrySeconds);
  const spread = bid != null && ask != null && ask >= bid ? ask - bid : null;

  const closes = entry.map((c) => c.close);
  const emaFast = ema(closes, settings.emaFast).at(-1);
  const emaMid = ema(closes, settings.emaMid).at(-1);
  const emaSlow = ema(closes, settings.emaSlow).at(-1);
  const emaTrend = ema(closes, settings.emaTrend).at(-1);
  const rsiSeries = rsi(closes, settings.rsiPeriod);
  const rsiValue = rsiSeries.at(-1);
  const macdSeries = macd(closes);
  const histogram = macdSeries.histogram.at(-1);
  const previousHistogram = macdSeries.histogram.at(-2);
  const adxValue = adx(entry, settings.adxPeriod).adx.at(-1);
  const atrValue = atr(entry, settings.atrPeriod).at(-1);

  if (emaTrend == null || atrValue == null || rsiValue == null || adxValue == null) {
    return blocked(
      `Indicateurs incomplets : ${entry.length} bougies ne suffisent pas pour ` +
        `EMA ${settings.emaTrend}, RSI, ADX et ATR.`,
      last.close,
      last.epochSeconds,
    );
  }

  const structure = marketStructure(entry, settings.swingSpan, settings.lookback);
  structure.pullback = pullbackTest(last, emaMid, structure);

  const confirmation = read(confirm, mode.confirmLabel, settings.emaMid, settings.emaSlow);
  const contextReading = read(context, mode.contextLabel, settings.emaSlow, settings.emaSlow);

  const common = {
    close: last.close,
    emaFast,
    emaMid,
    emaSlow,
    emaTrend,
    rsiValue,
    histogram,
    previousHistogram,
    adxValue,
    structure,
    confirmation,
    context: contextReading,
    settings,
  };
  const buyFactors = factors({ ...common, buy: true });
  const sellFactors = factors({ ...common, buy: false });
  const sum = (list) => list.reduce((acc, f) => acc + f.points, 0);
  const buyScore = sum(buyFactors);
  const sellScore = sum(sellFactors);

  let direction = NEUTRE;
  if (buyScore - sellScore >= settings.directionMargin) direction = BUY;
  else if (sellScore - buyScore >= settings.directionMargin) direction = SELL;

  const usedFactors = direction === BUY ? buyFactors : direction === SELL ? sellFactors : [...buyFactors, ...sellFactors];
  const score = direction === NEUTRE ? Math.max(buyScore, sellScore) : direction === BUY ? buyScore : sellScore;
  const tradeLevels = levels(direction, last.close, atrValue, mode, capitalUsd, riskPercent, settings, spread);

  const dataBlocks = [];
  const technicalGates = [];
  const executionNotes = [];

  if (closeAge < 0 || closeAge > settings.maxCandleAgeSeconds) {
    dataBlocks.push(
      `Bougie ${mode.entryLabel} périmée : clôturée il y a ${closeAge} s ` +
        `(maximum ${settings.maxCandleAgeSeconds} s).`,
    );
  }
  if (quoteAgeSeconds != null && quoteAgeSeconds > settings.maxQuoteAgeSeconds) {
    dataBlocks.push(`Cotation périmée : ${quoteAgeSeconds} s (maximum ${settings.maxQuoteAgeSeconds} s).`);
  }
  if (spread == null) {
    dataBlocks.push('Spread indisponible : aucun bid/ask réel reçu, entrée non autorisée.');
  } else {
    if (spread > settings.maxSpreadUsd) {
      dataBlocks.push(`Spread $${num(spread)} au-dessus du plafond $${num(settings.maxSpreadUsd)}.`);
    }
    if (spread > settings.maxSpreadAtrRatio * atrValue) {
      dataBlocks.push(
        `Spread $${num(spread)} supérieur à ${Math.round(settings.maxSpreadAtrRatio * 100)} % de l'ATR ` +
          `(${num(settings.maxSpreadAtrRatio * atrValue)}).`,
      );
    }
  }
  if (direction !== NEUTRE) {
    if (!structureConfirmed(direction, structure)) {
      technicalGates.push(
        `Structure non confirmée : aucun BOS/CHOCH ${direction} sur bougie clôturée ` +
          `(structure ${structure.trend}).`,
      );
    }
    if (!confirmation.aligned) {
      technicalGates.push(
        `Confirmation ${mode.confirmLabel} non alignée (EMA ${settings.emaMid}/${settings.emaSlow} ${confirmation.direction}).`,
      );
    }
    if (adxValue < settings.adxMin) {
      technicalGates.push(`ADX ${num(adxValue)} sous le seuil ${Math.round(settings.adxMin)} : pas de tendance exploitable.`);
    }
    if (score < settings.confirmScore) {
      technicalGates.push(`Score ${Math.round(score)}/100 sous le seuil de confirmation ${settings.confirmScore}.`);
    }
    const minStop = settings.minStopUsd ?? 0;
    if (tradeLevels && minStop > 0 && tradeLevels.riskPerUnit < minStop) {
      const cost = spread == null ? null : (100 * spread) / tradeLevels.riskPerUnit;
      technicalGates.push(
        `Stop trop serré : ${num(tradeLevels.riskPerUnit)} USD pour un minimum de ${num(minStop)} USD` +
          (cost == null ? '.' : `. Le spread en coûterait ${Math.round(cost)} % du risque.`),
      );
    }
  }

  const smc = smcReading({ candles: entry, atrValue, adxValue, direction, structure });
  const conflictNote = smc.conflict && settings.smcGuard !== false
    ? `Conflit : le technique donne ${direction}, la lecture Smart Money donne ` +
      `${smc.bias.toLowerCase()} (${smc.opposing} modules contre). Attente imposée, ` +
      `aucune direction choisie par défaut.`
    : null;

  const session = sessionOf(last.epochSeconds);
  const sessionNote = settings.sessionMode === 'NY_ONLY' && session !== SESSIONS.NEWYORK
    ? `Hors session New York (${nyLabel(last.epochSeconds)}, session ${session.toLowerCase()}) : ` +
      `signaux suspendus. Seule la session New York est active.`
    : null;

  let state = STATE.POTENTIEL;
  if (direction === NEUTRE) state = STATE.ATTENDRE;
  else if (dataBlocks.length) state = STATE.ATTENDRE;
  else if (conflictNote) state = STATE.ATTENDRE;
  else if (!technicalGates.length) state = STATE.CONFIRME;
  if (sessionNote) state = STATE.ATTENDRE;

  if (tradeLevels == null) {
    executionNotes.push(
      direction === NEUTRE
        ? 'Aucun niveau à proposer : direction indécise, aucune tendance nette.'
        : 'Aucun niveau calculable : ATR indisponible.',
    );
  } else if (tradeLevels.lots == null) {
    executionNotes.push(
      `Lot minimum 0,01 refusé : il risquerait $${num(tradeLevels.minLotRiskUsd)} pour un budget de ` +
        `$${num(tradeLevels.riskBudgetUsd)} (capital × risque).`,
    );
  }

  const reasons = [
    ...(sessionNote ? [sessionNote] : []),
    ...(conflictNote ? [conflictNote] : []),
    ...dataBlocks,
    ...technicalGates,
    ...executionNotes,
  ];
  if (!reasons.length && direction === NEUTRE) {
    reasons.push(
      `Aucune direction dominante : écart de preuves ${Math.round(Math.abs(buyScore - sellScore))} points ` +
        `(minimum ${Math.round(settings.directionMargin)}).`,
    );
  }
  if (!reasons.length) {
    reasons.push(`Toutes les conditions sont réunies sur la bougie ${mode.entryLabel} clôturée du ${stamp(last.epochSeconds)}.`);
  }

  return {
    mode,
    direction,
    state,
    score: Math.min(100, Math.max(0, Math.round(score))),
    factors: usedFactors,
    levels: tradeLevels,
    price: last.close,
    spread,
    atr: atrValue,
    adx: adxValue,
    rsi: rsiValue,
    structure,
    confirmation,
    context: contextReading,
    triggerCandleEpoch: last.epochSeconds,
    analyzedAtEpoch: nowEpochSeconds,
    reasons,
    executionBlocked: tradeLevels == null || tradeLevels.lots == null,
    priceAction: priceAction(entry, atrValue),
    smc,
    session,
  };
}

export function stamp(epochSeconds) {
  if (epochSeconds == null) return '—';
  const date = new Date(epochSeconds * 1000);
  const parts = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'America/New_York',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')}/${get('month')} ${get('hour')}:${get('minute')}`;
}

export { num as formatNumber };
