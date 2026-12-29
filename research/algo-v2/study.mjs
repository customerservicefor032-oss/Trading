/**
 * Algo V2 — étude entrées × sorties.
 *
 * Hypothèse testée : les échecs précédents venaient de l'objectif fixe à 2 R,
 * qui tronque la queue droite. On croise donc plusieurs entrées avec
 * plusieurs structures de sortie, dont un suiveur de tendance sans objectif.
 *
 *   node research/algo-v2/study.mjs
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { aggregate } from '../../GoldSniperPro_Web/js/analysis.js';
import { atr, ema } from '../../GoldSniperPro_Web/js/engine.js';

const load = (p) => JSON.parse(gunzipSync(readFileSync(p)).toString())
  .map(([e, o, h, l, c]) => ({ epochSeconds: e, open: o, high: h, low: l, close: c }));

const STOP_ATR = 1.5;
const TRAIL_ATR = 3.0;
const HOLD = 96;

function rsi(closes, period = 14) {
  const out = new Array(closes.length).fill(NaN);
  let gain = 0, loss = 0;
  for (let i = 1; i < closes.length; i += 1) {
    const d = closes[i] - closes[i - 1];
    const g = Math.max(0, d), l = Math.max(0, -d);
    if (i <= period) { gain += g; loss += l; if (i === period) { gain /= period; loss /= period; out[i] = 100 - 100 / (1 + gain / (loss || 1e-12)); } continue; }
    gain = (gain * (period - 1) + g) / period;
    loss = (loss * (period - 1) + l) / period;
    out[i] = 100 - 100 / (1 + gain / (loss || 1e-12));
  }
  return out;
}

function donchian(candles, period = 20) {
  const hi = new Array(candles.length).fill(NaN);
  const lo = new Array(candles.length).fill(NaN);
  for (let i = period; i < candles.length; i += 1) {
    let h = -Infinity, l = Infinity;
    for (let k = i - period; k < i; k += 1) { h = Math.max(h, candles[k].high); l = Math.min(l, candles[k].low); }
    hi[i] = h; lo[i] = l;
  }
  return { hi, lo };
}

function alignTrend(higher, higherTf, entry, entryTf, fast, slow) {
  const f = ema(higher.map((c) => c.close), fast);
  const s = ema(higher.map((c) => c.close), slow);
  const out = new Int8Array(entry.length);
  let p = -1;
  for (let i = 0; i < entry.length; i += 1) {
    const t = entry[i].epochSeconds + entryTf;
    while (p + 1 < higher.length && higher[p + 1].epochSeconds + higherTf <= t) p += 1;
    out[i] = p < 0 || !Number.isFinite(f[p]) || !Number.isFinite(s[p]) ? 0 : (f[p] > s[p] ? 1 : -1);
  }
  return out;
}

function build(candles, tf, ctx) {
  const closes = candles.map((c) => c.close);
  return {
    candles, tf,
    atr: atr(candles, 14),
    ema21: ema(closes, 21),
    rsi: rsi(closes),
    don: donchian(candles, 20),
    h4: alignTrend(ctx.h4, 14400, candles, tf, 50, 200),
    h1: alignTrend(ctx.h1, 3600, candles, tf, 21, 50),
  };
}

function signal(entry, s, i) {
  const c = s.candles[i], a = s.atr[i];
  if (!Number.isFinite(a) || a <= 0) return 0;
  if (entry === 'TREND_PULLBACK') {
    if (s.h4[i] === 1 && s.h1[i] === 1 && c.low <= s.ema21[i] && c.close > s.ema21[i] && c.close > c.open) return 1;
    if (s.h4[i] === -1 && s.h1[i] === -1 && c.high >= s.ema21[i] && c.close < s.ema21[i] && c.close < c.open) return -1;
  }
  if (entry === 'DONCHIAN') {
    if (Number.isFinite(s.don.hi[i - 1]) && c.close > s.don.hi[i - 1]) return 1;
    if (Number.isFinite(s.don.lo[i - 1]) && c.close < s.don.lo[i - 1]) return -1;
  }
  if (entry === 'RSI_REV') {
    if (s.rsi[i - 1] < 30 && s.rsi[i] > s.rsi[i - 1]) return 1;
    if (s.rsi[i - 1] > 70 && s.rsi[i] < s.rsi[i - 1]) return -1;
  }
  return 0;
}

function simulate(s, entry, exitMode, from, to, dir) {
  const trades = [];
  let open = null, lastExit = -1;
  for (let i = 260; i < s.candles.length; i += 1) {
    const epoch = s.candles[i].epochSeconds;
    if (open && epoch >= to) {
      // Clôture à la dernière bougie de LA PÉRIODE, jamais de la série entière.
      const last = s.candles[i - 1];
      open.exit = last.close; open.reason = 'FIN_PERIODE';
      open.grossR = ((dir === 1 ? open.exit - open.entry : open.entry - open.exit)) / open.risk;
      trades.push(open); open = null; break;
    }
    if (open) {
      const c = s.candles[i];
      const stopHit = dir === 1 ? c.low <= open.stop : c.high >= open.stop;
      const targetHit = open.target !== null && (dir === 1 ? c.high >= open.target : c.low <= open.target);
      const timedOut = i - open.index >= (exitMode === 'TIME48' ? 48 : HOLD);
      if (stopHit) { open.exit = open.stop; open.reason = 'STOP'; }
      else if (targetHit) { open.exit = open.target; open.reason = 'TARGET'; }
      else if (timedOut) { open.exit = c.close; open.reason = 'TEMPS'; }
      if (open.exit !== null) {
        open.grossR = ((dir === 1 ? open.exit - open.entry : open.entry - open.exit)) / open.risk;
        trades.push(open); lastExit = i; open = null;
      } else if (exitMode === 'TRAIL') {
        open.extreme = dir === 1 ? Math.max(open.extreme, c.high) : Math.min(open.extreme, c.low);
        const trail = open.extreme - dir * TRAIL_ATR * s.atr[i];
        if ((dir === 1 && trail > open.stop) || (dir === -1 && trail < open.stop)) open.stop = trail;
      }
      continue;
    }
    if (i <= lastExit) continue;
    if (epoch < from) continue;
    const d = signal(entry, s, i);
    if (d !== dir) continue;
    const a = s.atr[i];
    const risk = STOP_ATR * a;
    const entryPrice = s.candles[i].close;
    open = {
      index: i, entry: entryPrice, risk,
      stop: entryPrice - dir * risk,
      target: exitMode === 'TP2R' ? entryPrice + dir * 2 * risk
        : exitMode === 'TP4R' ? entryPrice + dir * 4 * risk : null,
      extreme: entryPrice, exit: null, reason: null,
    };
  }
  if (open) {
    const c = s.candles.at(-1);
    open.exit = c.close; open.reason = 'FIN';
    open.grossR = ((dir === 1 ? open.exit - open.entry : open.entry - open.exit)) / open.risk;
    trades.push(open);
  }
  return trades;
}

const stats = (rs) => {
  if (!rs.length) return { n: 0 };
  const w = rs.filter((r) => r > 0), l = rs.filter((r) => r <= 0);
  const gp = w.reduce((a, b) => a + b, 0), gl = Math.abs(l.reduce((a, b) => a + b, 0));
  const m = rs.reduce((a, b) => a + b, 0) / rs.length;
  const sd = Math.sqrt(rs.reduce((a, b) => a + (b - m) ** 2, 0) / (rs.length - 1));
  let eq = 0, peak = 0, dd = 0, st = 0, worst = 0;
  for (const r of rs) { eq += r; if (eq > peak) peak = eq; if (peak - eq > dd) dd = peak - eq; if (r < 0) { st += 1; worst = Math.max(worst, st); } else st = 0; }
  return { n: rs.length, win: w.length / rs.length, pf: gl > 0 ? gp / gl : Infinity, net: eq, exp: m, t: sd > 0 ? m / (sd / Math.sqrt(rs.length)) : 0, dd, worst };
};

const netR = (trades, cost, dir) => trades.map((t) => t.grossR - cost / t.risk);

function run(label, candles, tf, ctx, split) {
  const s = build(candles, tf, ctx);
  const from = candles[0].epochSeconds, to = candles.at(-1).epochSeconds + tf;
  const span = to - from;
  const periods = split ? { dev: [from, from + 0.4 * span], val: [from + 0.4 * span, from + 0.7 * span], test: [from + 0.7 * span, to] } : { tout: [from, to] };
  const entries = ['TREND_PULLBACK', 'DONCHIAN', 'RSI_REV'];
  const exits = ['TP2R', 'TP4R', 'TRAIL', 'TIME48'];
  const rows = [];
  for (const entry of entries) {
    for (const exitMode of exits) {
      for (const dir of [1, -1]) {
        const per = {};
        for (const [name, [a, b]] of Object.entries(periods)) {
          per[name] = stats(netR(simulate(s, entry, exitMode, a, b, dir), 1.0, dir));
        }
        rows.push({ entry, exitMode, dir: dir === 1 ? 'BUY' : 'SELL', per });
      }
    }
  }
  return { label, from: new Date(from * 1000).toISOString(), to: new Date(to * 1000).toISOString(), periods, rows };
}

function placebo(candles, tf, count, seed) {
  const s = build(candles, tf, { h4: aggregate(candles, tf, 14400), h1: aggregate(candles, tf, 3600) });
  let st = seed;
  const rand = () => { st = (st + 0x6d2b79f5) | 0; let t = Math.imul(st ^ (st >>> 15), 1 | st); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out = { BUY: [], SELL: [] };
  for (let k = 0; k < count; k += 1) {
    const i = 300 + Math.floor(rand() * (candles.length - 400));
    const dir = rand() < 0.5 ? 1 : -1;
    const a = s.atr[i];
    if (!Number.isFinite(a) || a <= 0) continue;
    const risk = STOP_ATR * a, entryPrice = candles[i].close;
    const stop = entryPrice - dir * risk, target = entryPrice + dir * 2 * risk;
    let r = null;
    for (let j = i + 1; j <= Math.min(i + HOLD, candles.length - 1); j += 1) {
      if (dir === 1 ? candles[j].low <= stop : candles[j].high >= stop) { r = -1; break; }
      if (dir === 1 ? candles[j].high >= target : candles[j].low <= target) { r = 2; break; }
    }
    if (r === null) r = ((dir === 1 ? candles.at(Math.min(i + HOLD, candles.length - 1)).close - entryPrice : entryPrice - candles.at(Math.min(i + HOLD, candles.length - 1)).close)) / risk;
    out[dir === 1 ? 'BUY' : 'SELL'].push(r - 1.0 / risk);
  }
  return { BUY: stats(out.BUY), SELL: stats(out.SELL) };
}

const usd = load('research/gold/data/xauusd-m5.json.gz');
const m15 = aggregate(usd, 300, 900);
const h1 = aggregate(m15, 900, 3600);
const h4 = aggregate(h1, 3600, 14400);

const gcf = load('research/gold-v3/data/gcf-h1.json.gz');
const gH4 = aggregate(gcf, 3600, 14400);

console.log('=== ALGO V2 — ENTRÉES × SORTIES ===');
const primary = run('XAUUSD M15', m15, 900, { h1, h4 }, true);
const corroboration = run('GC=F H1', gcf, 3600, { h1: gcf, h4: gH4 }, false);
const place = placebo(m15, 900, 4000, 12345);

const f = (s) => (s.n ? `${String(s.n).padStart(3)} · ${(s.win * 100).toFixed(0).padStart(3)}% · PF ${s.pf.toFixed(2)} · ${s.net.toFixed(0).padStart(4)}R · t ${s.t.toFixed(2).padStart(5)} · DD ${s.dd.toFixed(0).padStart(3)}R` : '  0 ·   — ·  — ·    — · t    —');

console.log(`\nXAUUSD M15 ${primary.from.slice(0, 10)} → ${primary.to.slice(0, 10)} (coûts S2 = 1,0 USD)`);
console.log('entrée           sortie  sens │ DÉVELOPPEMENT                     │ VALIDATION                        │ TEST');
for (const r of primary.rows) {
  console.log(`${r.entry.padEnd(16)} ${r.exitMode.padEnd(6)} ${r.dir.padEnd(4)} │ ${f(r.per.dev)} │ ${f(r.per.val)} │ ${f(r.per.test)}`);
}

console.log(`\nPLACEBO (XAUUSD M15, 4000 entrées aléatoires, objectif 2R)`);
console.log(`  BUY  : ${f(place.BUY)}`);
console.log(`  SELL : ${f(place.SELL)}`);

console.log(`\nCORROBORATION — GC=F H1 ${corroboration.from.slice(0, 10)} → ${corroboration.to.slice(0, 10)} (période entière)`);
for (const r of corroboration.rows) console.log(`${r.entry.padEnd(16)} ${r.exitMode.padEnd(6)} ${r.dir.padEnd(4)} │ ${f(r.per.tout)}`);

writeFileSync('research/algo-v2/report/study.json', JSON.stringify({ primary, corroboration, placebo: place }, null, 2));
console.log('\nrapport : research/algo-v2/report/study.json');
