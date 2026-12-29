/**
 * Comparaison d'approches BTCUSD — recherche uniquement.
 *
 *   node research/btc/compare.mjs            # fenêtre d'exploration
 *   node research/btc/compare.mjs --holdout  # fenêtre scellée (validation ultérieure)
 *
 * Quatre familles d'entrée, mêmes règles de sortie pour toutes :
 *   stop = 1,5 × ATR, objectif = 2 R, expiration 24 h, une position à la fois.
 * Seule l'entrée change : c'est ce qui rend la comparaison lisible.
 *
 * Aucun paramètre n'est optimisé ici. Les seuils sont fixés a priori.
 */

import { gzipSync, gunzipSync } from 'node:zlib';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { atr, ema, rsi } from '../../GoldSniperPro_Web/js/engine.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATA = join(ROOT, 'research', 'btc', 'data', 'bitstamp-m5.json.gz');
const OUT = join(ROOT, 'research', 'btc', 'report');

const M5 = 300;
const M15 = 900;
const H1 = 3600;
const H4 = 14400;
const MAX_BARS = 288;
const SPLIT = 0.6;
const HOLD = process.argv.includes('--holdout');

/* ------------------------------------------------------------------ */
/* Données                                                             */
/* ------------------------------------------------------------------ */

function load() {
  const rows = JSON.parse(gunzipSync(readFileSync(DATA)).toString());
  return rows.map(([e, o, h, l, c]) => ({ epochSeconds: e, open: o, high: h, low: l, close: c }));
}

function aggregate(m5, tf) {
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
  const expected = tf / M5;
  return [...buckets.values()].filter((b) => b.count === expected).sort((a, b) => a.epochSeconds - b.epochSeconds);
}

/* ------------------------------------------------------------------ */
/* Indicateurs précalculés                                             */
/* ------------------------------------------------------------------ */

function bollinger(closes, period = 20, mult = 2) {
  const upper = new Array(closes.length).fill(null);
  const lower = new Array(closes.length).fill(null);
  const width = new Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i += 1) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j += 1) sum += closes[j];
    const mean = sum / period;
    let variance = 0;
    for (let j = i - period + 1; j <= i; j += 1) variance += (closes[j] - mean) ** 2;
    const sd = Math.sqrt(variance / period);
    upper[i] = mean + mult * sd;
    lower[i] = mean - mult * sd;
    width[i] = mean > 0 ? (2 * mult * sd) / mean : null;
  }
  return { upper, lower, width };
}

function rollingExtremes(candles, period) {
  const high = new Array(candles.length).fill(null);
  const low = new Array(candles.length).fill(null);
  for (let i = period; i < candles.length; i += 1) {
    let h = -Infinity;
    let l = Infinity;
    for (let j = i - period; j < i; j += 1) {
      if (candles[j].high > h) h = candles[j].high;
      if (candles[j].low < l) l = candles[j].low;
    }
    high[i] = h;
    low[i] = l;
  }
  return { high, low };
}

function percentileRank(values, index, lookback) {
  const current = values[index];
  if (!Number.isFinite(current)) return null;
  let count = 0;
  let total = 0;
  for (let j = Math.max(0, index - lookback); j < index; j += 1) {
    if (Number.isFinite(values[j])) {
      total += 1;
      if (values[j] <= current) count += 1;
    }
  }
  return total < 20 ? null : count / total;
}

function prepare(m5, m15, h1, h4) {
  const closes = (series) => series.map((c) => c.close);
  const m5c = closes(m5);
  const m15c = closes(m15);
  const h1c = closes(h1);
  const h4c = closes(h4);

  return {
    m5: { atr: atr(m5, 14), rsi: rsi(m5c, 14), ema20: ema(m5c, 20) },
    m15: {
      atr: atr(m15, 14),
      rsi: rsi(m15c, 14),
      ema20: ema(m15c, 20),
      ema50: ema(m15c, 50),
      bb: bollinger(m15c, 20, 2),
      donchian: rollingExtremes(m15, 20),
    },
    h1: { ema20: ema(h1c, 20), ema50: ema(h1c, 50), atr: atr(h1, 14) },
    h4: { ema50: ema(h4c, 50), ema200: ema(h4c, 200), atr: atr(h4, 14) },
  };
}

/* ------------------------------------------------------------------ */
/* Approches — chaque fonction renvoie { direction, stopDistance } ou null */
/* ------------------------------------------------------------------ */

/**
 * A. EMA Trend Pullback — H4 direction, H1 confirmation, M5 déclenchement.
 * Reprend l'architecture proposée (H4 → H1 → M15 → M5) sans le bloc M15.
 */
function approachEmaPullback(ctx) {
  const { i, m5, h1i, h4i, ind } = ctx;
  const h4 = ind.h4;
  const h1 = ind.h1;
  const m5i = ind.m5;

  if (h4i < 210 || h1i < 60 || i < 60) return null;

  const bias = h4.ema50[h4i] > h4.ema200[h4i] ? 'BUY' : h4.ema50[h4i] < h4.ema200[h4i] ? 'SELL' : null;
  if (!bias) return null;

  const h1Up = h1.ema20[h1i] > h1.ema50[h1i];
  const h1Down = h1.ema20[h1i] < h1.ema50[h1i];
  if (bias === 'BUY' && !h1Up) return null;
  if (bias === 'SELL' && !h1Down) return null;

  const atrValue = m5i.atr[i];
  if (!Number.isFinite(atrValue) || atrValue <= 0) return null;

  const close = m5[i].close;
  const previous = m5[i - 1];
  const ema20 = m5i.ema20[i];
  if (!Number.isFinite(ema20)) return null;

  // Repli récent vers l'EMA20 M5, puis reprise.
  let touched = false;
  for (let j = i - 6; j < i; j += 1) {
    if (bias === 'BUY' && m5[j].low <= ema20) touched = true;
    if (bias === 'SELL' && m5[j].high >= ema20) touched = true;
  }
  if (!touched) return null;

  const momentum = bias === 'BUY' ? close > previous.high && m5i.rsi[i] > 52 : close < previous.low && m5i.rsi[i] < 48;
  if (!momentum) return null;

  return { direction: bias, stopDistance: 1.5 * atrValue };
}

/**
 * B. Donchian Breakout — cassure du plus haut/plus bas de 20 bougies M15,
 * filtrée par la direction H4.
 */
function approachDonchian(ctx) {
  const { m15i, h4i, ind, m15 } = ctx;
  if (h4i < 210 || m15i < 25) return null;

  const h4 = ind.h4;
  const bias = h4.ema50[h4i] > h4.ema200[h4i] ? 'BUY' : h4.ema50[h4i] < h4.ema200[h4i] ? 'SELL' : null;
  if (!bias) return null;

  const atrValue = ind.m15.atr[m15i];
  if (!Number.isFinite(atrValue) || atrValue <= 0) return null;

  const { high, low } = ind.m15.donchian;
  if (high[m15i] === null) return null;

  const close = m15[m15i].close;
  if (bias === 'BUY' && close > high[m15i]) return { direction: 'BUY', stopDistance: 1.5 * atrValue };
  if (bias === 'SELL' && close < low[m15i]) return { direction: 'SELL', stopDistance: 1.5 * atrValue };
  return null;
}

/**
 * C. Range Breakout + Retest — compression sur 30 bougies M15, cassure,
 * puis retour sur le niveau dans les 8 bougies suivantes.
 */
function approachRangeRetest(ctx) {
  const { m15i, h4i, ind, m15 } = ctx;
  if (h4i < 210 || m15i < 45) return null;

  const h4 = ind.h4;
  const bias = h4.ema50[h4i] > h4.ema200[h4i] ? 'BUY' : h4.ema50[h4i] < h4.ema200[h4i] ? 'SELL' : null;
  if (!bias) return null;

  const atrValue = ind.m15.atr[m15i];
  if (!Number.isFinite(atrValue) || atrValue <= 0) return null;

  const buffer = 0.1 * atrValue;
  const zone = 0.25 * atrValue;

  // Cassure récente : la bougie de cassure est antérieure, le retest est constaté ici.
  for (let k = m15i - 8; k <= m15i - 1; k += 1) {
    if (k < 32) continue;
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = k - 30; j < k; j += 1) {
      if (m15[j].high > hi) hi = m15[j].high;
      if (m15[j].low < lo) lo = m15[j].low;
    }
    if (hi - lo > 2.5 * atrValue) continue; // pas de compression : on ignore

    if (bias === 'BUY' && m15[k].close > hi + buffer) {
      for (let j = k + 1; j <= m15i; j += 1) {
        if (m15[j].low <= hi + zone && m15[j].close > hi) {
          return { direction: 'BUY', stopDistance: 1.5 * atrValue };
        }
      }
    }
    if (bias === 'SELL' && m15[k].close < lo - buffer) {
      for (let j = k + 1; j <= m15i; j += 1) {
        if (m15[j].high >= lo - zone && m15[j].close < lo) {
          return { direction: 'SELL', stopDistance: 1.5 * atrValue };
        }
      }
    }
  }
  return null;
}

/**
 * D. Bollinger Squeeze — largeur des bandes dans le décile bas, puis
 * expansion hors bande.
 */
function approachSqueeze(ctx) {
  const { m15i, h4i, ind, m15 } = ctx;
  if (h4i < 210 || m15i < 120) return null;

  const h4 = ind.h4;
  const bias = h4.ema50[h4i] > h4.ema200[h4i] ? 'BUY' : h4.ema50[h4i] < h4.ema200[h4i] ? 'SELL' : null;
  if (!bias) return null;

  const atrValue = ind.m15.atr[m15i];
  if (!Number.isFinite(atrValue) || atrValue <= 0) return null;

  const rank = percentileRank(ind.m15.bb.width, m15i, 100);
  if (rank === null || rank > 0.25) return null;

  const close = m15[m15i].close;
  if (bias === 'BUY' && close > ind.m15.bb.upper[m15i]) return { direction: 'BUY', stopDistance: 1.5 * atrValue };
  if (bias === 'SELL' && close < ind.m15.bb.lower[m15i]) return { direction: 'SELL', stopDistance: 1.5 * atrValue };
  return null;
}

const APPROACHES = [
  { id: 'A', name: 'EMA Trend Pullback (H4/H1/M5)', fn: approachEmaPullback },
  { id: 'B', name: 'Donchian Breakout (M15, filtre H4)', fn: approachDonchian },
  { id: 'C', name: 'Range Breakout + Retest (M15)', fn: approachRangeRetest },
  { id: 'D', name: 'Bollinger Squeeze (M15)', fn: approachSqueeze },
];

/* ------------------------------------------------------------------ */
/* Simulation                                                          */
/* ------------------------------------------------------------------ */

function simulate(m5, m15, h1, h4, approach, from, to, policy = { tpR: 2, breakevenAtR: null, trailAtr: null }) {
  const ind = prepare(m5, m15, h1, h4);
  const trades = [];
  let m15Ptr = 0;
  let h1Ptr = 0;
  let h4Ptr = 0;
  let open = null;
  let lastExit = -1;
  let lastHour = null;
  let signals = 0;

  for (let i = 0; i < m5.length; i += 1) {
    const t = m5[i].epochSeconds + M5;
    while (m15Ptr < m15.length && m15[m15Ptr].epochSeconds + M15 <= t) m15Ptr += 1;
    while (h1Ptr < h1.length && h1[h1Ptr].epochSeconds + H1 <= t) h1Ptr += 1;
    while (h4Ptr < h4.length && h4[h4Ptr].epochSeconds + H4 <= t) h4Ptr += 1;

    if (open) {
      const candle = m5[i];

      // Gestion du stop : mise à l'équilibre puis suivi.
      if (policy.breakevenAtR !== null) {
        const favorable = open.direction === 'BUY' ? candle.high - open.entry : open.entry - candle.low;
        if (favorable >= policy.breakevenAtR * open.risk) {
          open.stop = open.direction === 'BUY' ? Math.max(open.stop, open.entry) : Math.min(open.stop, open.entry);
        }
      }
      if (policy.trailAtr !== null) {
        const trail = policy.trailAtr * open.risk / 1.5;
        if (open.direction === 'BUY') open.stop = Math.max(open.stop, candle.high - trail);
        else open.stop = Math.min(open.stop, candle.low + trail);
      }

      const hitStop = open.direction === 'BUY' ? candle.low <= open.stop : candle.high >= open.stop;
      const hitTarget = policy.tpR !== null && (open.direction === 'BUY' ? candle.high >= open.target : candle.low <= open.target);
      if (hitStop || hitTarget) {
        closeTrade(open, candle, hitStop ? 'STOP' : 'TARGET');
        trades.push(open);
        lastExit = i;
        open = null;
      } else if (i - open.entryIndex >= MAX_BARS) {
        closeTrade(open, candle, 'TIMEOUT');
        trades.push(open);
        lastExit = i;
        open = null;
      }
    }

    if (t < from || t > to) continue;
    if (open || i <= lastExit) continue;
    if (m15Ptr < 45 || h4Ptr < 220) continue;

    const signal = approach.fn({ i, m5, m15, m15i: m15Ptr - 1, h1i: h1Ptr - 1, h4i: h4Ptr - 1, ind });
    if (!signal) continue;
    signals += 1;

    const hour = Math.floor(t / H1);
    if (hour === lastHour) continue;
    lastHour = hour;

    const entry = m5[i].close;
    const stop = signal.direction === 'BUY' ? entry - signal.stopDistance : entry + signal.stopDistance;
    const tpR = policy.tpR ?? 2;
    const target = signal.direction === 'BUY' ? entry + tpR * signal.stopDistance : entry - tpR * signal.stopDistance;
    open = {
      direction: signal.direction,
      entryIndex: i,
      entryEpoch: t,
      entry,
      stop,
      target,
      risk: signal.stopDistance,
      exitReason: null,
      grossR: null,
      exitEpoch: null,
    };
  }

  if (open) {
    closeTrade(open, m5.at(-1), 'TIMEOUT');
    trades.push(open);
  }
  return { trades, signals };
}

function closeTrade(trade, candle, reason) {
  let price;
  if (reason === 'STOP') price = trade.stop;
  else if (reason === 'TARGET') price = trade.target;
  else price = candle.close;
  const move = trade.direction === 'BUY' ? price - trade.entry : trade.entry - price;
  trade.grossR = move / trade.risk;
  trade.exitReason = reason;
  trade.exitEpoch = candle.epochSeconds + M5;
}

/* ------------------------------------------------------------------ */
/* Métriques                                                           */
/* ------------------------------------------------------------------ */

const COSTS = [
  { id: 'brut', spread: 0, slippage: 0, commission: 0 },
  { id: 'S1', spread: 3, slippage: 0, commission: 0 },
  { id: 'S2', spread: 10, slippage: 2, commission: 5 },
];

function stats(trades, cost) {
  const rs = trades.map((t) => t.grossR - (cost.spread + 2 * cost.slippage + cost.commission) / t.risk);
  if (!rs.length) {
    return { n: 0, winRate: 0, pf: 0, netR: 0, meanR: 0, tStat: 0, maxDD: 0, worstStreak: 0, avgWin: 0, avgLoss: 0 };
  }
  const wins = rs.filter((r) => r > 0);
  const losses = rs.filter((r) => r <= 0);
  const gp = wins.reduce((a, b) => a + b, 0);
  const gl = Math.abs(losses.reduce((a, b) => a + b, 0));
  const mean = rs.reduce((a, b) => a + b, 0) / rs.length;
  const sd = Math.sqrt(rs.reduce((a, r) => a + (r - mean) ** 2, 0) / (rs.length - 1));
  let equity = 0;
  let peak = 0;
  let dd = 0;
  let streak = 0;
  let worstStreak = 0;
  for (const r of rs) {
    equity += r;
    if (equity > peak) peak = equity;
    if (peak - equity > dd) dd = peak - equity;
    if (r < 0) { streak += 1; if (streak > worstStreak) worstStreak = streak; } else streak = 0;
  }
  return {
    n: rs.length,
    winRate: wins.length / rs.length,
    pf: gl > 0 ? gp / gl : Infinity,
    netR: equity,
    meanR: mean,
    tStat: sd > 0 ? mean / (sd / Math.sqrt(rs.length)) : 0,
    maxDD: dd,
    worstStreak,
    avgWin: wins.length ? gp / wins.length : 0,
    avgLoss: losses.length ? -gl / losses.length : 0,
  };
}

/* ------------------------------------------------------------------ */
/* Exécution                                                           */
/* ------------------------------------------------------------------ */

export { load, aggregate, prepare, APPROACHES, simulate, stats, COSTS };

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
const m5 = load();
const m15 = aggregate(m5, M15);
const h1 = aggregate(m5, H1);
const h4 = aggregate(m5, H4);

const startEpoch = m5[0].epochSeconds;
const endEpoch = m5.at(-1).epochSeconds;
const splitEpoch = startEpoch + Math.floor((endEpoch - startEpoch) * SPLIT);

const from = HOLD ? splitEpoch : startEpoch;
const to = HOLD ? endEpoch : splitEpoch;

const hash = createHash('sha256').update(JSON.stringify(m5.map((c) => c.epochSeconds))).digest('hex');

console.log('=== COMPARAISON D’APPROCHES BTCUSD ===');
console.log(`source : Bitstamp BTC/USD M5 (référence de recherche, pas Weltrade)`);
console.log(`bougies M5 : ${m5.length} · M15 ${m15.length} · H1 ${h1.length} · H4 ${h4.length}`);
console.log(`période totale : ${new Date(startEpoch * 1000).toISOString().slice(0, 10)} → ${new Date(endEpoch * 1000).toISOString().slice(0, 10)}`);
console.log(`fenêtre évaluée : ${new Date(from * 1000).toISOString().slice(0, 10)} → ${new Date(to * 1000).toISOString().slice(0, 10)} (${HOLD ? 'SCELLÉE' : 'EXPLORATION'})`);
console.log(`empreinte : ${hash.slice(0, 16)}…`);
console.log('');

const results = {};
for (const approach of APPROACHES) {
  const { trades, signals } = simulate(m5, m15, h1, h4, approach, from, to);
  results[approach.id] = {
    name: approach.name,
    signals,
    trades: trades.map((t) => ({ e: t.entryEpoch, d: t.direction, r: Number(t.grossR.toFixed(4)), x: t.exitReason })),
    stats: {},
  };
  for (const cost of COSTS) results[approach.id].stats[cost.id] = stats(trades, cost);

  const brut = results[approach.id].stats.brut;
  const s1 = results[approach.id].stats.S1;
  const s2 = results[approach.id].stats.S2;
  console.log(
    `${approach.id}. ${approach.name}\n` +
      `   ${brut.n} trades · réussite ${(brut.winRate * 100).toFixed(1)} % · PF ${Number.isFinite(brut.pf) ? brut.pf.toFixed(2) : '∞'} · ` +
      `brut ${brut.netR.toFixed(1)} R · S1 ${s1.netR.toFixed(1)} R · S2 ${s2.netR.toFixed(1)} R · ` +
      `DD ${brut.maxDD.toFixed(1)} R · t ${brut.tStat.toFixed(2)}`,
  );
}

mkdirSync(OUT, { recursive: true });
writeFileSync(
  join(OUT, HOLD ? 'compare-holdout.json' : 'compare-exploration.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), hash, from, to, holdout: HOLD, results }, null, 2),
);
console.log(`\nrapport : research/btc/report/${HOLD ? 'compare-holdout' : 'compare-exploration'}.json`);
}
