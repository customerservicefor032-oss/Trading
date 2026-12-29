/**
 * Audit ciblé — moteur GOLD, mode M15, SELL uniquement, objectif 2 R.
 *
 *   node research/gold/m15-sell.mjs
 *
 * Moteur inchangé. Aucune alerte, aucun ordre.
 *
 * Deux séries :
 *   XAUUSD (Deriv, 362 j)  → série où l'hypothèse SELL a été formée. ÉCHANTILLON.
 *   XAUT   (Bitfinex, 5,9 ans, jeton adossé à l'or) → période antérieure jamais
 *          examinée. HORS ÉCHANTILLON, avec les limites d'un proxy.
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_ANALYSIS_SETTINGS,
  MODES,
  STATE,
  aggregate,
  analyze,
} from '../../GoldSniperPro_Web/js/analysis.js';
import { atr } from '../../GoldSniperPro_Web/js/engine.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'report');
const MODE = 'M15_SCALPING';
const TP_R = 2;
const CAPITAL_USD = 50;
const RISK_PERCENT = 0.5;
const SPREAD = 0.3;
const SLICE = 600;
const HOLD_HOURS = 24;

const load = (path) => {
  const raw = readFileSync(path);
  const rows = JSON.parse(gunzipSync(raw).toString());
  const candles = rows.map(([e, o, h, l, c]) => ({ epochSeconds: e, open: o, high: h, low: l, close: c }));
  return { candles, hash: createHash('sha256').update(JSON.stringify(rows.map((r) => r[0]))).digest('hex') };
};

function indexAtOrBefore(series, tf, t) {
  let lo = 0;
  let hi = series.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].epochSeconds + tf <= t) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

/** Confirme que la série est propre : ordre, doublons, OHLC, bougies closes. */
function validate(candles, tf, label) {
  const problems = [];
  const now = Math.floor(Date.now() / 1000);
  for (let i = 1; i < candles.length; i += 1) {
    if (candles[i].epochSeconds <= candles[i - 1].epochSeconds) problems.push(`ordre ${i}`);
    if (candles[i].high < candles[i].low) problems.push(`high<low ${i}`);
    if (candles[i].high < Math.max(candles[i].open, candles[i].close) - 1e-9) problems.push(`high<corps ${i}`);
    if (candles[i].low > Math.min(candles[i].open, candles[i].close) + 1e-9) problems.push(`low>corps ${i}`);
  }
  const open = candles.filter((c) => c.epochSeconds + tf > now).length;
  if (open) problems.push(`${open} bougie(s) non clôturée(s)`);
  console.log(`${label} : ${candles.length} bougies · ${problems.length ? problems.length + ' PROBLÈME(S) : ' + problems.slice(0, 3).join(', ') : 'intègre'}`);
  return problems;
}

/** Exécute le moteur, ne retient que les confirmations SELL. */
function scan({ entry, entryTf, confirm, confirmTf, context, contextTf, from, to }) {
  const mode = MODES[MODE];
  const signals = [];
  let evaluations = 0;
  let lookAhead = 0;

  for (let i = 260; i < entry.length; i += 1) {
    const t = entry[i].epochSeconds + entryTf;
    if (t < from || t > to) continue;

    const ci = indexAtOrBefore(confirm, confirmTf, t);
    const xi = indexAtOrBefore(context, contextTf, t);
    if (ci < 0 || xi < 0) continue;

    const e = entry.slice(Math.max(0, i - SLICE + 1), i + 1);
    const c = confirm.slice(Math.max(0, ci - SLICE + 1), ci + 1);
    const x = context.slice(Math.max(0, xi - SLICE + 1), xi + 1);

    if (e.at(-1).epochSeconds + entryTf > t) lookAhead += 1;
    if (c.at(-1).epochSeconds + confirmTf > t) lookAhead += 1;
    if (x.at(-1).epochSeconds + contextTf > t) lookAhead += 1;

    const snapshot = analyze({
      modeKey: MODE,
      entryCandles: e,
      confirmCandles: c,
      contextCandles: x,
      bid: entry[i].close - SPREAD / 2,
      ask: entry[i].close + SPREAD / 2,
      nowEpochSeconds: t,
      quoteAgeSeconds: 0,
      capitalUsd: CAPITAL_USD,
      riskPercent: RISK_PERCENT,
      settings: DEFAULT_ANALYSIS_SETTINGS,
    });

    evaluations += 1;
    if (snapshot.state !== STATE.CONFIRME || !snapshot.levels) continue;
    if (snapshot.direction !== 'SELL') continue;
    signals.push({
      epoch: t,
      entryIndex: i,
      close: entry[i].close,
      stop: snapshot.levels.stopLoss,
      target: entry[i].close - TP_R * snapshot.levels.riskPerUnit,
      risk: snapshot.levels.riskPerUnit,
      score: snapshot.score,
      lots: snapshot.levels.lots,
    });
  }
  return { signals, evaluations, lookAhead };
}

/** Simule les sorties sur une série de cotation donnée. */
function simulate(signals, series, tf) {
  const maxHold = Math.round((HOLD_HOURS * 3600) / tf);
  const trades = [];
  let open = null;
  let lastExit = -1;

  const step = (from, to) => {
    for (let j = from; j <= to; j += 1) {
      const candle = series[j];
      if (!candle) break;
      const hitStop = candle.high >= open.stop;
      const hitTarget = candle.low <= open.target;
      if (hitStop || hitTarget) {
        open.exit = hitStop ? 'STOP' : 'TARGET';
        open.exitPrice = hitStop ? open.stop : open.target;
        return j;
      }
      if (j - open.entryIndex >= maxHold) {
        open.exit = 'EXPIRATION';
        open.exitPrice = candle.close;
        return j;
      }
    }
    return null;
  };

  for (const signal of signals) {
    // Indice de la bougie d'entrée dans la série de cotation utilisée pour les sorties.
    const entryIdx = indexAtOrBefore(series, tf, signal.epoch);
    if (entryIdx < 0) continue;

    if (open) {
      const at = indexAtOrBefore(series, tf, signal.epoch) - 1;
      const end = step(open.scanned + 1, at);
      if (end !== null) { trades.push(open); lastExit = end; open = null; }
      else if (at >= 0) open.scanned = at;
    }
    if (open) continue;
    if (entryIdx <= lastExit) continue;
    open = { ...signal, entryIndex: entryIdx, scanned: entryIdx, exit: null, exitPrice: null };
  }
  if (open) {
    const end = step(open.scanned + 1, series.length - 1);
    if (end === null) { open.exit = 'EXPIRATION'; open.exitPrice = series.at(-1).close; }
    trades.push(open);
  }

  for (const trade of trades) {
    trade.grossR = (trade.close - trade.exitPrice) / trade.risk;
  }
  return trades;
}

const COSTS = [
  { id: 'S0', price: 0, label: 'brut' },
  { id: 'S1', price: 0.3, label: 'spread 0,30' },
  { id: 'S2', price: 1.0, label: 'spread 0,60 + slippage 0,40' },
  { id: 'S3', price: 2.0, label: 'spread 1,20 + slippage 0,80' },
];

function stats(trades, cost) {
  const rs = trades.map((t) => t.grossR - cost / t.risk);
  if (!rs.length) return { n: 0 };
  const wins = rs.filter((r) => r > 0);
  const losses = rs.filter((r) => r <= 0);
  const gp = wins.reduce((s, r) => s + r, 0);
  const gl = Math.abs(losses.reduce((s, r) => s + r, 0));
  const mean = rs.reduce((s, r) => s + r, 0) / rs.length;
  const sd = Math.sqrt(rs.reduce((s, r) => s + (r - mean) ** 2, 0) / (rs.length - 1));
  let equity = 0;
  let peak = 0;
  let dd = 0;
  let streak = 0;
  let worst = 0;
  for (const r of rs) {
    equity += r;
    if (equity > peak) peak = equity;
    if (peak - equity > dd) dd = peak - equity;
    if (r < 0) { streak += 1; if (streak > worst) worst = streak; } else streak = 0;
  }
  return {
    n: rs.length,
    winRate: wins.length / rs.length,
    profitFactor: gl > 0 ? gp / gl : Infinity,
    netR: equity,
    expectancyR: mean,
    tStat: sd > 0 ? mean / (sd / Math.sqrt(rs.length)) : 0,
    maxDrawdownR: dd,
    worstLosingStreak: worst,
    meanRiskUsd: trades.reduce((s, t) => s + t.risk, 0) / trades.length,
  };
}

function mulberry32(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Placebo 1 : entrées aléatoires, même structure de stop. */
function placeboRandom(series, atrSeries, count, tf, seed) {
  const rand = mulberry32(seed);
  const maxHold = Math.round((HOLD_HOURS * 3600) / tf);
  const out = [];
  for (let k = 0; k < count; k += 1) {
    const i = 600 + Math.floor(rand() * (series.length - 900));
    const a = atrSeries[i];
    if (!Number.isFinite(a) || a <= 0) continue;
    const risk = 1.5 * a;
    const entry = series[i].close;
    const stop = entry + risk;
    const target = entry - TP_R * risk;
    let r = null;
    for (let j = i + 1; j <= Math.min(i + maxHold, series.length - 1); j += 1) {
      if (series[j].high >= stop) { r = -1; break; }
      if (series[j].low <= target) { r = TP_R; break; }
    }
    if (r === null) {
      const last = Math.min(i + maxHold, series.length - 1);
      r = (entry - series[last].close) / risk;
    }
    out.push(r);
  }
  return out;
}

/** Placebo 2 : on garde les signaux réels mais on décale leur horodatage. */
function placeboShift(signals, series, tf, shiftBars, seed) {
  const rand = mulberry32(seed);
  const maxHold = Math.round((HOLD_HOURS * 3600) / tf);
  const out = [];
  for (const signal of signals) {
    const offset = Math.round((rand() * 2 - 1) * shiftBars);
    const base = indexAtOrBefore(series, tf, signal.epoch);
    const i = base + offset;
    if (i < 300 || i >= series.length - maxHold - 5) continue;
    const entry = series[i].close;
    const stop = entry + signal.risk;
    const target = entry - TP_R * signal.risk;
    let r = null;
    for (let j = i + 1; j <= Math.min(i + maxHold, series.length - 1); j += 1) {
      if (series[j].high >= stop) { r = -1; break; }
      if (series[j].low <= target) { r = TP_R; break; }
    }
    if (r === null) r = (entry - series[Math.min(i + maxHold, series.length - 1)].close) / signal.risk;
    out.push(r);
  }
  return out;
}

function describe(rs) {
  if (!rs.length) return { n: 0 };
  const wins = rs.filter((r) => r > 0);
  const losses = rs.filter((r) => r <= 0);
  const gp = wins.reduce((s, r) => s + r, 0);
  const gl = Math.abs(losses.reduce((s, r) => s + r, 0));
  const mean = rs.reduce((s, r) => s + r, 0) / rs.length;
  const sd = Math.sqrt(rs.reduce((s, r) => s + (r - mean) ** 2, 0) / (rs.length - 1));
  return { n: rs.length, winRate: wins.length / rs.length, profitFactor: gl > 0 ? gp / gl : Infinity, meanR: mean, tStat: sd > 0 ? mean / (sd / Math.sqrt(rs.length)) : 0 };
}

function welch(a, b) {
  const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const variance = (xs) => { const m = mean(xs); return xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1); };
  const se = Math.sqrt(variance(a) / a.length + variance(b) / b.length);
  return se > 0 ? (mean(a) - mean(b)) / se : 0;
}

const line = (label, s) => `  ${label.padEnd(22)} ${String(s.n).padStart(4)} trades · ${(s.winRate * 100).toFixed(1).padStart(5)} % · PF ${s.profitFactor.toFixed(2)} · ${s.netR.toFixed(1).padStart(7)} R · t ${s.tStat.toFixed(2)} · DD ${s.maxDrawdownR.toFixed(1)} R · série ${s.worstLosingStreak}`;

/* ------------------------------------------------------------------ */

const report = { generatedAt: new Date().toISOString(), mode: MODE, direction: 'SELL', targetR: TP_R, series: {}, placebo: {}, multipleTesting: {} };

const usd = load(join(HERE, 'data', 'xauusd-m5.json.gz'));
const xaut = load(join(HERE, 'data', 'xaut-m15.json.gz'));

console.log('=== INTÉGRITÉ DES SÉRIES ===');
const p1 = validate(usd.candles, 300, 'XAUUSD M5 (Deriv)');
const p2 = validate(xaut.candles, 900, 'XAUT M15 (Bitfinex)');
if (p1.length || p2.length) { console.error('séries refusées'); process.exit(1); }

const usdM15 = aggregate(usd.candles, 300, 900);
const usdH1 = aggregate(usdM15, 900, 3600);
const usdH4 = aggregate(usdH1, 3600, 14400);
const usdAtr15 = atr(usdM15, 14);

const xautH1 = aggregate(xaut.candles, 900, 3600);
const xautH4 = aggregate(xautH1, 3600, 14400);
const xautAtr = atr(xaut.candles, 14);

const usdFrom = usd.candles[0].epochSeconds;
const usdTo = usd.candles.at(-1).epochSeconds + 300;
const xautFrom = xaut.candles[0].epochSeconds;
const xautTo = xaut.candles.at(-1).epochSeconds + 900;

console.log('\n=== SÉRIE PRINCIPALE — XAUUSD (hypothèse formée ici) ===');
const usdScan = scan({ entry: usdM15, entryTf: 900, confirm: usdH1, confirmTf: 3600, context: usdH4, contextTf: 14400, from: usdFrom, to: usdTo });
console.log(`  ${usdScan.evaluations} évaluations · ${usdScan.signals.length} SELL confirmés · look-ahead ${usdScan.lookAhead}`);
const usdTrades = simulate(usdScan.signals, usd.candles, 300);
report.series.XAUUSD = { hash: usd.hash, evaluations: usdScan.evaluations, lookAhead: usdScan.lookAhead, signals: usdScan.signals.length, trades: usdTrades.length, scenarios: {},
  tradeList: usdTrades.map((t) => ({ epoch: t.epoch, risk: t.risk, grossR: t.grossR, exit: t.exit })) };
for (const cost of COSTS) {
  const s = stats(usdTrades, cost.price);
  report.series.XAUUSD.scenarios[cost.id] = s;
  console.log(line(`${cost.id} ${cost.label}`, s));
}

console.log('\n=== SÉRIE HORS ÉCHANTILLON — XAUT, antérieur à la découverte ===');
const cutoff = Date.UTC(2025, 11, 22) / 1000;
const xautScan = scan({ entry: xaut.candles, entryTf: 900, confirm: xautH1, confirmTf: 3600, context: xautH4, contextTf: 14400, from: xautFrom, to: cutoff });
console.log(`  ${xautScan.evaluations} évaluations · ${xautScan.signals.length} SELL confirmés · look-ahead ${xautScan.lookAhead}`);
const xautTrades = simulate(xautScan.signals, xaut.candles, 900);
report.series.XAUT_OOS = { hash: xaut.hash, from: new Date(xautFrom * 1000).toISOString(), to: new Date(cutoff * 1000).toISOString(), evaluations: xautScan.evaluations, lookAhead: xautScan.lookAhead, signals: xautScan.signals.length, trades: xautTrades.length, scenarios: {}, byYear: {},
  tradeList: xautTrades.map((t) => ({ epoch: t.epoch, risk: t.risk, grossR: t.grossR, exit: t.exit })) };
for (const cost of COSTS) {
  const s = stats(xautTrades, cost.price);
  report.series.XAUT_OOS.scenarios[cost.id] = s;
  console.log(line(`${cost.id} ${cost.label}`, s));
}

console.log('  par année (S2) :');
const years = [...new Set(xautTrades.map((t) => new Date(t.epoch * 1000).getUTCFullYear()))].sort();
for (const year of years) {
  const subset = xautTrades.filter((t) => new Date(t.epoch * 1000).getUTCFullYear() === year);
  const s = stats(subset, 1.0);
  report.series.XAUT_OOS.byYear[year] = s;
  if (s.n) console.log(line(String(year), s));
}

/* Placebo */
console.log('\n=== PLACEBO ===');
const usdPlacebo = placeboRandom(usd.candles, atr(usd.candles, 14), usdTrades.length * 4, 300, 7717);
const usdShift = placeboShift(usdScan.signals, usd.candles, 300, 24, 991);
const xautPlacebo = placeboRandom(xaut.candles, xautAtr, xautTrades.length * 4, 900, 3313);
const xautShift = placeboShift(xautScan.signals, xaut.candles, 900, 24, 5521);

for (const [label, real, rand, shift] of [
  ['XAUUSD', usdTrades.map((t) => t.grossR), usdPlacebo, usdShift],
  ['XAUT', xautTrades.map((t) => t.grossR), xautPlacebo, xautShift],
]) {
  const r = describe(real);
  const a = describe(rand);
  const b = describe(shift);
  report.placebo[label] = { real: r, random: a, shifted: b, welchRandom: welch(real, rand), welchShift: welch(real, shift) };
  console.log(`  ${label}`);
  console.log(`    réel        ${String(r.n).padStart(4)} · ${(r.winRate * 100).toFixed(1)} % · moy ${r.meanR.toFixed(4)} R · t ${r.tStat.toFixed(2)}`);
  console.log(`    aléatoire   ${String(a.n).padStart(4)} · ${(a.winRate * 100).toFixed(1)} % · moy ${a.meanR.toFixed(4)} R`);
  console.log(`    décalé      ${String(b.n).padStart(4)} · ${(b.winRate * 100).toFixed(1)} % · moy ${b.meanR.toFixed(4)} R`);
  console.log(`    Welch réel vs aléatoire ${welch(real, rand).toFixed(2)} · réel vs décalé ${welch(real, shift).toFixed(2)}`);
}

/* Comparaisons multiples */
const tests = 12;
const z = 2.394;
report.multipleTesting = { implicitTests: tests, bonferroniZ: z, note: '2 modes × 3 objectifs, puis 2 sens = 12 tests implicites' };
console.log('\n=== COMPARAISONS MULTIPLES ===');
console.log(`  tests implicites : ${tests} (2 modes × 3 objectifs × 2 sens)`);
console.log(`  seuil corrigé (Bonferroni, 5 %) : t ≥ ${z}`);

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'm15-sell.json'), JSON.stringify(report, null, 2));
console.log('\nrapport : research/gold/report/m15-sell.json');
