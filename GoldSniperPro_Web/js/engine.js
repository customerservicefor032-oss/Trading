/**
 * Portage fidèle du moteur Kotlin (Indicators, TrendAnalysis, SignalEngine, PositionSizing).
 * Aucune règle n'a été changée : mêmes périodes, mêmes filtres, mêmes seuils, mêmes textes.
 */

export const M5_SECONDS = 300;
export const M15_SECONDS = 900;
export const MAX_QUOTE_AGE_SECONDS = 90;
export const MAX_CANDLE_AGE_SECONDS = 900;
/* Au-delà : marché fermé, jour férié ou flux coupé. */
export const MARKET_CLOSED_SECONDS = 7200;

import { isNewYorkSession, nyLabel } from './session.js';

export const DEFAULT_SETTINGS = {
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
  m15EmaFast: 21,
  m15EmaSlow: 50,
  crossLookback: 2,
  sessionMode: 'NY_ONLY',
  adxMin: 20.0,
  adxStrong: 35.0,
  rsiBuyMin: 52.0,
  rsiBuyMax: 70.0,
  rsiSellMin: 30.0,
  rsiSellMax: 48.0,
  maxSpreadUsd: 1.5,
  maxSpreadAtrRatio: 0.3,
  atrLookback: 100,
  atrPercentileLow: 0.2,
  atrPercentileHigh: 0.95,
  atrBandTolerance: 0.02,
  slAtrMultiplier: 1.2,
  slSpreadMultiplier: 2.0,
  tp1Ratio: 1.0,
  tp2Ratio: 1.6,
  tp3Ratio: 2.2,
  entryToleranceAtr: 0.15,
  expiryCandles: 2,
  maxQuoteAgeSeconds: MAX_QUOTE_AGE_SECONDS,
  maxCandleAgeSeconds: MAX_CANDLE_AGE_SECONDS,
  minScore: 50,
};

const ATR_EPSILON = 1e-9;

export const REFUSAL_LABELS = {
  DONNEES: 'Données insuffisantes',
  COTATION: 'Aucune cotation',
  MARCHE_FERME: 'Marché fermé',
  DONNEES_PERIMEES: 'Données périmées',
  SPREAD: 'Spread trop large',
  VOLATILITE_FAIBLE: 'Volatilité trop faible',
  VOLATILITE_EXTREME: 'Volatilité extrême',
  TENDANCE: 'Tendance indécise ou repli',
  M15: 'Confirmation M15 absente',
  CROISEMENT: 'Aucun croisement récent',
  ADX: 'ADX insuffisant',
  DI: 'DI dominants inversés',
  RSI: 'RSI hors zone',
  MACD: 'MACD défavorable',
  SCORE: 'Score insuffisant',
  AUCUN: 'Aucun refus',
};

export function fmt(value, digits = 2) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return value.toFixed(digits).replace('.', ',');
}

/* ------------------------------------------------------------------ indicateurs */

export function sma(values, period) {
  const out = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/** EMA amorcée par une moyenne simple (convention MetaTrader / TradingView). */
export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  const k = 2 / (period + 1);
  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i];
  out[period - 1] = seed / period;
  for (let i = period; i < values.length; i++) {
    out[i] = values[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

/** RSI de Wilder. */
export function rsi(closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  if (period <= 0 || closes.length < period + 1) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const change = closes[i] - closes[i - 1];
    avgGain += change > 0 ? change : 0;
    avgLoss += change < 0 ? -change : 0;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = rsiValue(avgGain, avgLoss);
  for (let i = period + 1; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1];
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? -change : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = rsiValue(avgGain, avgLoss);
  }
  return out;
}

function rsiValue(avgGain, avgLoss) {
  return avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
}

export function macd(closes, fastPeriod = 12, slowPeriod = 26, signalPeriod = 9) {
  const fast = ema(closes, fastPeriod);
  const slow = ema(closes, slowPeriod);
  const line = closes.map((_, i) =>
    fast[i] !== null && slow[i] !== null ? fast[i] - slow[i] : null,
  );
  const compact = line.filter((v) => v !== null);
  const signalCompact = ema(compact, signalPeriod);
  const signal = new Array(closes.length).fill(null);
  let j = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] !== null) signal[i] = signalCompact[j++];
  }
  const histogram = closes.map((_, i) =>
    line[i] !== null && signal[i] !== null ? line[i] - signal[i] : null,
  );
  return { macd: line, signal, histogram };
}

export function trueRanges(candles) {
  return candles.map((c, i) => {
    if (i === 0) return c.high - c.low;
    const prevClose = candles[i - 1].close;
    return Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
  });
}

/** ATR de Wilder. */
export function atr(candles, period = 14) {
  const out = new Array(candles.length).fill(null);
  if (period <= 0 || candles.length < period) return out;
  const tr = trueRanges(candles);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += tr[i];
  out[period - 1] = sum / period;
  for (let i = period; i < candles.length; i++) {
    out[i] = (out[i - 1] * (period - 1) + tr[i]) / period;
  }
  return out;
}

/** ADX de Wilder avec +DI / -DI. */
export function adx(candles, period = 14) {
  const size = candles.length;
  const empty = {
    adx: new Array(size).fill(null),
    plusDi: new Array(size).fill(null),
    minusDi: new Array(size).fill(null),
  };
  if (period <= 0 || size < 2 * period) return empty;

  const tr = new Array(size).fill(0);
  const plusDm = new Array(size).fill(0);
  const minusDm = new Array(size).fill(0);
  for (let i = 1; i < size; i++) {
    const c = candles[i];
    const prev = candles[i - 1];
    const upMove = c.high - prev.high;
    const downMove = prev.low - c.low;
    plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    tr[i] = Math.max(c.high - c.low, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close));
  }

  const plusDi = new Array(size).fill(null);
  const minusDi = new Array(size).fill(null);
  const dx = new Array(size).fill(null);
  const adxOut = new Array(size).fill(null);

  let smoothedTr = 0;
  let smoothedPlus = 0;
  let smoothedMinus = 0;
  for (let i = 1; i <= period; i++) {
    smoothedTr += tr[i];
    smoothedPlus += plusDm[i];
    smoothedMinus += minusDm[i];
  }

  for (let i = period; i < size; i++) {
    if (i > period) {
      smoothedTr = smoothedTr - smoothedTr / period + tr[i];
      smoothedPlus = smoothedPlus - smoothedPlus / period + plusDm[i];
      smoothedMinus = smoothedMinus - smoothedMinus / period + minusDm[i];
    }
    const plus = smoothedTr === 0 ? 0 : (100 * smoothedPlus) / smoothedTr;
    const minus = smoothedTr === 0 ? 0 : (100 * smoothedMinus) / smoothedTr;
    plusDi[i] = plus;
    minusDi[i] = minus;
    const sum = plus + minus;
    dx[i] = sum === 0 ? 0 : (100 * Math.abs(plus - minus)) / sum;
  }

  const firstAdx = 2 * period - 1;
  let sum = 0;
  for (let i = period; i <= firstAdx; i++) sum += dx[i];
  adxOut[firstAdx] = sum / period;
  for (let i = firstAdx + 1; i < size; i++) {
    adxOut[i] = (adxOut[i - 1] * (period - 1) + dx[i]) / period;
  }
  return { adx: adxOut, plusDi, minusDi };
}

/* --------------------------------------------------------------------- tendance */

export const FLAT_SEPARATION_ATR = 0.25;

export function trendSnapshot(ema50, ema200, close, atrValue) {
  if (ema50 === null || ema200 === null) {
    return {
      side: 'INDECISE',
      ema50,
      ema200,
      close,
      atr: atrValue,
      separationAtr: null,
      refusal: 'INDETERMINEE',
      message: 'Tendance M5 indécise : EMA50 ou EMA200 indisponible.',
    };
  }
  const separation = atrValue && atrValue > 0 ? (ema50 - ema200) / atrValue : null;
  const bullStructure = ema50 > ema200;
  const bearStructure = ema50 < ema200;
  const bullish = bullStructure && close > ema50;
  const bearish = bearStructure && close < ema50;
  const side = bullish ? 'HAUSSIERE' : bearish ? 'BAISSIERE' : 'INDECISE';
  let refusal = 'AUCUN';
  if (side === 'INDECISE') {
    if (separation === null) refusal = 'INDETERMINEE';
    else if (Math.abs(separation) < FLAT_SEPARATION_ATR) refusal = 'NON_ALIGNEES';
    else if (bullStructure) refusal = 'REPLI_HAUSSIER';
    else if (bearStructure) refusal = 'REPLI_BAISSIER';
    else refusal = 'INDETERMINEE';
  }
  return {
    side,
    ema50,
    ema200,
    close,
    atr: atrValue,
    separationAtr: separation,
    refusal,
    message: trendMessage(side, refusal, separation, ema50, ema200, close),
  };
}

function trendMessage(side, refusal, separation, ema50, ema200, close) {
  const sep = separation === null ? '?' : fmt(Math.abs(separation));
  switch (refusal) {
    case 'AUCUN':
      return side === 'HAUSSIERE'
        ? `Tendance M5 haussière : EMA50 au-dessus de l'EMA200 de ${sep} ATR, prix au-dessus de l'EMA50.`
        : `Tendance M5 baissière : EMA50 sous l'EMA200 de ${sep} ATR, prix sous l'EMA50.`;
    case 'NON_ALIGNEES':
      return `EMA50 et EMA200 non alignées : écart de ${sep} ATR (< ${fmt(FLAT_SEPARATION_ATR)} ATR), aucune structure directionnelle.`;
    case 'REPLI_HAUSSIER':
      return `Tendance M5 haussière (EMA50 au-dessus de l'EMA200 de ${sep} ATR) mais prix ${fmt(Math.abs(close - ema50))} USD sous l'EMA50 : repli, pas de signal.`;
    case 'REPLI_BAISSIER':
      return `Tendance M5 baissière (EMA50 sous l'EMA200 de ${sep} ATR) mais prix ${fmt(Math.abs(close - ema50))} USD au-dessus de l'EMA50 : rebond, pas de signal.`;
    default:
      return 'Tendance M5 indécise : EMA50, EMA200 ou ATR indisponible.';
  }
}

/* ----------------------------------------------------------------------- moteur */

function closedCandles(candles, granularitySeconds, now) {
  return candles
    .filter((c) => c.epochSeconds + granularitySeconds <= now)
    .sort((a, b) => a.epochSeconds - b.epochSeconds);
}

function crossedRecently(fast, slow, bullish, lookback) {
  const last = fast.length - 1;
  for (let offset = 0; offset <= lookback; offset++) {
    const i = last - offset;
    if (i < 1) return false;
    if (fast[i] === null || slow[i] === null || fast[i - 1] === null || slow[i - 1] === null) {
      return false;
    }
    const crossed = bullish
      ? fast[i] > slow[i] && fast[i - 1] <= slow[i - 1]
      : fast[i] < slow[i] && fast[i - 1] >= slow[i - 1];
    if (crossed) return true;
  }
  return false;
}

function percentile(sorted, q) {
  if (!sorted.length) return NaN;
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  const weight = position - lower;
  return sorted[lower] + (sorted[upper] - sorted[lower]) * weight;
}

function atrBand(atrSeries, settings) {
  const history = atrSeries
    .slice(0, -1)
    .filter((v) => v !== null)
    .slice(-settings.atrLookback)
    .sort((a, b) => a - b);
  if (history.length < 20) return null;
  return [
    percentile(history, settings.atrPercentileLow),
    percentile(history, settings.atrPercentileHigh),
  ];
}

function points(ratio, maxPoints) {
  return Math.round(Math.min(Math.max(ratio, 0), 1) * maxPoints);
}

function scoreBreakdown(direction, atrValue, m15Atr, e, settings) {
  const sign = direction === 'BUY' ? 1 : -1;
  const trendSeparation = (sign * (e.emaSlow - e.emaTrend)) / Math.max(atrValue * 1.5, 1e-9);
  const m15Reference = (m15Atr ?? atrValue) * 0.75;
  const m15Separation = (sign * (e.m15Fast - e.m15Slow)) / Math.max(m15Reference, 1e-9);
  const macdRatio = Math.abs(e.macdHist) / Math.max(atrValue * 0.5, 1e-9);
  const [rsiMin, rsiMax] = direction === 'BUY'
    ? [settings.rsiBuyMin, settings.rsiBuyMax]
    : [settings.rsiSellMin, settings.rsiSellMax];
  const rsiCenter = (rsiMin + rsiMax) / 2;
  const rsiHalf = Math.max((rsiMax - rsiMin) / 2, 1e-9);
  const rsiQuality = 1 - Math.abs(e.rsi - rsiCenter) / rsiHalf;

  const components = [
    { label: 'Tendance M5 (EMA50/EMA200)', points: points(trendSeparation, 40), maxPoints: 40 },
    { label: 'Confirmation M15', points: points(m15Separation, 30), maxPoints: 30 },
    { label: 'Momentum (MACD)', points: points(macdRatio, 20), maxPoints: 20 },
    { label: 'RSI', points: points(rsiQuality, 10), maxPoints: 10 },
  ];
  const total = Math.min(
    Math.max(components.reduce((s, c) => s + c.points, 0), 0),
    100,
  );
  return { total, components };
}

function rejectionReasons(trend, bullishM15, bearishM15, crossUp, crossDown, e, settings) {
  const reasons = [];
  const bullishM5 = trend.side === 'HAUSSIERE';
  const bearishM5 = trend.side === 'BAISSIERE';
  if (!bullishM5 && !bearishM5) reasons.push(trend.message);
  if (bullishM5 && bearishM15) {
    reasons.push('M15 contredit M5 : tendance haussière en M5, baissière en M15.');
  }
  if (bearishM5 && bullishM15) {
    reasons.push('M15 contredit M5 : tendance baissière en M5, haussière en M15.');
  }
  if (bullishM5 || bearishM5) {
    if (!bullishM15 && !bearishM15) reasons.push('Confirmation M15 absente (EMA21/EMA50 non alignées).');
    if (!crossUp && !crossDown) reasons.push('Aucun croisement EMA9/EMA21 récent.');
    if (e.adx < settings.adxMin) {
      reasons.push(`ADX insuffisant : ${fmt(e.adx)} < ${fmt(settings.adxMin)} (marché sans direction).`);
    }
    if (e.plusDi <= e.minusDi && !bullishM5) reasons.push('DI+ ne domine pas : pression vendeuse.');
    if (e.minusDi <= e.plusDi && bullishM5) reasons.push('DI- ne domine pas : pression acheteuse.');
    if (bullishM5 && !(e.rsi >= settings.rsiBuyMin && e.rsi <= settings.rsiBuyMax)) {
      reasons.push(`RSI ${fmt(e.rsi)} hors zone d'achat ${fmt(settings.rsiBuyMin)}–${fmt(settings.rsiBuyMax)}.`);
    }
    if (bearishM5 && !(e.rsi >= settings.rsiSellMin && e.rsi <= settings.rsiSellMax)) {
      reasons.push(`RSI ${fmt(e.rsi)} hors zone de vente ${fmt(settings.rsiSellMin)}–${fmt(settings.rsiSellMax)}.`);
    }
    if (e.macdHist <= 0 && bullishM5) reasons.push('MACD défavorable (histogramme ≤ 0).');
    if (e.macdHist >= 0 && bearishM5) reasons.push('MACD défavorable (histogramme ≥ 0).');
  }
  if (!reasons.length) reasons.push('Configuration incomplète : aucun signal pris.');
  return reasons;
}

function primaryCode(trend, bullishM15, bearishM15, crossUp, crossDown, e, reasons, settings) {
  const bullishM5 = trend.side === 'HAUSSIERE';
  const bearishM5 = trend.side === 'BAISSIERE';
  if (!bullishM5 && !bearishM5) return 'TENDANCE';
  if (bullishM5 && bearishM15) return 'M15';
  if (bearishM5 && bullishM15) return 'M15';
  if (!bullishM15 && !bearishM15) return 'M15';
  if (!crossUp && !crossDown) return 'CROISEMENT';
  if (e.adx < settings.adxMin) return 'ADX';
  if (bullishM5 && e.plusDi <= e.minusDi) return 'DI';
  if (bearishM5 && e.minusDi <= e.plusDi) return 'DI';
  if (bullishM5 && !(e.rsi >= settings.rsiBuyMin && e.rsi <= settings.rsiBuyMax)) return 'RSI';
  if (bearishM5 && !(e.rsi >= settings.rsiSellMin && e.rsi <= settings.rsiSellMax)) return 'RSI';
  if (bullishM5 && e.macdHist <= 0) return 'MACD';
  if (bearishM5 && e.macdHist >= 0) return 'MACD';
  if (reasons.some((r) => r.startsWith('Qualité du setup'))) return 'SCORE';
  return 'AUCUN';
}

/**
 * Évalue la situation et renvoie soit un signal, soit un refus motivé.
 * `snapshot` porte les indicateurs pour l'affichage, quel que soit le résultat.
 */
export function evaluate({ symbol, m5, m15, quote, now, settings = DEFAULT_SETTINGS }) {
  const closedM5 = closedCandles(m5, M5_SECONDS, now);
  const closedM15 = closedCandles(m15, M15_SECONDS, now);

  const minM5 = Math.max(settings.emaTrend + 1, 2 * settings.adxPeriod + 1, settings.atrPeriod + 1);
  if (closedM5.length < minM5) {
    return noSignal(
      [`Données insuffisantes : ${closedM5.length} bougies M5 clôturées, ${minM5} requises.`],
      'DONNEES',
    );
  }
  const minM15 = settings.m15EmaSlow + 1;
  if (closedM15.length < minM15) {
    return noSignal(
      [`Données insuffisantes : ${closedM15.length} bougies M15 clôturées, ${minM15} requises.`],
      'DONNEES',
    );
  }
  /* Fraîcheur des bougies AVANT la cotation : quand le marché est fermé,
     c'est la cause réelle. L'ordre précédent renvoyait « aucune cotation »,
     qui masquait le vrai motif. */
  const lastCandle = closedM5[closedM5.length - 1];
  const m5Age = now - (lastCandle.epochSeconds + M5_SECONDS);
  if (m5Age > MARKET_CLOSED_SECONDS) {
    const closeLabel = new Date((lastCandle.epochSeconds + M5_SECONDS) * 1000).toLocaleString('fr-FR');
    return noSignal(
      [`Marché fermé ou flux interrompu : dernière bougie M5 il y a ${Math.round(m5Age / 60)} min (${closeLabel}).`],
      'MARCHE_FERME',
    );
  }
  if (m5Age > settings.maxCandleAgeSeconds) {
    return noSignal(['Bougies M5 périmées : le flux ne se met plus à jour.'], 'DONNEES_PERIMEES');
  }
  const lastM15 = closedM15[closedM15.length - 1];
  if (now - (lastM15.epochSeconds + M15_SECONDS) > settings.maxCandleAgeSeconds) {
    return noSignal(["Bougies M15 périmées : la confirmation de tendance n'est plus à jour."], 'DONNEES_PERIMEES');
  }

  if (!quote) return noSignal(['Aucune cotation reçue : impossible de calculer une entrée.'], 'COTATION');

  const quoteAge = now - quote.epochSeconds;
  if (quoteAge > settings.maxQuoteAgeSeconds) {
    return noSignal([`Cotation périmée (${quoteAge} s) : signal refusé.`], 'DONNEES_PERIMEES');
  }

  if (settings.sessionMode === 'NY_ONLY' && !isNewYorkSession(lastCandle.epochSeconds)) {
    return noSignal(
      [`Hors session New York (${nyLabel(lastCandle.epochSeconds)}) : signaux suspendus.`],
      'HORS_SESSION',
    );
  }

  const closes = closedM5.map((c) => c.close);
  const emaFast = ema(closes, settings.emaFast);
  const emaMid = ema(closes, settings.emaMid);
  const emaSlow = ema(closes, settings.emaSlow);
  const emaTrend = ema(closes, settings.emaTrend);
  const rsiSeries = rsi(closes, settings.rsiPeriod);
  const macdRes = macd(closes, settings.macdFast, settings.macdSlow, settings.macdSignal);
  const adxRes = adx(closedM5, settings.adxPeriod);
  const atrSeries = atr(closedM5, settings.atrPeriod);

  const last = closedM5.length - 1;
  const atrNow = atrSeries[last];
  if (atrNow === null) return noSignal(['ATR indisponible : données insuffisantes.'], 'DONNEES');

  const e = {
    emaFast: emaFast[last],
    emaMid: emaMid[last],
    emaSlow: emaSlow[last],
    emaTrend: emaTrend[last],
    rsi: rsiSeries[last],
    macdHist: macdRes.histogram[last],
    adx: adxRes.adx[last],
    plusDi: adxRes.plusDi[last],
    minusDi: adxRes.minusDi[last],
  };
  if (Object.values(e).some((v) => v === null || v === undefined || Number.isNaN(v))) {
    return noSignal(['Indicateurs incomplets : données insuffisantes.'], 'DONNEES');
  }

  const m15Closes = closedM15.map((c) => c.close);
  const m15FastSeries = ema(m15Closes, settings.m15EmaFast);
  const m15SlowSeries = ema(m15Closes, settings.m15EmaSlow);
  const m15Fast = m15FastSeries[m15FastSeries.length - 1];
  const m15Slow = m15SlowSeries[m15SlowSeries.length - 1];
  const m15Close = m15Closes[m15Closes.length - 1];
  const m15AtrSeries = atr(closedM15, settings.atrPeriod);
  const m15Atr = m15AtrSeries[m15AtrSeries.length - 1];

  const trend = trendSnapshot(e.emaSlow, e.emaTrend, lastCandle.close, atrNow);
  const spread = quote.spread ?? null;
  const snapshot = {
    atr: atrNow,
    spread,
    adx: e.adx,
    rsi: e.rsi,
    plusDi: e.plusDi,
    minusDi: e.minusDi,
    macdHist: e.macdHist,
    emaFast: e.emaFast,
    emaMid: e.emaMid,
    emaSlow: e.emaSlow,
    emaTrend: e.emaTrend,
    m15Fast,
    m15Slow,
    trend,
    closedM5: closedM5.length,
    closedM15: closedM15.length,
    lastCandleEpoch: lastCandle.epochSeconds,
  };

  if (spread === null) {
    return noSignal(['Spread indisponible (bid/ask absents du flux).'], 'SPREAD', snapshot);
  }
  if (spread > settings.maxSpreadUsd) {
    return noSignal(
      [`Spread excessif : ${fmt(spread)} USD > ${fmt(settings.maxSpreadUsd)} USD autorisé.`],
      'SPREAD',
      snapshot,
    );
  }
  if (spread > settings.maxSpreadAtrRatio * atrNow) {
    return noSignal(
      [
        `Spread trop large face à la volatilité : ${fmt(spread)} USD > ` +
          `${fmt(settings.maxSpreadAtrRatio * atrNow)} USD (30 % de l'ATR).`,
      ],
      'SPREAD',
      snapshot,
    );
  }

  const band = atrBand(atrSeries, settings);
  if (band) {
    const lowBound = band[0] * (1 - settings.atrBandTolerance);
    const highBound = band[1] * (1 + settings.atrBandTolerance);
    snapshot.atrLow = lowBound;
    snapshot.atrHigh = highBound;
    if (atrNow < lowBound - ATR_EPSILON) {
      return noSignal(
        [`Volatilité trop faible : ATR ${fmt(atrNow)} < ${fmt(lowBound)} (P20 des 100 dernières bougies).`],
        'VOLATILITE_FAIBLE',
        snapshot,
      );
    }
    if (atrNow > highBound + ATR_EPSILON) {
      return noSignal(
        [`Volatilité extrême : ATR ${fmt(atrNow)} > ${fmt(highBound)} (P95 des 100 dernières bougies).`],
        'VOLATILITE_EXTREME',
        snapshot,
      );
    }
  }

  const bullishM5 = trend.side === 'HAUSSIERE';
  const bearishM5 = trend.side === 'BAISSIERE';
  const bullishM15 = m15Fast !== null && m15Fast > m15Slow && m15Close > m15Slow;
  const bearishM15 = m15Fast !== null && m15Fast < m15Slow && m15Close < m15Slow;
  const crossUp = crossedRecently(emaFast, emaMid, true, settings.crossLookback);
  const crossDown = crossedRecently(emaFast, emaMid, false, settings.crossLookback);

  const buyOk =
    bullishM5 && bullishM15 && crossUp &&
    e.rsi >= settings.rsiBuyMin && e.rsi <= settings.rsiBuyMax &&
    e.macdHist > 0 && e.adx >= settings.adxMin && e.plusDi > e.minusDi;
  const sellOk =
    bearishM5 && bearishM15 && crossDown &&
    e.rsi >= settings.rsiSellMin && e.rsi <= settings.rsiSellMax &&
    e.macdHist < 0 && e.adx >= settings.adxMin && e.minusDi > e.plusDi;

  if (!buyOk && !sellOk) {
    const reasons = rejectionReasons(trend, bullishM15, bearishM15, crossUp, crossDown, e, settings);
    return noSignal(
      reasons,
      primaryCode(trend, bullishM15, bearishM15, crossUp, crossDown, e, reasons, settings),
      snapshot,
    );
  }

  const direction = buyOk ? 'BUY' : 'SELL';
  const score = scoreBreakdown(direction, atrNow, m15Atr, e, settings);
  if (score.total < settings.minScore) {
    return noSignal(
      [`Qualité du setup insuffisante : ${score.total}/100 (minimum ${settings.minScore}).`],
      'SCORE',
      { ...snapshot, score: score.total },
    );
  }

  const riskDistance = Math.max(settings.slAtrMultiplier * atrNow, settings.slSpreadMultiplier * spread);
  const entry = quote.price;
  const sign = direction === 'BUY' ? 1 : -1;
  const levels = {
    entry,
    stopLoss: entry - sign * riskDistance,
    tp1: entry + sign * settings.tp1Ratio * riskDistance,
    tp2: entry + sign * settings.tp2Ratio * riskDistance,
    tp3: entry + sign * settings.tp3Ratio * riskDistance,
  };

  return {
    type: 'signal',
    snapshot,
    signal: {
      direction,
      symbol,
      createdAtEpochSeconds: now,
      triggerCandleEpochSeconds: lastCandle.epochSeconds,
      levels,
      score,
      atr: atrNow,
      spread,
      adx: e.adx,
      rsi: e.rsi,
      expiresAtEpochSeconds:
        lastCandle.epochSeconds + (settings.expiryCandles + 1) * M5_SECONDS,
      reasons: [
        trend.message,
        direction === 'BUY' ? 'M15 aligné haussier' : 'M15 aligné baissier',
        direction === 'BUY' ? 'Croisement EMA9/EMA21 haussier' : 'Croisement EMA9/EMA21 baissier',
        `RSI ${fmt(e.rsi)}`,
        `ADX ${fmt(e.adx)}`,
        `Spread ${fmt(spread)} USD`,
      ],
    },
  };
}

function noSignal(reasons, code, snapshot = null) {
  return { type: 'no_signal', reasons, code, snapshot };
}

/* ------------------------------------------------------- dimensionnement position */

export const CONTRACT_SIZE_OZ = 100;

export function planPosition(capitalUsd, riskPercent, riskPerUnit, minVolume = 0.01, volumeStep = 0.01) {
  const budget = (capitalUsd * riskPercent) / 100;
  if (riskPerUnit <= 0 || budget <= 0) {
    return { lots: null, budget, riskPerLot: 0, message: 'Capital ou risque invalide : aucun volume calculable.' };
  }
  const riskPerLot = riskPerUnit * CONTRACT_SIZE_OZ;
  const rawLots = budget / riskPerLot;
  const minVolumeRisk = riskPerLot * minVolume;
  if (rawLots < minVolume) {
    return {
      lots: null,
      budget,
      riskPerLot,
      message:
        `Volume minimum ${fmt(minVolume)} lot = ${fmt(minVolumeRisk)} USD de risque, ` +
        `au-delà du budget de ${fmt(budget)} USD. Ne pas forcer ce volume : trade à écarter ou stop à resserrer.`,
    };
  }
  const stepped = Math.floor(rawLots / volumeStep) * volumeStep;
  const lots = stepped >= minVolume ? Math.round(stepped * 100) / 100 : null;
  return {
    lots,
    budget,
    riskPerLot,
    message: lots === null
      ? 'Volume inférieur au minimum du broker : trade à écarter.'
      : `Volume théorique ${fmt(lots)} lot pour ${fmt(lots * riskPerLot)} USD de risque.`,
  };
}
