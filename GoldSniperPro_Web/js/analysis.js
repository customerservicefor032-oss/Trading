/* Analyse directionnelle — portage de engine/analysis/*.kt (DirectionalAnalyzer,
   MarketStructure, PriceAction, CandleAggregator, AnalysisInputs).
   Le score mesure la qualité d'une configuration, jamais une probabilité de gain. */

import { adx, atr, ema, macd, rsi } from './engine.js';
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
  /* Point 1 : plus de score parallele. Point 2 : plus de minStopUsd. */
  maxSpreadUsd: 1.5,
  maxCandleAgeSeconds: 900,
  maxQuoteAgeSeconds: 90,
  swingSpan: 2,
  lookback: 120,
  minCandles: 60,
  tp1R: 1.0,
  tp2R: 1.6,
  tp3R: 2.2,
  entryZoneAtr: 0.15,
  slippageUsd: 0.2,
  smcGuard: true,
  sessionMode: 'NY_ONLY',
  points: { ema: 20, structure: 20, rsi: 10, macd: 10, adx: 15, confirmation: 15, context: 10 },
};

export const NEUTRE = 'NEUTRE';
export const BUY = 'BUY';
export const SELL = 'SELL';

export const STATE = { POTENTIEL: 'POTENTIEL', CONFIRME: 'CONFIRMÉ', ATTENDRE: 'ATTENDRE' };

/* Potentiel : le moteur a trouve une direction lisible, mais il manque quelque
   chose pour en faire un signal. Deux niveaux seulement.
   - « risque » : toutes les briques techniques sont reunies, la note du setup
     tombe a moins de POTENTIAL_RISK_MARGIN points du seuil du moteur.
   - « ne pas entrer » : la note est plus bas, ou il manque une brique
     (confirmation M15, croisement, filtre ADX/DI/RSI/MACD, tendance).
   Les refus d'execution (donnees, spread, session, marche ferme, capital) ne
   sont jamais des potentiels. Ces marges n'interpretent aucun signal : ce sont
   des bornes d'affichage, exprimees en points autour du seuil du moteur. */
export const POTENTIAL_CODES = new Set(['SCORE', 'M15', 'CROISEMENT', 'ADX', 'DI', 'RSI', 'MACD', 'TENDANCE', 'VOLATILITE_FAIBLE']);
export const POTENTIAL_RISK_MARGIN = 5;
export const POTENTIAL_BLOCK_MARGIN = 15;

export function potentialOf(decision, { minScore = 70 } = {}) {
  if (!decision || decision.type === 'signal') return null;
  if (!POTENTIAL_CODES.has(decision.code)) return null;
  const snapshot = decision.snapshot || {};
  const side = snapshot.trend && snapshot.trend.side;
  if (side !== 'HAUSSIERE' && side !== 'BAISSIERE') return null;
  const direction = side === 'HAUSSIERE' ? BUY : SELL;

  if (decision.code !== 'SCORE') {
    return { direction, score: null, tier: 'blocked' };
  }
  const score = Math.round(Number(snapshot.score) || 0);
  if (score >= minScore - POTENTIAL_RISK_MARGIN) return { direction, score, tier: 'risky' };
  if (score >= minScore - POTENTIAL_BLOCK_MARGIN) return { direction, score, tier: 'blocked' };
  return null;
}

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

export function prepareInputs(modeKey, m5, m15, nowEpochSeconds, h4 = null) {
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
  /* H4 direct quand la source le fournit (703 bougies mesurees), sinon
     agregation locale depuis H1 : 477 bougies M15 ne donnent que ~25 H4. */
  const h4Direct = Array.isArray(h4) && h4.length >= 40 ? h4 : null;
  const h4c = h4Direct || aggregate(h1, 3600, 14400);
  return {
    mode,
    entry: closedOnly(m15, 900, nowEpochSeconds),
    confirm: closedOnly(h1, 3600, nowEpochSeconds),
    context: closedOnly(h4c, 14400, nowEpochSeconds),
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
  decision = null,
  minScore = 70,
  smcGuard = true,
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

  /* Point 1 : analysis.js ne calcule plus aucun signal. Direction, score,
     niveaux et etat viennent exclusivement de engine.js. Les lectures
     locales (structure, price action, SMC, confirmation) restent un detail
     d'affichage, jamais une decision. */
  const signal = decision && decision.type === 'signal' ? decision.signal : null;
  const potential = signal ? null : potentialOf(decision, { minScore });
  const direction = signal ? signal.direction : potential ? potential.direction : NEUTRE;
  const rawScore = signal
    ? signal.score.total
    : decision && decision.snapshot
      ? decision.snapshot.score
      : null;
  /* null = note non calculee par le moteur, jamais 0 : afficher 0/100
     laissait croire a une mauvaise note alors que rien n'etait mesure. */
  const score = rawScore == null || !Number.isFinite(Number(rawScore))
    ? null
    : Math.round(Number(rawScore));

  const smc = smcReading({ candles: entry, atrValue, adxValue, direction, structure });
  /* Garde smart money : des qu'au moins deux modules contredisent le sens, le
     signal n'est plus confirme. Il devient un potentiel « ne pas entrer », sans
     niveaux : rien d'actionnable ne sort, rien n'est journalise comme entree. */
  const smcConflict = Boolean(smc && smc.conflict);
  const effectiveSignal = smcGuard && smcConflict ? null : signal;

  const tradeLevels = effectiveSignal
    ? {
        direction: effectiveSignal.direction,
        entry: effectiveSignal.levels.entry,
        stopLoss: effectiveSignal.levels.stopLoss,
        tp1: effectiveSignal.levels.tp1,
        tp2: effectiveSignal.levels.tp2,
        tp3: effectiveSignal.levels.tp3,
        riskPerUnit: Math.abs(effectiveSignal.levels.entry - effectiveSignal.levels.stopLoss),
        rewardRisk1: 1.0,
        rewardRisk2: 1.6,
        rewardRisk3: 2.2,
        lots: effectiveSignal.sizing ? effectiveSignal.sizing.lots : null,
        sizing: effectiveSignal.sizing || null,
      }
    : null;

  const usedFactors = effectiveSignal
    ? effectiveSignal.score.components.map((c) => ({
        label: c.label,
        points: c.points,
        maxPoints: c.maxPoints,
        positive: c.maxPoints > 0 ? c.points >= c.maxPoints * 0.6 : c.points >= 0,
      }))
    : [];

  /* Apercu joint par le moteur au refus de score : entree, stop, TP1-3.
     Jamais un ordre, jamais un lot. */
  const potentialLevels =
    !effectiveSignal && potential && decision && decision.snapshot ? decision.snapshot.previewLevels || null : null;

  const session = sessionOf(last.epochSeconds);
  const reasons = decision && decision.reasons ? [...decision.reasons] : [];
  if (smcConflict) {
    reasons.unshift(
      `Lecture smart money contraire : ${smc.opposing} module(s) contre le sens ` +
        `(biais ${String(smc.bias).toLowerCase()}).`,
    );
  }

  return {
    mode,
    direction,
    state: effectiveSignal
      ? STATE.CONFIRME
      : potential || smcConflict
        ? STATE.POTENTIEL
        : STATE.ATTENDRE,
    /* 'risky' : entree possible mais risquee ; 'blocked' : ne pas entrer. */
    potentialTier: effectiveSignal ? null : smcConflict ? 'blocked' : potential ? potential.tier : null,
    riskEntry: Boolean(!effectiveSignal && !smcConflict && potential && potential.tier === 'risky'),
    score: score == null ? null : Math.min(100, Math.max(0, score)),
    factors: usedFactors,
    levels: tradeLevels,
    potentialLevels,
    price: last.close,
    spread,
    atr: atrValue,
    adx: adxValue,
    rsi: rsiValue,
    structure,
    confirmation,
    context: contextReading,
    /* La bougie declencheuse est celle du moteur (M5), pas la derniere bougie
       du mode : sans ca, M5 et M15 n'ont pas la meme cle et le meme signal
       serait journalise deux fois. */
    triggerCandleEpoch: effectiveSignal ? effectiveSignal.triggerCandleEpochSeconds : last.epochSeconds,
    analyzedAtEpoch: nowEpochSeconds,
    reasons,
    executionBlocked: !signal,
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
