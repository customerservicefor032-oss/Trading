/**
 * Labo « plus d'occasions, mêmes règles ».
 *
 * Méthode identique au labo 12 mois précédent (lab3.mjs) : biais = structure
 * des deux timeframes supérieurs, zone = dernier sommet/creux du timeframe
 * au-dessus, déclencheur = mèche de rejet dans la zone puis BOS dans les trois
 * bougies, ratio minimum 1,5, sortie au stop ou à la zone opposée.
 *
 * 1. Mêmes règles sur d'autres instruments du flux Deriv.
 * 2. Or, une couche plus bas : sens M15, zones M5, déclencheur M5 — le M1
 *    n'existe qu'en 1,5 jour sur ce flux (voir le rapport).
 * 3. Or M15 : cassure de zone en clôture, retour, rejet, BOS.
 *
 *   node lab/lab4.mjs
 *
 * Écrit lab/data/lab4.json.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { atr, adx } from '../js/engine.js';
import { h1Mode, m15Zone } from '../js/pullback_rejet.js';

const ROOT = process.env.LAB_DATA || './lab/data';
const MAX_COST_R = 0.08;
const ATR_BAND = [2.5, 4.2];
const MONTHS = 12;

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const load = (symbol, tag) => {
  const file = `${ROOT}/multi/${symbol}/${tag}.json`;
  return existsSync(file) ? read(file).map((c) => ({ t: c.t, o: c.o, h: c.h, l: c.l, c: c.c })) : null;
};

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

const ohlc = (cs) => cs.map((c) => ({ high: c.h, low: c.l, close: c.c }));

function series(cs, dur) {
  const a = atr(ohlc(cs), 14);
  const valid = a.filter((v) => Number.isFinite(v)).sort((x, y) => x - y);
  const atrMed = valid.length ? valid[valid.length >> 1] : null;
  return { cs, dur, times: cs.map((c) => c.t), atr: a, adx: adx(ohlc(cs), 14).adx, atrMed };
}

function lastClosed(times, t, dur) {
  let lo = 0;
  let hi = times.length - 1;
  let best = -1;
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
    let isHigh = true;
    let isLow = true;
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

function lastLevels(sw, j, back = 60) {
  let hi = null;
  let lo = null;
  for (let k = j - 1; k >= Math.max(0, j - back); k--) {
    if (sw.high[k] !== null && hi === null) hi = sw.high[k];
    if (sw.low[k] !== null && lo === null) lo = sw.low[k];
    if (hi !== null && lo !== null) break;
  }
  return { hi, lo };
}

function lastTwo(sw, j, back = 90) {
  let h1 = null;
  let h2 = null;
  let l1 = null;
  let l2 = null;
  for (let k = j - 1; k >= Math.max(0, j - back); k--) {
    if (sw.high[k] !== null) {
      if (h1 === null) h1 = sw.high[k];
      else if (h2 === null) h2 = sw.high[k];
    }
    if (sw.low[k] !== null) {
      if (l1 === null) l1 = sw.low[k];
      else if (l2 === null) l2 = sw.low[k];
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

/** Pullback+Rejet : biais (2 TF au-dessus), zone (1 TF au-dessus), déclencheur. */
function signalsPR(S, SW, entryName, zoneName, biasName) {
  const E = S[entryName];
  const Z = S[zoneName];
  const B = S[biasName];
  const out = [];
  for (let i = 60; i < E.cs.length - 1; i++) {
    const jz = lastClosed(Z.times, E.cs[i].t, Z.dur);
    const jb = lastClosed(B.times, E.cs[i].t, B.dur);
    if (jz < 40 || jb < 40) continue;

    const { h1, h2, l1, l2 } = lastTwo(SW[biasName], jb);
    if (h1 === null || h2 === null || l1 === null || l2 === null) continue;
    const up = h1 > h2 && l1 > l2;
    const down = h1 < h2 && l1 < l2;
    if (!up && !down) continue;

    const { hi: zh, lo: zl } = lastLevels(SW[zoneName], jz, 60);
    if (zh === null || zl === null) continue;

    const a = E.atr[i];
    if (!Number.isFinite(a)) continue;
    const c = E.cs[i];
    /* 4 USD sur l'or ≈ 0,1 % du prix : le seuil de hauteur de zone suit le prix. */
    if (zh - zl < 0.001 * c.c) continue;
    const width = 0.5 * (Z.atr[jz] || 0) || 0.0004 * c.c;
    const w = wick(c);
    const microHigh = Math.max(E.cs[i - 1].h, E.cs[i - 2].h);
    const microLow = Math.min(E.cs[i - 1].l, E.cs[i - 2].l);

    /* Tolérance de zone en ATR : 0,01 USD sur l'or, l'équivalent ailleurs. */
    const tol = 0.05 * a;
    const inBuy = up && c.l >= zl - tol && c.l <= zl + width && w.bottom >= 0.6;
    const inSell = down && c.h <= zh + tol && c.h >= zh - width && w.top >= 0.6;
    if (inBuy) {
      for (let j = i + 1; j <= Math.min(i + 3, E.cs.length - 2); j++) {
        if (E.cs[j].c <= microHigh) continue;
        const sl = Math.min(c.l, zl) - 0.3 * a;
        if (zh > E.cs[j].c && (zh - E.cs[j].c) / Math.max(1e-9, E.cs[j].c - sl) >= 1.5) {
          out.push({ i: j, dir: 'BUY', sl, tp: zh });
        }
        break;
      }
    } else if (inSell) {
      for (let j = i + 1; j <= Math.min(i + 3, E.cs.length - 2); j++) {
        if (E.cs[j].c >= microLow) continue;
        const sl = Math.max(c.h, zh) + 0.3 * a;
        if (zl < E.cs[j].c && (E.cs[j].c - zl) / Math.max(1e-9, sl - E.cs[j].c) >= 1.5) {
          out.push({ i: j, dir: 'SELL', sl, tp: zl });
        }
        break;
      }
    }
  }
  return out;
}

/**
 * Sortie identique au labo précédent : entrée à l'ouverture suivante, stop
 * testé avant l'objectif dans chaque bougie, sortie à l'horizon sinon.
 * La bande d'arrêt est exprimée en multiples d'ATR pour être comparable d'un
 * instrument à l'autre (15–25 USD sur l'or ≈ 2,5–4,2 ATR M15).
 */
function simulate(signals, S, entryName, spread, { tpMode = 'zone', maxCandles = 96, band = null } = {}) {
  const E = S[entryName];
  const trades = [];
  let busy = -1;
  let horsBande = 0;
  for (const s of signals) {
    const ei = s.i + 1;
    if (ei <= busy || ei >= E.cs.length) continue;
    const entry = E.cs[ei].o;
    const dir = s.dir === 'BUY' ? 1 : -1;
    const risk = Math.abs(entry - s.sl);
    if (!(risk > 0)) continue;
    /* Sans bande : on mesure le stop naturel de chaque instrument, c'est lui
       qui décide du coût du spread en R. Avec bande : filtre du labo 3. */
    if (band) {
      const lo = band[0] * E.atrMed;
      const hi = band[1] * E.atrMed;
      if (!Number.isFinite(E.atrMed) || risk < lo || risk > hi) { horsBande += 1; continue; }
    }
    const sl = entry - dir * risk;
    const tp = tpMode === 'zone' ? s.tp : entry + dir * 1.5 * risk;
    if (!Number.isFinite(tp) || (dir === 1 ? tp <= entry : tp >= entry)) continue;
    const limit = Math.min(E.cs.length, ei + maxCandles);
    let exit = null;
    let exitIdx = null;
    for (let j = ei; j < limit; j++) {
      const c = E.cs[j];
      if (dir === 1 ? c.l <= sl : c.h >= sl) { exit = -1; exitIdx = j; break; }
      if (dir === 1 ? c.h >= tp : c.l <= tp) { exit = Math.abs(tp - entry) / risk; exitIdx = j; break; }
    }
    if (exit === null) {
      const j = limit - 1;
      exit = ((E.cs[j].c - entry) * dir) / risk;
      exitIdx = j;
    }
    trades.push({ t: E.cs[ei].t, session: sessionOf(E.cs[ei].t), gross: exit, net: exit - spread / risk, risk });
    busy = exitIdx;
  }
  return { trades, horsBande };
}

function metrics(trades, spread) {
  const n = trades.length;
  if (!n) return { n: 0 };
  const net = trades.map((t) => t.net);
  const gross = trades.map((t) => t.gross);
  const total = net.reduce((a, b) => a + b, 0);
  const gw = net.filter((r) => r > 0).reduce((a, b) => a + b, 0);
  const gl = Math.abs(net.filter((r) => r <= 0).reduce((a, b) => a + b, 0));
  const half = Math.floor(n / 2);
  const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
  const sessions = {};
  for (const t of trades) sessions[t.session] = (sessions[t.session] || 0) + 1;
  return {
    n,
    winRate: (net.filter((r) => r > 0).length / n) * 100,
    total,
    netMean: total / n,
    grossMean: mean(gross),
    pf: gl > 0 ? gw / gl : null,
    costMean: mean(trades.map((t) => spread / t.risk)),
    stopMean: mean(trades.map((t) => t.risk)),
    first: mean(net.slice(0, half)),
    second: mean(net.slice(half)),
    sessions,
    spread,
  };
}

/* ------------------------------------------------- cassure + pullback (or M15) */

function signalsCassure(S) {
  const E = S.M15;
  const H = S.H1;
  const SW = swings(E.cs);
  const SW1 = swings(H.cs);
  const out = [];
  let state = null;
  for (let i = 60; i < E.cs.length - 2; i++) {
    const c = E.cs[i];
    const jh = lastClosed(H.times, c.t, H.dur);
    if (jh < 40) continue;
    const bias = lastTwo(SW1, jh);
    if (bias.h1 === null || bias.h2 === null || bias.l1 === null || bias.l2 === null) continue;
    const up = bias.h1 > bias.h2 && bias.l1 > bias.l2;
    const down = bias.h1 < bias.h2 && bias.l1 < bias.l2;
    if (!up && !down) { state = null; continue; }
    const dir = up ? 'BUY' : 'SELL';
    const { hi: zh, lo: zl } = lastLevels(SW, i, 60);
    if (zh === null || zl === null) continue;
    if (zh - zl < 0.001 * c.c) continue;
    const a = E.atr[i];
    if (!Number.isFinite(a)) continue;
    const buffer = 0.1 * a;

    if (!state || state.dir !== dir) {
      if (dir === 'BUY' && c.c > zh) state = { dir, level: zh, at: i, range: zh - zl };
      else if (dir === 'SELL' && c.c < zl) state = { dir, level: zl, at: i, range: zh - zl };
      else continue;
      continue;
    }
    if (i - state.at > 12) { state = null; continue; }
    const touched = dir === 'BUY' ? c.l <= state.level + buffer : c.h >= state.level - buffer;
    const held = dir === 'BUY' ? c.c > state.level : c.c < state.level;
    const w = wick(c);
    const rejection = touched && held && (dir === 'BUY' ? w.bottom >= 0.4 : w.top >= 0.4);
    if (!rejection) continue;
    /* BOS dans les trois bougies qui suivent le rejet, comme le module live. */
    let bosAt = null;
    for (let j = i + 1; j <= Math.min(i + 3, E.cs.length - 2); j++) {
      if (dir === 'BUY' ? E.cs[j].c > c.h : E.cs[j].c < c.l) { bosAt = j; break; }
    }
    if (bosAt === null) { state = null; continue; }
    const stop = dir === 'BUY' ? Math.min(c.l, state.level) - buffer : Math.max(c.h, state.level) + buffer;
    const tp = dir === 'BUY' ? state.level + state.range : state.level - state.range;
    out.push({ i: bosAt, dir, sl: stop, tp });
    state = null;
  }
  return out;
}

/* ------------------------------------------------------------------ exécution */

const spreads = read(`${ROOT}/multi/spreads.json`);
const SYMBOLS = (process.env.LAB_SYMBOLS || 'frxXAUUSD,frxEURUSD,frxGBPUSD,frxUSDJPY,cryBTCUSD,R_50,R_25,R_75,R_10,R_100').split(',');
const results = [];

for (const symbol of SYMBOLS) {
  const m5 = load(symbol, 'M5');
  const m15 = load(symbol, 'M15');
  const spread = spreads[symbol] && spreads[symbol].spread;
  if (!m5 || !m15 || m15.length < 2000 || !Number.isFinite(spread)) {
    results.push({ symbol, skipped: true, label: 'données insuffisantes', m5: m5 ? m5.length : 0, m15: m15 ? m15.length : 0 });
    continue;
  }
  const S = {
    M5: series(m5, 300),
    M15: series(m15, 900),
    H1: series(aggregate(m15, 3600), 3600),
    H4: series(aggregate(m15, 14400), 14400),
  };
  const SW = {};
  for (const [name, s] of Object.entries(S)) SW[name] = swings(s.cs);

  const configs = [
    { label: 'H4 sens / H1 zones / M15 déclencheur', entry: 'M15', zone: 'H1', bias: 'H4', maxCandles: 96 },
    /* Règle live transposée : H1 sens / M15 zones / M5 déclencheur (M1 indisponible). */
    { label: 'H1 sens / M15 zones / M5 déclencheur', entry: 'M5', zone: 'M15', bias: 'H1', maxCandles: 96 },
  ];
  for (const cfg of configs) {
    const signals = signalsPR(S, SW, cfg.entry, cfg.zone, cfg.bias);
    const sim = simulate(signals, S, cfg.entry, spread, { tpMode: 'zone', maxCandles: cfg.maxCandles });
    const m = metrics(sim.trades, spread);
    results.push({
      symbol, label: cfg.label,
      signals: signals.length, horsBande: sim.horsBande,
      excluded: m.n > 0 && m.costMean > MAX_COST_R, ...m,
      days: (m15.at(-1).t - m15[0].t) / 86400,
      from: m15[0].t, to: m15.at(-1).t,
    });
  }
}

/* Or, une couche plus bas : sens M15, zones M5, déclencheur M5. */
{
  const m5 = load('frxXAUUSD', 'M5');
  const m15 = load('frxXAUUSD', 'M15');
  const spread = spreads.frxXAUUSD && spreads.frxXAUUSD.spread;
  if (m5 && m15 && Number.isFinite(spread)) {
    const S = {
      M5: series(m5, 300),
      M15: series(m15, 900),
      H1: series(aggregate(m15, 3600), 3600),
      H4: series(aggregate(m15, 14400), 14400),
    };
    const SW = {};
    for (const [name, s] of Object.entries(S)) SW[name] = swings(s.cs);
    const signals = signalsPR(S, SW, 'M5', 'M5', 'M15');
    const sim = simulate(signals, S, 'M5', spread, { tpMode: 'zone', maxCandles: 96 });
    const m = metrics(sim.trades, spread);
    results.push({
      symbol: 'frxXAUUSD', label: 'or M15 sens / M5 zones / M5 déclencheur',
      signals: signals.length, horsBande: sim.horsBande, excluded: m.n > 0 && m.costMean > MAX_COST_R, ...m,
    });

    /* Contrôle : même or, bande 15–25 USD du labo 3, pour vérifier que la
       méthode donne bien les mêmes chiffres que la référence. */
    const signalsM15 = signalsPR(S, SW, 'M15', 'H1', 'H4');
    const bandGold = [15 / S.M15.atrMed, 25 / S.M15.atrMed];
    const simBand = simulate(signalsM15, S, 'M15', spread, { tpMode: 'zone', maxCandles: 96, band: bandGold });
    const mBand = metrics(simBand.trades, spread);
    results.push({
      symbol: 'frxXAUUSD', label: 'or contrôle bande 15–25 USD (labo 3)',
      signals: signalsM15.length, horsBande: simBand.horsBande, excluded: mBand.n > 0 && mBand.costMean > MAX_COST_R, ...mBand,
    });

    /* Variante cassure : mesurée sur l'or M15, méthode du labo. */
    const S15 = {
      M15: series(m15, 900),
      H1: series(aggregate(m15, 3600), 3600),
    };
    const cass = signalsCassure(S15);
    const simC = simulate(cass, S15, 'M15', spread, { tpMode: 'zone', maxCandles: 32 });
    const mc = metrics(simC.trades, spread);
    results.push({
      symbol: 'frxXAUUSD', label: 'or M15 cassure + pullback',
      signals: cass.length, horsBande: simC.horsBande, excluded: mc.n > 0 && mc.costMean > MAX_COST_R, ...mc,
    });

    /* Même cassure, arrêts limités à la bande 15–25 USD du labo 3. */
    const simCB = simulate(cass, S15, 'M15', spread, { tpMode: 'zone', maxCandles: 32, band: [15 / S15.M15.atrMed, 25 / S15.M15.atrMed] });
    const mcB = metrics(simCB.trades, spread);
    results.push({
      symbol: 'frxXAUUSD', label: 'or cassure, bande 15–25 USD',
      signals: cass.length, horsBande: simCB.horsBande, excluded: mcB.n > 0 && mcB.costMean > MAX_COST_R, ...mcB,
    });
  }
}

/* ------------------------------------------------------------------ affichage */

const f2 = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d).replace('.', ',') : '—');
const pct = (v) => (Number.isFinite(v) ? `${Math.round(v)} %` : '—');

console.log('\n=== Comparatif 12 mois (net = brut - coût du spread) ===');
console.log('instrument  configuration                       4/4   tr  tr/mois  stop      coût R   brut R   net R    PF   1re/2e moitié      sessions');
for (const r of results) {
  if (r.skipped) { console.log(`${r.symbol.padEnd(10)}  ${String(r.label).padEnd(34)} — données insuffisantes`); continue; }
  if (r.excluded) {
    console.log(`${r.symbol.padEnd(10)}  ${r.label.padEnd(34)} ${String(r.signals).padStart(4)} ${String(r.n).padStart(4)}   ÉCARTÉ : coût ${f2(r.costMean, 3)} R > ${f2(MAX_COST_R, 2)} R`);
    continue;
  }
  const sessions = Object.entries(r.sessions || {}).map(([k, v]) => `${k.slice(0, 3)} ${Math.round((100 * v) / r.n)}%`).join(' ');
  console.log([
    r.symbol.padEnd(10),
    r.label.padEnd(34),
    String(r.signals).padStart(4),
    String(r.n).padStart(4),
    f2(r.n / MONTHS, 1).padStart(7),
    f2(r.stopMean, 2).padStart(8),
    f2(r.costMean, 3).padStart(8),
    f2(r.grossMean, 3).padStart(8),
    f2(r.netMean, 3).padStart(8),
    f2(r.pf, 2).padStart(6),
    `${f2(r.first, 2)} / ${f2(r.second, 2)}`.padStart(16),
    sessions,
  ].join(' '));
}

writeFileSync(`${ROOT}/lab4.json`, JSON.stringify(results, null, 2));
console.log(`\nécrit ${ROOT}/lab4.json`);
