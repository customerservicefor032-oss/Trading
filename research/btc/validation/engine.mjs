/**
 * Moteur de validation BTC Trend Breakout v2 — implémentation gelée.
 *
 * Ce fichier applique spec.json à la lettre. Il n'expose aucun paramètre
 * réglable : les constantes sont figées et le script de validation refuse de
 * s'exécuter si l'empreinte de la spécification a changé.
 *
 * Aucune connexion réseau, aucune alerte, aucun ordre.
 */

import { atr, ema } from '../../../GoldSniperPro_Web/js/engine.js';

export const SPEC_CONSTANTS = Object.freeze({
  H4: 14400,
  M15: 900,
  M5: 300,
  directionFast: 50,
  directionSlow: 200,
  breakoutLookback: 20,
  atrPeriod: 14,
  stopAtrMultiple: 1.5,
  tp1R: 2,
  tp2R: 4,
  maxHoldBars: 288,
  maxRiskPercent: 1,
});

export const COSTS = Object.freeze([
  { id: 'S0', label: 'brut, aucun frais', priceCost: 0 },
  { id: 'S1', label: 'spread 3 (référence Deriv observée)', priceCost: 3 },
  { id: 'S2', label: 'spread 10 + slippage 2×2 + commission 5', priceCost: 19 },
  { id: 'S3', label: 'spread 30 + slippage 2×5 + commission 10', priceCost: 50 },
]);

/** Agrégation stricte : une bougie supérieure n'existe que si elle est complète. */
export function aggregate(m5, tf) {
  const buckets = new Map();
  for (const candle of m5) {
    const start = Math.floor(candle.epochSeconds / tf) * tf;
    let bucket = buckets.get(start);
    if (!bucket) {
      bucket = { epochSeconds: start, open: candle.open, high: candle.high, low: candle.low, close: candle.close, count: 0 };
      buckets.set(start, bucket);
    }
    if (candle.high > bucket.high) bucket.high = candle.high;
    if (candle.low < bucket.low) bucket.low = candle.low;
    bucket.close = candle.close;
    bucket.count += 1;
  }
  const expected = tf / SPEC_CONSTANTS.M5;
  return [...buckets.values()].filter((b) => b.count === expected).sort((a, b) => a.epochSeconds - b.epochSeconds);
}

function donchian(candles, lookback) {
  const high = new Array(candles.length).fill(null);
  const low = new Array(candles.length).fill(null);
  for (let i = lookback; i < candles.length; i += 1) {
    let h = -Infinity;
    let l = Infinity;
    for (let j = i - lookback; j < i; j += 1) {
      if (candles[j].high > h) h = candles[j].high;
      if (candles[j].low < l) l = candles[j].low;
    }
    high[i] = h;
    low[i] = l;
  }
  return { high, low };
}

export function prepare(m5) {
  const m15 = aggregate(m5, SPEC_CONSTANTS.M15);
  const h4 = aggregate(m5, SPEC_CONSTANTS.H4);
  return {
    m15,
    h4,
    h4Fast: ema(h4.map((c) => c.close), SPEC_CONSTANTS.directionFast),
    h4Slow: ema(h4.map((c) => c.close), SPEC_CONSTANTS.directionSlow),
    m15Atr: atr(m15, SPEC_CONSTANTS.atrPeriod),
    donchian: donchian(m15, SPEC_CONSTANTS.breakoutLookback),
  };
}

/**
 * Direction H4 : renvoie 'BUY', 'SELL' ou null.
 * Égalité stricte ou indicateur indisponible => aucun signal.
 */
export function h4Direction(prepared, h4Index) {
  if (h4Index < 0 || h4Index >= prepared.h4.length) return null;
  const fast = prepared.h4Fast[h4Index];
  const slow = prepared.h4Slow[h4Index];
  if (!Number.isFinite(fast) || !Number.isFinite(slow)) return null;
  if (fast > slow) return 'BUY';
  if (fast < slow) return 'SELL';
  return null;
}

/**
 * Signal M15 : cassure du Donchian 20, filtrée par la direction H4.
 * L'indice désigne la dernière bougie M15 clôturée.
 */
export function m15Signal(prepared, m15Index, h4Index) {
  if (m15Index < SPEC_CONSTANTS.breakoutLookback) return null;
  const direction = h4Direction(prepared, h4Index);
  if (!direction) return null;

  const atrValue = prepared.m15Atr[m15Index];
  if (!Number.isFinite(atrValue) || atrValue <= 0) return null;

  const close = prepared.m15[m15Index].close;
  const { high, low } = prepared.donchian;
  if (high[m15Index] === null || low[m15Index] === null) return null;

  if (direction === 'BUY' && close > high[m15Index]) {
    return { direction, close, atr: atrValue, stopDistance: SPEC_CONSTANTS.stopAtrMultiple * atrValue };
  }
  if (direction === 'SELL' && close < low[m15Index]) {
    return { direction, close, atr: atrValue, stopDistance: SPEC_CONSTANTS.stopAtrMultiple * atrValue };
  }
  return null;
}

/**
 * Exécution : une entrée uniquement à la clôture d'une bougie M15.
 * @param {object} input
 * @param {Array} input.m5 bougies M5 triées
 * @param {object} input.prepared résultat de prepare()
 * @param {number} input.from borne basse (epoch, incluse)
 * @param {number} input.to borne haute (epoch, incluse)
 */
export function runBacktest({ m5, prepared, from, to }) {
  const { m15, h4 } = prepared;
  const trades = [];
  const audit = { lookAhead: 0, overlap: 0, sameHour: 0, nonM15Entries: 0, signals: 0 };

  let m15Ptr = 0;
  let h4Ptr = 0;
  let open = null;
  let lastExitIndex = -1;
  let lastEntryHour = null;

  for (let i = 0; i < m5.length; i += 1) {
    const t = m5[i].epochSeconds + SPEC_CONSTANTS.M5;

    const before15 = m15Ptr;
    while (m15Ptr < m15.length && m15[m15Ptr].epochSeconds + SPEC_CONSTANTS.M15 <= t) m15Ptr += 1;
    while (h4Ptr < h4.length && h4[h4Ptr].epochSeconds + SPEC_CONSTANTS.H4 <= t) h4Ptr += 1;

    // Une bougie M15 vient de clôturer à cet instant précis.
    const m15JustClosed = m15Ptr > before15;

    // Contrôle anti-look-ahead : la dernière bougie utilisée est bien close.
    if (m15Ptr > 0 && m15[m15Ptr - 1].epochSeconds + SPEC_CONSTANTS.M15 > t) audit.lookAhead += 1;
    if (h4Ptr > 0 && h4[h4Ptr - 1].epochSeconds + SPEC_CONSTANTS.H4 > t) audit.lookAhead += 1;

    if (open) {
      const candle = m5[i];
      const hitStop = open.direction === 'BUY' ? candle.low <= open.stop : candle.high >= open.stop;
      const hitTarget = open.direction === 'BUY' ? candle.high >= open.target : candle.low <= open.target;
      if (hitStop || hitTarget) {
        closeTrade(open, candle, hitStop ? 'STOP' : 'TARGET');
        trades.push(open);
        lastExitIndex = i;
        open = null;
      } else if (i - open.entryIndex >= SPEC_CONSTANTS.maxHoldBars) {
        closeTrade(open, candle, 'EXPIRATION');
        trades.push(open);
        lastExitIndex = i;
        open = null;
      }
    }

    if (t < from || t > to) continue;
    if (!m15JustClosed) continue;
    if (open || i <= lastExitIndex) continue;
    if (m15Ptr < SPEC_CONSTANTS.breakoutLookback + 1 || h4Ptr < SPEC_CONSTANTS.directionSlow + 1) continue;

    const signal = m15Signal(prepared, m15Ptr - 1, h4Ptr - 1);
    if (!signal) continue;
    audit.signals += 1;

    const hour = Math.floor(t / 3600);
    if (hour === lastEntryHour) {
      audit.sameHour += 1;
      continue;
    }

    const entry = signal.close;
    if (Math.abs(entry - m5[i].close) > 1e-9) audit.nonM15Entries += 1;

    open = {
      direction: signal.direction,
      entryIndex: i,
      entryEpoch: t,
      entry,
      stop: signal.direction === 'BUY' ? entry - signal.stopDistance : entry + signal.stopDistance,
      target: signal.direction === 'BUY' ? entry + SPEC_CONSTANTS.tp2R * signal.stopDistance : entry - SPEC_CONSTANTS.tp2R * signal.stopDistance,
      risk: signal.stopDistance,
      atr: signal.atr,
      exitReason: null,
      grossR: null,
      exitEpoch: null,
    };
    lastEntryHour = hour;
  }

  if (open) {
    closeTrade(open, m5.at(-1), 'EXPIRATION');
    trades.push(open);
  }

  for (let k = 1; k < trades.length; k += 1) {
    if (trades[k].entryEpoch < trades[k - 1].exitEpoch) audit.overlap += 1;
  }

  return { trades, audit };
}

function closeTrade(trade, candle, reason) {
  let price;
  if (reason === 'STOP') price = trade.stop;
  else if (reason === 'TARGET') price = trade.target;
  else price = candle.close;
  const move = trade.direction === 'BUY' ? price - trade.entry : trade.entry - price;
  trade.grossR = move / trade.risk;
  trade.exitReason = reason;
  trade.exitEpoch = candle.epochSeconds + SPEC_CONSTANTS.M5;
}

/** Statistiques en R, coûts appliqués en R. */
export function stats(trades, cost) {
  const rs = trades.map((trade) => trade.grossR - cost.priceCost / trade.risk);
  if (!rs.length) {
    return { n: 0, winRate: 0, profitFactor: 0, netR: 0, expectancyR: 0, tStat: 0, maxDrawdownR: 0, worstLosingStreak: 0, avgWinR: 0, avgLossR: 0 };
  }
  const wins = rs.filter((r) => r > 0);
  const losses = rs.filter((r) => r <= 0);
  const grossProfit = wins.reduce((sum, r) => sum + r, 0);
  const grossLoss = Math.abs(losses.reduce((sum, r) => sum + r, 0));
  const mean = rs.reduce((sum, r) => sum + r, 0) / rs.length;
  const sd = Math.sqrt(rs.reduce((sum, r) => sum + (r - mean) ** 2, 0) / (rs.length - 1));

  let equity = 0;
  let peak = 0;
  let drawdown = 0;
  let streak = 0;
  let worstStreak = 0;
  for (const r of rs) {
    equity += r;
    if (equity > peak) peak = equity;
    if (peak - equity > drawdown) drawdown = peak - equity;
    if (r < 0) {
      streak += 1;
      if (streak > worstStreak) worstStreak = streak;
    } else streak = 0;
  }

  return {
    n: rs.length,
    winRate: wins.length / rs.length,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : Infinity,
    netR: equity,
    expectancyR: mean,
    tStat: sd > 0 ? mean / (sd / Math.sqrt(rs.length)) : 0,
    maxDrawdownR: drawdown,
    worstLosingStreak: worstStreak,
    avgWinR: wins.length ? grossProfit / wins.length : 0,
    avgLossR: losses.length ? -grossLoss / losses.length : 0,
  };
}
