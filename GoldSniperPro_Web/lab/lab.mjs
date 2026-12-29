/**
 * Laboratoire de backtest XAUUSD, hors application.
 * Aucune dépendance au live : lit des bougies Deriv figées et mesure.
 */
import { readFileSync } from 'node:fs';
import { ema, atr, adx } from '../js/engine.js';

const SPREAD = 0.74;
const M5S = 300, M15S = 900, H1S = 3600;

const load = (f) => JSON.parse(readFileSync(`${process.env.LAB_DATA || './lab/data'}/${f}.json`, 'utf8'))
  .map((x) => ({ epochSeconds: x.t, t: x.t, open: x.o, o: x.o, high: x.h, h: x.h, low: x.l, l: x.l, close: x.c, c: x.c }));
const M5 = load('M5'), M15 = load('M15'), H1 = load('H1');

const m5Close = M5.map((c) => c.c);
const m5Atr = atr(M5, 14);
const m15Close = M15.map((c) => c.c);
const m15Atr = atr(M15, 14);
const m15Adx = adx(M15, 14).adx;
const h1Close = H1.map((c) => c.c);
const h1Ema50 = ema(h1Close, 50);

/* Contexte : dernière bougie M15/H1 déjà close avant l'instant t. */
function lastClosed(times, t, dur) {
  let lo = 0, hi = times.length - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] + dur <= t) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return best;
}
const m15Times = M15.map((c) => c.t);
const h1Times = H1.map((c) => c.t);

/* Swings fractals sur un tableau de bougies. */
function swings(candles, k = 2) {
  const high = new Array(candles.length).fill(null);
  const low = new Array(candles.length).fill(null);
  for (let i = k; i < candles.length - k; i++) {
    let isHigh = true, isLow = true;
    for (let j = i - k; j <= i + k; j++) {
      if (j === i) continue;
      if (candles[j].h >= candles[i].h) isHigh = false;
      if (candles[j].l <= candles[i].l) isLow = false;
    }
    if (isHigh) high[i] = candles[i].h;
    if (isLow) low[i] = candles[i].l;
  }
  return { high, low };
}
const m5Sw = swings(M5, 2);
const m15Sw = swings(M15, 2);

const sessionOf = (t) => {
  const h = new Date(t * 1000).getUTCHours();
  if (h < 7) return 'Asie';
  if (h < 12) return 'Londres';
  if (h < 17) return 'NY';
  return 'Hors';
};

/* ------------------------------------------------ stratégies */

function sigA() {
  /* Rejet de support/résistance M15 en range (ADX M15 < 20). */
  const out = [];
  for (let i = 60; i < M5.length - 1; i++) {
    const m = lastClosed(m15Times, M5[i].t, M15S);
    if (m < 20 || !Number.isFinite(m15Adx[m]) || m15Adx[m] >= 20) continue;
    let sup = null, res = null;
    for (let j = m - 1; j >= Math.max(0, m - 40); j--) {
      if (m15Sw.low[j] !== null && sup === null) sup = m15Sw.low[j];
      if (m15Sw.high[j] !== null && res === null) res = m15Sw.high[j];
      if (sup !== null && res !== null) break;
    }
    if (sup === null || res === null || res - sup < 4) continue;
    const a = m5Atr[i];
    if (!Number.isFinite(a)) continue;
    const c = M5[i];
    if (c.l <= sup + 0.1 * a && c.c > sup && c.c > c.o) {
      out.push({ i, dir: 'BUY', sl: Math.min(c.l, sup) - 0.5 * a, mid: (sup + res) / 2, ref: sup });
    } else if (c.h >= res - 0.1 * a && c.c < res && c.c < c.o) {
      out.push({ i, dir: 'SELL', sl: Math.max(c.h, res) + 0.5 * a, mid: (sup + res) / 2, ref: res });
    }
  }
  return out;
}

function sigB() {
  /* Pullback EMA21 M5 dans le sens de l'EMA50 H1. */
  const out = [];
  const e21 = ema(m5Close, 21);
  for (let i = 60; i < M5.length - 1; i++) {
    const h = lastClosed(h1Times, M5[i].t, H1S);
    if (h < 50 || !Number.isFinite(h1Ema50[h])) continue;
    const trend = h1Close[h] > h1Ema50[h] ? 'BUY' : 'SELL';
    const a = m5Atr[i];
    if (!Number.isFinite(a) || !Number.isFinite(e21[i])) continue;
    const c = M5[i];
    if (trend === 'BUY' && c.l <= e21[i] && c.c > e21[i] && c.c > c.o && e21[i] > e21[i - 1]) {
      out.push({ i, dir: 'BUY', sl: Math.min(M5[i].l, M5[i - 1].l, M5[i - 2].l) - 0.2 * a });
    } else if (trend === 'SELL' && c.h >= e21[i] && c.c < e21[i] && c.c < c.o && e21[i] < e21[i - 1]) {
      out.push({ i, dir: 'SELL', sl: Math.max(M5[i].h, M5[i - 1].h, M5[i - 2].h) + 0.2 * a });
    }
  }
  return out;
}

function sigC() {
  /* Cassure du range asiatique, pullback sur le bord cassé, BOS M5. */
  const out = [];
  const dayKey = (t) => new Date(t * 1000).toISOString().slice(0, 10);
  const ranges = new Map();
  for (const c of M5) {
    const k = dayKey(c.t);
    const h = new Date(c.t * 1000).getUTCHours();
    if (h < 7) {
      const r = ranges.get(k) || { hi: -Infinity, lo: Infinity };
      r.hi = Math.max(r.hi, c.h);
      r.lo = Math.min(r.lo, c.l);
      ranges.set(k, r);
    }
  }
  const state = new Map();
  for (let i = 60; i < M5.length - 1; i++) {
    const k = dayKey(M5[i].t);
    const r = ranges.get(k);
    if (!r || !Number.isFinite(r.hi)) continue;
    const h = new Date(M5[i].t * 1000).getUTCHours();
    if (h < 7 || h >= 17) continue;
    const a = m5Atr[i];
    if (!Number.isFinite(a)) continue;
    const s = state.get(k) || { broke: null, since: -1 };
    const c = M5[i];
    if (!s.broke) {
      if (c.c > r.hi) { s.broke = 'BUY'; s.since = i; }
      else if (c.c < r.lo) { s.broke = 'SELL'; s.since = i; }
      state.set(k, s);
      continue;
    }
    if (i - s.since > 12) { state.delete(k); continue; }
    const edge = s.broke === 'BUY' ? r.hi : r.lo;
    const touched = s.broke === 'BUY' ? c.l <= edge + 0.25 * a : c.h >= edge - 0.25 * a;
    if (!touched) continue;
    let bos = false;
    for (let j = i - 1; j >= Math.max(0, i - 6); j--) {
      if (s.broke === 'BUY' && m5Sw.high[j] !== null && c.c > m5Sw.high[j]) bos = true;
      if (s.broke === 'SELL' && m5Sw.low[j] !== null && c.c < m5Sw.low[j]) bos = true;
      if (bos) break;
    }
    if (!bos) continue;
    if (s.broke === 'BUY') out.push({ i, dir: 'BUY', sl: edge - 0.5 * a });
    else out.push({ i, dir: 'SELL', sl: edge + 0.5 * a });
    state.delete(k);
  }
  return out;
}

function sigD() {
  /* Balayage de liquidité : mèche au-delà du swing M15, clôture retour, BOS M5 inverse. */
  const out = [];
  for (let i = 60; i < M5.length - 1; i++) {
    const m = lastClosed(m15Times, M5[i].t, M15S);
    if (m < 10) continue;
    let hi = null, lo = null;
    for (let j = m - 1; j >= Math.max(0, m - 30); j--) {
      if (m15Sw.high[j] !== null && hi === null) hi = m15Sw.high[j];
      if (m15Sw.low[j] !== null && lo === null) lo = m15Sw.low[j];
      if (hi !== null && lo !== null) break;
    }
    const a = m5Atr[i];
    if (hi === null || lo === null || !Number.isFinite(a)) continue;
    const c = M5[i];
    if (c.h > hi && c.c < hi) {
      let bos = false;
      for (let j = i - 1; j >= Math.max(0, i - 6); j--) {
        if (m5Sw.low[j] !== null && c.c < m5Sw.low[j]) { bos = true; break; }
      }
      if (bos) out.push({ i, dir: 'SELL', sl: c.h + 0.3 * a });
    } else if (c.l < lo && c.c > lo) {
      let bos = false;
      for (let j = i - 1; j >= Math.max(0, i - 6); j--) {
        if (m5Sw.high[j] !== null && c.c > m5Sw.high[j]) { bos = true; break; }
      }
      if (bos) out.push({ i, dir: 'BUY', sl: c.l - 0.3 * a });
    }
  }
  return out;
}

function sigE() {
  /* Momentum : ADX M15 > 25, cassure du dernier swing M15 dans le sens EMA50 H1. */
  const out = [];
  for (let i = 60; i < M5.length - 1; i++) {
    const m = lastClosed(m15Times, M5[i].t, M15S);
    const h = lastClosed(h1Times, M5[i].t, H1S);
    if (m < 20 || h < 50 || !Number.isFinite(m15Adx[m]) || m15Adx[m] <= 25) continue;
    if (!Number.isFinite(h1Ema50[h])) continue;
    const trend = h1Close[h] > h1Ema50[h] ? 'BUY' : 'SELL';
    let hi = null, lo = null;
    for (let j = m - 1; j >= Math.max(0, m - 20); j--) {
      if (m15Sw.high[j] !== null && hi === null) hi = m15Sw.high[j];
      if (m15Sw.low[j] !== null && lo === null) lo = m15Sw.low[j];
      if (hi !== null && lo !== null) break;
    }
    const a = m5Atr[i];
    if (hi === null || lo === null || !Number.isFinite(a)) continue;
    const c = M5[i];
    if (trend === 'BUY' && c.c > hi) out.push({ i, dir: 'BUY', sl: Math.min(c.c - a, lo) - 0.1 * a });
    else if (trend === 'SELL' && c.c < lo) out.push({ i, dir: 'SELL', sl: Math.max(c.c + a, hi) + 0.1 * a });
  }
  return out;
}

/* ------------------------------------------------ simulateur */

function simulateNative(signals, { maxCandles = 48 } = {}) {
  const trades = [];
  let busyUntil = -1;
  for (const s of signals) {
    const entryIdx = s.i + 1;
    if (entryIdx <= busyUntil || !Number.isFinite(s.mid)) continue;
    const entry = M5[entryIdx].o;
    const risk = Math.abs(entry - s.sl);
    if (!(risk > 0.3)) continue;
    const dir = s.dir === 'BUY' ? 1 : -1;
    const tp = s.mid;
    if ((dir === 1 && tp <= entry) || (dir === -1 && tp >= entry)) continue;
    let exit = null, exitIdx = null;
    for (let j = entryIdx; j < Math.min(M5.length, entryIdx + maxCandles); j++) {
      const c = M5[j];
      if (dir === 1 ? c.l <= s.sl : c.h >= s.sl) { exit = -1; exitIdx = j; break; }
      if (dir === 1 ? c.h >= tp : c.l <= tp) { exit = Math.abs(tp - entry) / risk; exitIdx = j; break; }
    }
    if (exit === null) {
      const j = Math.min(M5.length - 1, entryIdx + maxCandles - 1);
      exit = ((M5[j].c - entry) * dir) / risk;
      exitIdx = j;
    }
    trades.push({ t: M5[entryIdx].t, session: sessionOf(M5[entryIdx].t), dir: s.dir, gross: exit, net: exit - SPREAD / risk, risk });
    busyUntil = exitIdx;
  }
  return trades;
}

function simulate(signals, { tpR = 1.5, be = false, maxCandles = 48 } = {}) {
  const trades = [];
  let busyUntil = -1;
  for (const s of signals) {
    const entryIdx = s.i + 1;
    if (entryIdx <= busyUntil) continue;
    const entry = M5[entryIdx].o;
    const risk = Math.abs(entry - s.sl);
    if (!(risk > 0.3)) continue;
    const dir = s.dir === 'BUY' ? 1 : -1;
    const tp = entry + dir * tpR * risk;
    let exit = null, exitIdx = null, hitBe = false;
    let sl = s.sl;
    for (let j = entryIdx; j < Math.min(M5.length, entryIdx + maxCandles); j++) {
      const c = M5[j];
      const slHit = dir === 1 ? c.l <= sl : c.h >= sl;
      const tpHit = dir === 1 ? c.h >= tp : c.l <= tp;
      if (slHit) { exit = hitBe ? 0 : -1; exitIdx = j; break; }
      if (be && !hitBe && (dir === 1 ? c.h >= entry + risk : c.l <= entry - risk)) {
        hitBe = true;
        sl = entry;
        if (dir === 1 ? c.l <= entry : c.h >= entry) { exit = 0.5; exitIdx = j; break; }
      }
      if (tpHit) { exit = hitBe ? 0.5 * tpR + 0.5 : tpR; exitIdx = j; break; }
    }
    if (exit === null) {
      const j = Math.min(M5.length - 1, entryIdx + maxCandles - 1);
      exit = ((M5[j].c - entry) * dir) / risk;
      exitIdx = j;
    }
    const cost = SPREAD / risk;
    trades.push({
      t: M5[entryIdx].t,
      session: sessionOf(M5[entryIdx].t),
      dir: s.dir,
      gross: exit,
      net: exit - cost,
      risk,
    });
    busyUntil = exitIdx;
  }
  return trades;
}

function metrics(trades) {
  const n = trades.length;
  if (!n) return { n: 0 };
  const net = trades.map((t) => t.net);
  const total = net.reduce((a, b) => a + b, 0);
  const wins = net.filter((r) => r > 0);
  const losses = net.filter((r) => r <= 0);
  const grossWin = wins.reduce((a, b) => a + b, 0);
  const grossLoss = Math.abs(losses.reduce((a, b) => a + b, 0));
  let streak = 0, worst = 0, equity = 0, peak = 0, dd = 0;
  for (const r of net) {
    equity += r;
    peak = Math.max(peak, equity);
    dd = Math.max(dd, peak - equity);
    if (r <= 0) { streak += 1; worst = Math.max(worst, streak); } else streak = 0;
  }
  return {
    n,
    winRate: (wins.length / n) * 100,
    total,
    perTrade: total / n,
    pf: grossLoss > 0 ? grossWin / grossLoss : Infinity,
    worstStreak: worst,
    maxDd: dd,
  };
}

const days = (M5.at(-1).t - M5[0].t) / 86400;
const mid = M5[0].t + (M5.at(-1).t - M5[0].t) / 2;

const STRATS = [
  { key: 'A', name: 'Rejet range ADX<20', gen: sigA, native: true },
  { key: 'B', name: 'Pullback EMA21 M5', gen: sigB },
  { key: 'C', name: 'Cassure Londres/NY', gen: sigC },
  { key: 'D', name: 'Balayage de liquidité', gen: sigD },
  { key: 'E', name: 'Momentum ADX>25', gen: sigE },
];

const fmt = (m) => m.n === 0
  ? 'aucun trade'
  : `${String(m.n).padStart(4)} trades · ${m.winRate.toFixed(0).padStart(3)} % · ${m.total >= 0 ? '+' : ''}${m.total.toFixed(1).padStart(6)} R · ${m.perTrade >= 0 ? '+' : ''}${m.perTrade.toFixed(2)} R/trade · PF ${m.pf === Infinity ? '∞' : m.pf.toFixed(2)} · pire série ${m.worstStreak} · DD ${m.maxDd.toFixed(1)} R`;

console.log(`\n  Données : M5 ${M5.length} bougies (${days.toFixed(1)} j) · M15 ${M15.length} · H1 ${H1.length}`);
console.log(`  Spread appliqué : ${SPREAD.toFixed(2)} USD par trade (mesuré sur le flux Deriv)\n`);

const results = {};
for (const st of STRATS) {
  const signals = st.gen();
  const trades = simulate(signals, {});
  const tradesBe = simulate(signals, { be: true });
  const gross = trades.reduce((a, t) => a + t.gross, 0);
  const costR = trades.length ? trades.reduce((a, t) => a + (SPREAD / t.risk), 0) / trades.length : 0;
  const riskUsd = trades.length ? trades.reduce((a, t) => a + t.risk, 0) / trades.length : 0;
  const half = trades.filter((t) => t.t < mid);
  const second = trades.filter((t) => t.t >= mid);
  const perSession = ['Asie', 'Londres', 'NY', 'Hors'].map((s) => [s, metrics(trades.filter((t) => t.session === s))]);

  results[st.key] = { signals: signals.length, trades, tradesBe, half, second, perSession };

  console.log(`  ${st.key}. ${st.name}`);
  console.log(`     signaux ${signals.length} (${(signals.length / days).toFixed(1)}/jour) · non chevauchants :`);
  console.log(`     TP 1,5 R      ${fmt(metrics(trades))}`);
  console.log(`       brut avant spread ${gross >= 0 ? '+' : ''}${gross.toFixed(1)} R · cout moyen ${costR.toFixed(3)} R/trade (risque moyen ${riskUsd.toFixed(2)} $)`);
  if (st.native) {
    const nat = simulateNative(signals);
    console.log(`     TP milieu (native) ${fmt(metrics(nat))}`);
  }
  console.log(`     TP 1,5 R + BE ${fmt(metrics(tradesBe))}`);
  console.log(`     réglage (1re moitié) ${fmt(metrics(half))}`);
  console.log(`     validation (2e moitié) ${fmt(metrics(second))}`);
  for (const [s, m] of perSession) console.log(`       ${s.padEnd(8)} ${fmt(m)}`);
  console.log('');
}

console.log('  Critère live shadow : ≥ 100 trades, R/trade > +0,15, PF > 1,3, positif en validation.\n');
for (const st of STRATS) {
  const r = results[st.key];
  const m = metrics(r.trades);
  const v = metrics(r.second);
  const okN = m.n >= 100;
  const okR = m.perTrade > 0.15;
  const okPf = m.pf > 1.3;
  const okV = v.n > 0 && v.total > 0;
  console.log(`  ${st.key} : ${okN ? 'OK' : 'NON'} trades(${m.n}) · ${okR ? 'OK' : 'NON'} R/trade(${m.perTrade?.toFixed(2) ?? '—'}) · ${okPf ? 'OK' : 'NON'} PF(${m.pf === Infinity ? '∞' : m.pf?.toFixed(2)}) · ${okV ? 'OK' : 'NON'} validation(${v.total?.toFixed(1) ?? '—'} R) → ${okN && okR && okPf && okV ? 'CANDIDAT' : 'refusé'}`);
}
