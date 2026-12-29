/**
 * Mesures 12 mois : stratégie D (balayage) et variantes de A (rejet de range).
 * Mêmes règles que lab.mjs, avec stop élargi et filtre de session.
 */
import { readFileSync } from 'node:fs';
import { ema, atr, adx } from '../js/engine.js';

const SPREAD = 0.74;
const M15S = 900;
const DIR = process.env.LAB_DATA || './lab/data';
const load = (f) => JSON.parse(readFileSync(`${DIR}/${f}.json`, 'utf8'))
  .map((x) => ({ t: x.t, o: x.o, h: x.h, l: x.l, c: x.c }));

const M5 = load('M5.deep'), M15 = load('M15.deep');
const m5Atr = atr(M5.map((c) => ({ high: c.h, low: c.l, close: c.c })), 14);
const m15Adx = adx(M15.map((c) => ({ high: c.h, low: c.l, close: c.c })), 14).adx;
const m15Times = M15.map((c) => c.t);

function lastClosed(times, t, dur) {
  let lo = 0, hi = times.length - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] + dur <= t) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return best;
}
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

function sigA() {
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
    if (c.l <= sup + 0.1 * a && c.c > sup && c.c > c.o) out.push({ i, dir: 'BUY', sl: Math.min(c.l, sup) - 0.5 * a, mid: (sup + res) / 2 });
    else if (c.h >= res - 0.1 * a && c.c < res && c.c < c.o) out.push({ i, dir: 'SELL', sl: Math.max(c.h, res) + 0.5 * a, mid: (sup + res) / 2 });
  }
  return out;
}

function sigD() {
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
      for (let j = i - 1; j >= Math.max(0, i - 6); j--) if (m5Sw.low[j] !== null && c.c < m5Sw.low[j]) { bos = true; break; }
      if (bos) out.push({ i, dir: 'SELL', sl: c.h + 0.3 * a });
    } else if (c.l < lo && c.c > lo) {
      let bos = false;
      for (let j = i - 1; j >= Math.max(0, i - 6); j--) if (m5Sw.high[j] !== null && c.c > m5Sw.high[j]) { bos = true; break; }
      if (bos) out.push({ i, dir: 'BUY', sl: c.l - 0.3 * a });
    }
  }
  return out;
}

function simulate(signals, { tpMode = 'r', tpR = 1.5, slMult = 1, session = null, be = false, maxCandles = 48 } = {}) {
  const trades = [];
  let busy = -1;
  for (const s of signals) {
    const entryIdx = s.i + 1;
    if (entryIdx <= busy) continue;
    const entry = M5[entryIdx].o;
    const dir = s.dir === 'BUY' ? 1 : -1;
    const risk0 = Math.abs(entry - s.sl);
    const risk = risk0 * slMult;
    if (!(risk > 0.3)) continue;
    const sess = sessionOf(M5[entryIdx].t);
    if (session && sess !== session) continue;
    const sl = entry - dir * risk;
    const tp = tpMode === 'mid' ? s.mid : entry + dir * tpR * risk;
    if (!Number.isFinite(tp) || (dir === 1 ? tp <= entry : tp >= entry)) continue;
    let exit = null, exitIdx = null, hitBe = false, curSl = sl;
    for (let j = entryIdx; j < Math.min(M5.length, entryIdx + maxCandles); j++) {
      const c = M5[j];
      if (dir === 1 ? c.l <= curSl : c.h >= curSl) { exit = hitBe ? 0 : -1; exitIdx = j; break; }
      if (be && !hitBe && (dir === 1 ? c.h >= entry + risk : c.l <= entry - risk)) {
        hitBe = true;
        curSl = entry;
        if (dir === 1 ? c.l <= entry : c.h >= entry) { exit = 0.5; exitIdx = j; break; }
      }
      if (dir === 1 ? c.h >= tp : c.l <= tp) { exit = hitBe ? 0.5 * ((Math.abs(tp - entry)) / risk) + 0.5 : Math.abs(tp - entry) / risk; exitIdx = j; break; }
    }
    if (exit === null) {
      const j = Math.min(M5.length - 1, entryIdx + maxCandles - 1);
      exit = ((M5[j].c - entry) * dir) / risk;
      exitIdx = j;
    }
    trades.push({ t: M5[entryIdx].t, session: sess, gross: exit, net: exit - SPREAD / risk, risk });
    busy = exitIdx;
  }
  return trades;
}

function metrics(trades) {
  const n = trades.length;
  if (!n) return { n: 0, total: 0, perTrade: 0, winRate: 0, pf: 0, worstStreak: 0, maxDd: 0, cost: 0, riskUsd: 0 };
  const net = trades.map((t) => t.net);
  const total = net.reduce((a, b) => a + b, 0);
  const wins = net.filter((r) => r > 0);
  const gw = wins.reduce((a, b) => a + b, 0);
  const gl = Math.abs(net.filter((r) => r <= 0).reduce((a, b) => a + b, 0));
  let streak = 0, worst = 0, eq = 0, peak = 0, dd = 0;
  for (const r of net) { eq += r; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); if (r <= 0) { streak += 1; worst = Math.max(worst, streak); } else streak = 0; }
  return {
    n,
    winRate: (wins.length / n) * 100,
    total,
    perTrade: total / n,
    pf: gl > 0 ? gw / gl : Infinity,
    worstStreak: worst,
    maxDd: dd,
    cost: trades.reduce((a, t) => a + SPREAD / t.risk, 0) / n,
    riskUsd: trades.reduce((a, t) => a + t.risk, 0) / n,
  };
}

const days = (M5.at(-1).t - M5[0].t) / 86400;
const mid = M5[0].t + (M5.at(-1).t - M5[0].t) / 2;
const f = (m) => m.n === 0 ? 'aucun trade'
  : `${String(m.n).padStart(4)} tr · ${m.winRate.toFixed(0).padStart(3)} % · ${m.total >= 0 ? '+' : ''}${m.total.toFixed(1).padStart(6)} R · ${m.perTrade >= 0 ? '+' : ''}${m.perTrade.toFixed(3)} R/tr · PF ${m.pf === Infinity ? '∞' : m.pf.toFixed(2)} · série ${m.worstStreak} · DD ${m.maxDd.toFixed(1)} R · coût ${m.cost.toFixed(3)} R · stop ${m.riskUsd.toFixed(1)} $`;

console.log(`\n  Données : M5 ${M5.length} bougies (${days.toFixed(1)} j) · M15 ${M15.length} · spread ${SPREAD} $`);
console.log(`  Période : ${new Date(M5[0].t * 1000).toISOString().slice(0, 16)} → ${new Date(M5.at(-1).t * 1000).toISOString().slice(0, 16)}\n`);

const verdict = (m, v) => {
  const okN = m.n >= 100, okR = m.perTrade > 0.15, okPf = m.pf > 1.3, okV = v.n > 0 && v.total > 0;
  return `${okN ? 'OK' : 'non'} trades ${m.n} · ${okR ? 'OK' : 'non'} R/tr ${m.perTrade.toFixed(3)} · ${okPf ? 'OK' : 'non'} PF ${m.pf === Infinity ? '∞' : m.pf.toFixed(2)} · ${okV ? 'OK' : 'non'} validation ${v.total.toFixed(1)} R → ${okN && okR && okPf && okV ? 'CANDIDAT' : 'refusé'}`;
};

const dSignals = sigD();
console.log(`  D. Balayage de liquidité — ${dSignals.length} signaux (${(dSignals.length / days).toFixed(1)}/jour)`);
{
  const tr = simulate(dSignals);
  const half = tr.filter((t) => t.t < mid), sec = tr.filter((t) => t.t >= mid);
  console.log(`     ${f(metrics(tr))}`);
  console.log(`     réglage ${f(metrics(half))}`);
  console.log(`     validation ${f(metrics(sec))}`);
  for (const s of ['Asie', 'Londres', 'NY', 'Hors']) console.log(`       ${s.padEnd(8)} ${f(metrics(tr.filter((t) => t.session === s)))}`);
  console.log(`     verdict : ${verdict(metrics(tr), metrics(sec))}\n`);
}

const aSignals = sigA();
console.log(`  A. Rejet de range ADX<20 — ${aSignals.length} signaux (${(aSignals.length / days).toFixed(1)}/jour)`);
const VARIANTS = [
  { k: 'a', label: 'TP 1,5 R, toutes sessions', o: {} },
  { k: 'b', label: 'TP milieu (comme le live)', o: { tpMode: 'mid' } },
  { k: 'c', label: 'TP 1,5 R, Londres seulement', o: { session: 'Londres' } },
  { k: 'd1', label: 'stop x1,5 · TP 1,5 R · toutes', o: { slMult: 1.5 } },
  { k: 'd2', label: 'stop x1,5 · TP 1,5 R · Londres', o: { slMult: 1.5, session: 'Londres' } },
  { k: 'd3', label: 'stop x2 · TP 1,5 R · toutes', o: { slMult: 2 } },
  { k: 'd4', label: 'stop x2 · TP 1,5 R · Londres', o: { slMult: 2, session: 'Londres' } },
  { k: 'e', label: 'TP 1,5 R + BE · toutes', o: { be: true } },
];
for (const v of VARIANTS) {
  const tr = simulate(aSignals, v.o);
  const half = tr.filter((t) => t.t < mid), sec = tr.filter((t) => t.t >= mid);
  console.log(`     ${v.k}. ${v.label}`);
  console.log(`        ${f(metrics(tr))}`);
  console.log(`        réglage ${f(metrics(half))}`);
  console.log(`        validation ${f(metrics(sec))}`);
  if (['a', 'd1', 'd3'].includes(v.k)) {
    for (const s of ['Asie', 'Londres', 'NY', 'Hors']) console.log(`          ${s.padEnd(8)} ${f(metrics(tr.filter((t) => t.session === s)))}`);
  }
  console.log(`        verdict : ${verdict(metrics(tr), metrics(sec))}`);
}
console.log(`\n  Stop minimum pour un coût de spread < 0,05 R : ${(SPREAD / 0.05).toFixed(1)} $ (spread ${SPREAD} $ / 0,05)`);

/* Brut avant spread, pour savoir si le cout explique tout. */
console.log('\n  Brut avant spread (R/trade) :');
for (const v of VARIANTS) {
  const tr = simulate(aSignals, v.o);
  if (!tr.length) continue;
  const gross = tr.reduce((a, t) => a + t.gross, 0) / tr.length;
  const cost = tr.reduce((a, t) => a + SPREAD / t.risk, 0) / tr.length;
  console.log(`     A.${v.k.padEnd(3)} brut ${gross >= 0 ? '+' : ''}${gross.toFixed(3)} · cout ${cost.toFixed(3)} · net ${(gross - cost).toFixed(3)}`);
}
{
  const tr = simulate(dSignals);
  const gross = tr.reduce((a, t) => a + t.gross, 0) / tr.length;
  const cost = tr.reduce((a, t) => a + SPREAD / t.risk, 0) / tr.length;
  console.log(`     D    brut ${gross >= 0 ? '+' : ''}${gross.toFixed(3)} · cout ${cost.toFixed(3)} · net ${(gross - cost).toFixed(3)}`);
}
