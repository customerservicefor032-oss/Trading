/**
 * Labo timeframe supérieur — M15 et H1, mêmes 12 mois que lab2.
 *
 * Famille A (rejet de range, ADX du contexte < 20) et Pullback+Rejet,
 * arrêts structurels filtrés sur la bande 15–25 USD.
 * Mêmes critères : 100+ trades, R/trade > +0,15, PF > 1,3, seconde moitié
 * positive. Brut, coût spread en R, stop moyen et sessions sont séparés.
 *
 *   node lab/lab3.mjs
 */
import { readFileSync } from 'node:fs';
import { atr, adx } from '../js/engine.js';

const SPREAD = 0.74;
const MIN_STOP = Number(process.env.LAB_MIN_STOP ?? 15);
const MAX_STOP = Number(process.env.LAB_MAX_STOP ?? 25);
const DIR = process.env.LAB_DATA || './lab/data';

const load = (f) => JSON.parse(readFileSync(`${DIR}/${f}.json`, 'utf8'))
  .map((x) => ({ t: x.t, o: x.o, h: x.h, l: x.l, c: x.c }));
const ohlc = (cs) => cs.map((c) => ({ high: c.h, low: c.l, close: c.c }));

const M15 = load('M15.deep');

function aggregate(candles, seconds) {
  const out = [];
  let cur = null;
  for (const c of candles) {
    const bucket = Math.floor(c.t / seconds) * seconds;
    if (!cur || cur.t !== bucket) {
      if (cur) out.push(cur);
      cur = { t: bucket, o: c.o, h: c.h, l: c.l, c: c.c };
    } else {
      cur.h = Math.max(cur.h, c.h);
      cur.l = Math.min(cur.l, c.l);
      cur.c = c.c;
    }
  }
  if (cur) out.push(cur);
  return out;
}

const SERIES = {
  M15: { cs: M15, dur: 900 },
  H1: { cs: aggregate(M15, 3600), dur: 3600 },
  H4: { cs: aggregate(M15, 14400), dur: 14400 },
  D1: { cs: aggregate(M15, 86400), dur: 86400 },
};

for (const s of Object.values(SERIES)) {
  s.times = s.cs.map((c) => c.t);
  s.atr = atr(ohlc(s.cs), 14);
  s.adx = adx(ohlc(s.cs), 14).adx;
}

/** Dernière bougie du contexte clôturée avant l'instant t. */
function lastClosed(times, t, dur) {
  let lo = 0, hi = times.length - 1, best = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (times[m] + dur <= t) { best = m; lo = m + 1; } else hi = m - 1;
  }
  return best;
}

/** Swings confirmés k=2 : les k dernières bougies sont exclues, aucun repaint. */
function swings(cs, k = 2) {
  const high = new Array(cs.length).fill(null);
  const low = new Array(cs.length).fill(null);
  for (let i = k; i < cs.length - k; i++) {
    let isHigh = true, isLow = true;
    for (let j = i - k; j <= i + k; j++) {
      if (j === i) continue;
      if (cs[j].h >= cs[i].h) isHigh = false;
      if (cs[j].l <= cs[i].l) isLow = false;
    }
    if (isHigh) high[i] = cs[i].h;
    if (isLow) low[i] = cs[i].l;
  }
  return { high, low };
}

const SW = {};
for (const [name, s] of Object.entries(SERIES)) SW[name] = swings(s.cs);

/** Dernier sommet et dernier creux avant j. */
function lastLevels(name, j, back = 60) {
  const s = SW[name];
  let hi = null, lo = null;
  for (let k = j - 1; k >= Math.max(0, j - back); k--) {
    if (s.high[k] !== null && hi === null) hi = s.high[k];
    if (s.low[k] !== null && lo === null) lo = s.low[k];
    if (hi !== null && lo !== null) break;
  }
  return { hi, lo };
}

/** Deux derniers sommets et deux derniers creux avant j. */
function lastTwo(name, j, back = 90) {
  const s = SW[name];
  let h1 = null, h2 = null, l1 = null, l2 = null;
  for (let k = j - 1; k >= Math.max(0, j - back); k--) {
    if (s.high[k] !== null) {
      if (h1 === null) h1 = s.high[k];
      else if (h2 === null) h2 = s.high[k];
    }
    if (s.low[k] !== null) {
      if (l1 === null) l1 = s.low[k];
      else if (l2 === null) l2 = s.low[k];
    }
    if (h1 !== null && h2 !== null && l1 !== null && l2 !== null) break;
  }
  return { h1, h2, l1, l2 };
}

const sessionOf = (t) => {
  const h = new Date(t * 1000).getUTCHours();
  if (h < 7) return 'Asie';
  if (h < 12) return 'Londres';
  if (h < 17) return 'NY';
  return 'Hors';
};

const wick = (c) => {
  const r = c.h - c.l;
  if (!(r > 0)) return { bottom: 0, top: 0 };
  const bl = Math.min(c.o, c.c);
  const bh = Math.max(c.o, c.c);
  return { bottom: (bl - c.l) / r, top: (c.h - bh) / r };
};

/** Famille A : rejet de range, contexte en range (ADX contexte < 20). */
function signalsA(entryName, ctxName) {
  const E = SERIES[entryName], C = SERIES[ctxName];
  const out = [];
  for (let i = 60; i < E.cs.length - 1; i++) {
    const j = lastClosed(C.times, E.cs[i].t, C.dur);
    if (j < 40) continue;
    const ax = C.adx[j];
    if (!Number.isFinite(ax) || ax >= 20) continue;
    const { hi, lo } = lastLevels(ctxName, j, 40);
    if (hi === null || lo === null || hi - lo < 4) continue;
    const a = E.atr[i];
    if (!Number.isFinite(a)) continue;
    if (hi - lo < 1.5 * a) continue;
    const c = E.cs[i];
    if (c.l <= lo + 0.1 * a && c.c > lo && c.c > c.o) {
      out.push({ i, dir: 'BUY', sl: Math.min(c.l, lo) - 0.5 * a, mid: (lo + hi) / 2 });
    } else if (c.h >= hi - 0.1 * a && c.c < hi && c.c < c.o) {
      out.push({ i, dir: 'SELL', sl: Math.max(c.h, hi) + 0.5 * a, mid: (lo + hi) / 2 });
    }
  }
  return out;
}

/** Pullback+Rejet : biais (2 TF au-dessus), zone (1 TF au-dessus), déclencheur (TF d'entrée). */
function signalsPR(entryName, zoneName, biasName) {
  const E = SERIES[entryName], Z = SERIES[zoneName], B = SERIES[biasName];
  const out = [];
  for (let i = 60; i < E.cs.length - 1; i++) {
    const jz = lastClosed(Z.times, E.cs[i].t, Z.dur);
    const jb = lastClosed(B.times, E.cs[i].t, B.dur);
    if (jz < 40 || jb < 40) continue;

    const { h1, h2, l1, l2 } = lastTwo(biasName, jb);
    if (h1 === null || h2 === null || l1 === null || l2 === null) continue;
    const up = h1 > h2 && l1 > l2;
    const down = h1 < h2 && l1 < l2;
    if (!up && !down) continue;

    const { hi: zh, lo: zl } = lastLevels(zoneName, jz, 60);
    if (zh === null || zl === null || zh - zl < 4) continue;

    const a = E.atr[i];
    if (!Number.isFinite(a)) continue;
    const width = Math.max(1.5, 0.5 * (Z.atr[jz] || 0));
    const c = E.cs[i];
    const w = wick(c);
    const microHigh = Math.max(E.cs[i - 1].h, E.cs[i - 2].h);
    const microLow = Math.min(E.cs[i - 1].l, E.cs[i - 2].l);

    /* Séquence live : rejet dans la zone, puis BOS dans les 3 bougies qui suivent. */
    const inBuy = up && c.l >= zl - 0.01 && c.l <= zl + width && w.bottom >= 0.6;
    const inSell = down && c.h <= zh + 0.01 && c.h >= zh - width && w.top >= 0.6;
    if (inBuy) {
      for (let j = i + 1; j <= Math.min(i + 3, E.cs.length - 2); j++) {
        if (E.cs[j].c <= microHigh) continue;
        const sl = Math.min(c.l, zl) - 0.3 * a;
        if (zh > E.cs[j].c && (zh - E.cs[j].c) / Math.max(0.01, E.cs[j].c - sl) >= 1.5) {
          out.push({ i: j, dir: 'BUY', sl, tp: zh });
        }
        break;
      }
    } else if (inSell) {
      for (let j = i + 1; j <= Math.min(i + 3, E.cs.length - 2); j++) {
        if (E.cs[j].c >= microLow) continue;
        const sl = Math.max(c.h, zh) + 0.3 * a;
        if (zl < E.cs[j].c && (E.cs[j].c - zl) / Math.max(0.01, sl - E.cs[j].c) >= 1.5) {
          out.push({ i: j, dir: 'SELL', sl, tp: zl });
        }
        break;
      }
    }
  }
  return out;
}

function simulate(signals, entryName, { tpMode = 'r', tpR = 1.5, maxCandles }) {
  const cs = SERIES[entryName].cs;
  const trades = [];
  let busy = -1;
  let horsBande = 0;
  for (const s of signals) {
    const ei = s.i + 1;
    if (ei <= busy || ei >= cs.length) continue;
    const entry = cs[ei].o;
    const dir = s.dir === 'BUY' ? 1 : -1;
    const risk = Math.abs(entry - s.sl);
    if (!(risk > 0.3)) continue;
    if (risk < MIN_STOP || risk > MAX_STOP) { horsBande += 1; continue; }
    const sl = entry - dir * risk;
    const tp = tpMode === 'zone' ? s.tp : tpMode === 'mid' ? s.mid : entry + dir * tpR * risk;
    if (!Number.isFinite(tp) || (dir === 1 ? tp <= entry : tp >= entry)) continue;
    const limit = Math.min(cs.length, ei + maxCandles);
    let exit = null, exitIdx = null;
    for (let j = ei; j < limit; j++) {
      const c = cs[j];
      if (dir === 1 ? c.l <= sl : c.h >= sl) { exit = -1; exitIdx = j; break; }
      if (dir === 1 ? c.h >= tp : c.l <= tp) { exit = Math.abs(tp - entry) / risk; exitIdx = j; break; }
    }
    if (exit === null) {
      const j = limit - 1;
      exit = ((cs[j].c - entry) * dir) / risk;
      exitIdx = j;
    }
    trades.push({ t: cs[ei].t, session: sessionOf(cs[ei].t), gross: exit, net: exit - SPREAD / risk, risk });
    busy = exitIdx;
  }
  return { trades, horsBande };
}

function metrics(trades) {
  const n = trades.length;
  if (!n) return { n: 0, winRate: 0, total: 0, perTrade: 0, grossPer: 0, pf: 0, cost: 0, stop: 0, worst: 0, dd: 0 };
  const net = trades.map((t) => t.net);
  const gross = trades.map((t) => t.gross);
  const total = net.reduce((a, b) => a + b, 0);
  const gw = net.filter((r) => r > 0).reduce((a, b) => a + b, 0);
  const gl = Math.abs(net.filter((r) => r <= 0).reduce((a, b) => a + b, 0));
  let streak = 0, worst = 0, eq = 0, peak = 0, dd = 0;
  for (const r of net) {
    eq += r; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq);
    if (r <= 0) { streak += 1; worst = Math.max(worst, streak); } else streak = 0;
  }
  return {
    n,
    winRate: (net.filter((r) => r > 0).length / n) * 100,
    total,
    perTrade: total / n,
    grossPer: gross.reduce((a, b) => a + b, 0) / n,
    pf: gl > 0 ? gw / gl : Infinity,
    cost: trades.reduce((a, t) => a + SPREAD / t.risk, 0) / n,
    stop: trades.reduce((a, t) => a + t.risk, 0) / n,
    worst,
    dd,
  };
}

const mid = M15[0].t + (M15.at(-1).t - M15[0].t) / 2;
const days = (M15.at(-1).t - M15[0].t) / 86400;

const f = (m) =>
  m.n === 0
    ? 'aucun trade'
    : `${String(m.n).padStart(4)} tr · ${m.winRate.toFixed(0).padStart(3)} % · ${(m.total >= 0 ? '+' : '') + m.total.toFixed(1)} R · ` +
      `${(m.perTrade >= 0 ? '+' : '') + m.perTrade.toFixed(3)} R/tr · PF ${Number.isFinite(m.pf) ? m.pf.toFixed(2) : 'inf'} · ` +
      `brut ${(m.grossPer >= 0 ? '+' : '') + m.grossPer.toFixed(3)} · coût ${m.cost.toFixed(3)} R · stop ${m.stop.toFixed(1)} $ · ` +
      `pire série ${m.worst} · DD ${m.dd.toFixed(1)} R`;

const verdict = (m, v) => {
  const okN = m.n >= 100, okR = m.perTrade > 0.15, okPf = m.pf > 1.3, okV = v.n > 0 && v.total > 0;
  const pass = okN && okR && okPf && okV;
  return `${pass ? 'PASSE' : 'ne passe pas'} — trades ${m.n} ${okN ? 'OK' : 'non'} · ` +
    `R/tr ${m.perTrade.toFixed(3)} ${okR ? 'OK' : 'non'} · PF ${Number.isFinite(m.pf) ? m.pf.toFixed(2) : 'inf'} ${okPf ? 'OK' : 'non'} · ` +
    `validation ${(v.total >= 0 ? '+' : '') + v.total.toFixed(1)} R ${okV ? 'OK' : 'non'}`;
};

function report(title, signals, entryName, opts) {
  const { trades, horsBande } = simulate(signals, entryName, opts);
  const m = metrics(trades);
  const mv = metrics(trades.filter((t) => t.t >= mid));
  console.log(`  ${title}`);
  console.log(`     signaux ${signals.length} · hors bande ${horsBande} · ${f(m)}`);
  console.log(`     réglage    ${f(metrics(trades.filter((t) => t.t < mid)))}`);
  console.log(`     validation ${f(mv)}`);
  for (const s of ['Asie', 'Londres', 'NY', 'Hors']) {
    const sub = trades.filter((t) => t.session === s);
    if (sub.length) console.log(`       ${s.padEnd(8)} ${f(metrics(sub))}`);
  }
  console.log(`     verdict : ${verdict(m, mv)}\n`);
  return { pass: m.n >= 100 && m.perTrade > 0.15 && m.pf > 1.3 && mv.n > 0 && mv.total > 0 };
}

console.log(`\n  Données : M15 ${M15.length} (${days.toFixed(1)} j) · H1 ${SERIES.H1.cs.length} · H4 ${SERIES.H4.cs.length} · D1 ${SERIES.D1.cs.length} · spread ${SPREAD} $`);
console.log(`  Période : ${new Date(M15[0].t * 1000).toISOString().slice(0, 16)} → ${new Date(M15.at(-1).t * 1000).toISOString().slice(0, 16)}`);
console.log(`  Bande d'arrêt : ${MIN_STOP}–${MAX_STOP} USD\n`);

const results = [];

for (const [entryName, ctxName, zoneName, biasName, maxCandles] of [
  ['M15', 'H1', 'H1', 'H4', 96],
  ['H1', 'H4', 'H4', 'D1', 48],
]) {
  console.log(`  ===== Entrée ${entryName} =====`);
  const a = signalsA(entryName, ctxName);
  results.push(report(`A. Rejet de range · TP milieu (règle live) · ${entryName}`, a, entryName, { tpMode: 'mid', maxCandles }));
  results.push(report(`A. Rejet de range · TP 1,5 R · ${entryName}`, a, entryName, { tpMode: 'r', tpR: 1.5, maxCandles }));

  const pr = signalsPR(entryName, zoneName, biasName);
  results.push(report(`Pullback+Rejet · TP zone opposée · ${entryName}`, pr, entryName, { tpMode: 'zone', maxCandles }));
  console.log('');
}

const pass = results.filter((r) => r.pass).length;
console.log(`  ${pass} configuration(s) sur ${results.length} passent les quatre critères.`);
if (!pass) console.log('  Aucune ne passe : rien à promouvoir, le live reste étiqueté non validé.\n');
