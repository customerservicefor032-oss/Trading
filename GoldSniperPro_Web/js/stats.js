/**
 * Rejeu du moteur sur l'historique, gestion de position et lecture de session.
 *
 * Le rejeu répond à une seule question : si on avait suivi tous les signaux
 * confirmés des dernières heures, qu'est-ce que ça aurait donné ?
 * Il est volontairement pessimiste — quand le stop et l'objectif tombent dans la
 * même bougie, on compte la perte, parce qu'on ne sait pas l'ordre réel.
 */

import { MODES, STATE, analyze, prepareInputs, closedOnly } from './analysis.js';
import { rsi } from './engine.js';

const M5 = 300;
const M15 = 900;

export const SESSIONS = {
  ASIE: 'Asie',
  LONDRES: 'Londres',
  NEWYORK: 'New York',
  FERME: 'Fermé',
};

export function sessionOf(epochSeconds) {
  const date = new Date(epochSeconds * 1000);
  const day = date.getUTCDay();
  const hour = date.getUTCHours();
  if (day === 6) return SESSIONS.FERME;
  if (day === 0 && hour < 22) return SESSIONS.FERME;
  if (day === 5 && hour >= 21) return SESSIONS.FERME;
  if (hour >= 22 || hour < 7) return SESSIONS.ASIE;
  if (hour < 12) return SESSIONS.LONDRES;
  return SESSIONS.NEWYORK;
}

/** Plus bas / plus hauts locaux, pour comparer deux sommets du prix. */
function swings(candles, span = 2) {
  const lows = [];
  const highs = [];
  for (let i = span; i < candles.length - span; i += 1) {
    let isLow = true;
    let isHigh = true;
    for (let k = 1; k <= span; k += 1) {
      if (candles[i].low > candles[i - k].low || candles[i].low > candles[i + k].low) isLow = false;
      if (candles[i].high < candles[i - k].high || candles[i].high < candles[i + k].high) isHigh = false;
    }
    if (isLow) lows.push(i);
    if (isHigh) highs.push(i);
  }
  return { lows, highs };
}

/**
 * Divergence RSI : le prix fait un nouvel extrême, le RSI n'en fait pas.
 * Renvoie 'HAUSSIERE', 'BAISSIERE' ou null.
 */
export function rsiDivergence(candles, rsiSeries, span = 2) {
  if (!candles.length || !rsiSeries || rsiSeries.length !== candles.length) return null;
  const { lows, highs } = swings(candles, span);
  if (lows.length >= 2) {
    const [a, b] = lows.slice(-2);
    if (candles[b].low < candles[a].low && rsiSeries[b] > rsiSeries[a] && rsiSeries[a] != null && rsiSeries[b] != null) {
      return 'HAUSSIERE';
    }
  }
  if (highs.length >= 2) {
    const [a, b] = highs.slice(-2);
    if (candles[b].high > candles[a].high && rsiSeries[b] < rsiSeries[a] && rsiSeries[a] != null && rsiSeries[b] != null) {
      return 'BAISSIERE';
    }
  }
  return null;
}

/** Divergence RSI calculée directement sur une liste de bougies. */
export function divergenceFor(candles, period = 14, lookback = 60) {
  if (!candles || candles.length < period + 5) return null;
  const slice = candles.slice(-lookback);
  return rsiDivergence(slice, rsi(slice.map((c) => c.close), period));
}

/**
 * Suivi d'un signal déjà émis : le TP1 a-t-il été touché, faut-il déplacer
 * le stop à l'entrée, où en est-on en R ?
 */
export function manageSignal(signal, candles) {
  if (!signal?.levels) return null;
  const levels = signal.levels;
  const entry = levels.entry ?? (levels.entryLow + levels.entryHigh) / 2;
  const { stopLoss, tp1, tp2, tp3 } = levels;
  const sell = signal.direction === 'SELL';
  const risk = Math.abs(entry - stopLoss);
  if (!risk) return null;

  let tp1Hit = false;
  let tp2Hit = false;
  let tp3Hit = false;
  let stopHit = false;
  let extreme = entry;

  for (const candle of candles) {
    const withTrend = sell ? candle.low : candle.high;
    extreme = sell ? Math.min(extreme, withTrend) : Math.max(extreme, withTrend);

    const stopNow = tp1Hit ? entry : stopLoss;
    const stopTouched = sell ? candle.high >= stopNow : candle.low <= stopNow;
    const tp1Touched = sell ? candle.low <= tp1 : candle.high >= tp1;
    const tp2Touched = sell ? candle.low <= tp2 : candle.high >= tp2;
    const tp3Touched = sell ? candle.low <= tp3 : candle.high >= tp3;

    if (!tp1Hit && stopTouched) {
      stopHit = true;
      break;
    }
    if (tp1Touched) tp1Hit = true;
    if (tp2Touched) tp2Hit = true;
    if (tp3Touched) tp3Hit = true;
    if (tp1Hit && stopTouched) {
      stopHit = true;
      break;
    }
  }

  let resultR = 0;
  if (stopHit) resultR = tp1Hit ? 1 : -1;
  else if (tp3Hit) resultR = 2;
  else if (tp2Hit) resultR = 1.5;
  else if (tp1Hit) resultR = 1;

  return {
    tp1Hit,
    tp2Hit,
    tp3Hit,
    stopHit,
    resultR,
    stopAtEntry: tp1Hit && !stopHit,
    extreme,
    progressR: Math.abs(extreme - entry) / risk,
  };
}

/**
 * Rejoue le moteur bougie par bougie et mesure ce que chaque signal aurait donné.
 */
export function replay({
  modeKey,
  m5,
  m15,
  limit = 240,
  horizon = 12,
  capitalUsd = 50,
  riskPercent = 0.5,
  spreadUsd = 0.6,
  settings = undefined,
}) {
  const mode = MODES[modeKey];
  const step = mode.entrySeconds === M15 ? 3 : 1;
  const start = Math.max(60, m5.length - limit * step);
  const trades = [];

  for (let i = start; i < m5.length - horizon - 1; i += step) {
    const nowEpochSeconds = m5[i].epochSeconds + M5;
    const prepared = prepareInputs(modeKey, m5.slice(0, i + 1), m15, nowEpochSeconds);
    const snapshot = analyze({
      modeKey,
      entryCandles: prepared.entry,
      confirmCandles: prepared.confirm,
      contextCandles: prepared.context,
      bid: m5[i].close - spreadUsd / 2,
      ask: m5[i].close + spreadUsd / 2,
      nowEpochSeconds,
      quoteAgeSeconds: 0,
      capitalUsd,
      riskPercent,
      settings,
    });
    if (snapshot.state !== STATE.CONFIRME || !snapshot.levels) continue;

    const forward = m5.slice(i + 1, i + 1 + horizon);
    const managed = manageSignal(
      { direction: snapshot.direction, levels: snapshot.levels },
      forward,
    );
    if (!managed) continue;
    trades.push({
      epochSeconds: m5[i].epochSeconds,
      direction: snapshot.direction,
      score: snapshot.score,
      session: sessionOf(m5[i].epochSeconds),
      resultR: managed.resultR,
      resolved: managed.tp1Hit || managed.stopHit,
      lots: snapshot.levels.lots,
    });
  }

  return summarize(trades);
}

export function summarize(trades) {
  const closed = trades.filter((t) => t.resolved);
  const wins = closed.filter((t) => t.resultR > 0);
  const losses = closed.filter((t) => t.resultR < 0);
  const totalR = closed.reduce((sum, t) => sum + t.resultR, 0);
  const grossWin = wins.reduce((sum, t) => sum + t.resultR, 0);
  const grossLoss = Math.abs(losses.reduce((sum, t) => sum + t.resultR, 0));

  let peak = 0;
  let equity = 0;
  let maxDrawdown = 0;
  let streak = 0;
  let worstStreak = 0;
  for (const trade of closed) {
    equity += trade.resultR;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.min(maxDrawdown, equity - peak);
    streak = trade.resultR < 0 ? streak + 1 : 0;
    worstStreak = Math.max(worstStreak, streak);
  }

  const bySession = {};
  for (const trade of closed) {
    const bucket = (bySession[trade.session] ||= { trades: 0, wins: 0, totalR: 0 });
    bucket.trades += 1;
    if (trade.resultR > 0) bucket.wins += 1;
    bucket.totalR += trade.resultR;
  }

  return {
    signals: trades.length,
    closed: closed.length,
    pending: trades.length - closed.length,
    wins: wins.length,
    losses: losses.length,
    winRate: closed.length ? (wins.length / closed.length) * 100 : 0,
    totalR,
    expectancyR: closed.length ? totalR / closed.length : 0,
    profitFactor: grossLoss ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
    maxDrawdownR: maxDrawdown,
    worstStreak,
    bySession,
    trades,
  };
}
