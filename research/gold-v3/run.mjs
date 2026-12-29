/**
 * Gold Sniper Pro V3 — exécution de l'étude.
 *
 *   node research/gold-v3/run.mjs
 *
 * Applique spec.json à la lettre. Aucun fichier de production modifié,
 * aucune alerte, aucun ordre.
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { aggregate } from '../../GoldSniperPro_Web/js/analysis.js';
import { atr } from '../../GoldSniperPro_Web/js/engine.js';
import { prepare, detect, sessionOfUtc } from './concepts.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SPEC = JSON.parse(readFileSync(join(HERE, 'spec.json'), 'utf8'));
const SPEC_HASH = createHash('sha256').update(readFileSync(join(HERE, 'spec.json'))).digest('hex');

const CONCEPTS = SPEC.concepts;
const STOP_ATR = 1.5;
const TARGET_R = 2.0;
const HOLD_HOURS = 24;
const COSTS = [0, 0.3, 1.0, 2.0];

const load = (path) => {
  const raw = readFileSync(path);
  const rows = JSON.parse(gunzipSync(raw).toString());
  return {
    candles: rows.map(([e, o, h, l, c]) => ({ epochSeconds: e, open: o, high: h, low: l, close: c })),
    hash: createHash('sha256').update(JSON.stringify(rows.map((r) => r[0]))).digest('hex'),
  };
};

/* ---------- simulation ---------- */

function simulate(signals, series, tf, dir) {
  const hold = Math.round((HOLD_HOURS * 3600) / tf);
  const trades = [];
  let open = null;
  let lastExit = -1;

  const step = (from, to) => {
    for (let j = from; j <= to; j += 1) {
      const candle = series[j];
      if (!candle) break;
      const hitStop = dir === 1 ? candle.low <= open.stop : candle.high >= open.stop;
      const hitTarget = dir === 1 ? candle.high >= open.target : candle.low <= open.target;
      if (hitStop || hitTarget) {
        open.exit = hitStop ? 'STOP' : 'TARGET';
        open.exitPrice = hitStop ? open.stop : open.target;
        return j;
      }
      if (j - open.entryIndex >= hold) {
        open.exit = 'EXPIRATION';
        open.exitPrice = candle.close;
        return j;
      }
    }
    return null;
  };

  for (const signal of signals) {
    if (open) {
      const end = step(open.scanned + 1, signal.index - 1);
      if (end !== null) { trades.push(open); lastExit = end; open = null; }
      else open.scanned = signal.index - 1;
    }
    if (open) continue;
    if (signal.index <= lastExit) continue;
    open = {
      ...signal,
      entryIndex: signal.index,
      scanned: signal.index,
      stop: signal.close - dir * STOP_ATR * signal.atr,
      target: signal.close + dir * TARGET_R * STOP_ATR * signal.atr,
      exit: null,
      exitPrice: null,
    };
  }
  if (open) {
    const end = step(open.scanned + 1, series.length - 1);
    if (end === null) { open.exit = 'EXPIRATION'; open.exitPrice = series.at(-1).close; }
    trades.push(open);
  }

  for (const trade of trades) {
    const risk = Math.abs(trade.close - trade.stop);
    trade.risk = risk;
    trade.grossR = ((dir === 1 ? trade.exitPrice - trade.close : trade.close - trade.exitPrice)) / risk;
  }
  return trades;
}

function stats(trades, cost) {
  const rs = trades.map((t) => t.grossR - cost / t.risk);
  if (!rs.length) return { n: 0, winRate: 0, profitFactor: 0, netR: 0, expectancyR: 0, tStat: 0, maxDrawdownR: 0, worstStreak: 0 };
  const wins = rs.filter((r) => r > 0);
  const losses = rs.filter((r) => r <= 0);
  const gp = wins.reduce((s, r) => s + r, 0);
  const gl = Math.abs(losses.reduce((s, r) => s + r, 0));
  const mean = rs.reduce((s, r) => s + r, 0) / rs.length;
  const sd = Math.sqrt(rs.reduce((s, r) => s + (r - mean) ** 2, 0) / (rs.length - 1));
  let eq = 0, peak = 0, dd = 0, streak = 0, worst = 0;
  for (const r of rs) {
    eq += r;
    if (eq > peak) peak = eq;
    if (peak - eq > dd) dd = peak - eq;
    if (r < 0) { streak += 1; if (streak > worst) worst = streak; } else streak = 0;
  }
  return {
    n: rs.length,
    winRate: wins.length / rs.length,
    profitFactor: gl > 0 ? gp / gl : Infinity,
    netR: eq,
    expectancyR: mean,
    tStat: sd > 0 ? mean / (sd / Math.sqrt(rs.length)) : 0,
    maxDrawdownR: dd,
    worstStreak: worst,
  };
}

const mulberry32 = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

function placebo(series, tf, count, dir, seed) {
  const rand = mulberry32(seed);
  const atrSeries = atr(series, 14);
  const hold = Math.round((HOLD_HOURS * 3600) / tf);
  const out = [];
  for (let k = 0; k < count; k += 1) {
    const i = 260 + Math.floor(rand() * (series.length - 400));
    const a = atrSeries[i];
    if (!Number.isFinite(a) || a <= 0) continue;
    const risk = STOP_ATR * a;
    const entry = series[i].close;
    const stop = entry - dir * risk;
    const target = entry + dir * TARGET_R * risk;
    let r = null;
    for (let j = i + 1; j <= Math.min(i + hold, series.length - 1); j += 1) {
      if (dir === 1 ? series[j].low <= stop : series[j].high >= stop) { r = -1; break; }
      if (dir === 1 ? series[j].high >= target : series[j].low <= target) { r = TARGET_R; break; }
    }
    if (r === null) r = ((dir === 1 ? series.at(Math.min(i + hold, series.length - 1)).close - entry : entry - series.at(Math.min(i + hold, series.length - 1)).close)) / risk;
    out.push(r);
  }
  return out;
}

const describe = (rs) => {
  if (!rs.length) return { n: 0 };
  const w = rs.filter((r) => r > 0);
  const l = rs.filter((r) => r <= 0);
  const gp = w.reduce((s, r) => s + r, 0);
  const gl = Math.abs(l.reduce((s, r) => s + r, 0));
  const mean = rs.reduce((s, r) => s + r, 0) / rs.length;
  const sd = Math.sqrt(rs.reduce((s, r) => s + (r - mean) ** 2, 0) / (rs.length - 1));
  return { n: rs.length, winRate: w.length / rs.length, profitFactor: gl > 0 ? gp / gl : Infinity, meanR: mean, tStat: sd > 0 ? mean / (sd / Math.sqrt(rs.length)) : 0 };
};

const welch = (a, b) => {
  const mean = (x) => x.reduce((s, v) => s + v, 0) / x.length;
  const variance = (x) => { const m = mean(x); return x.reduce((s, v) => s + (v - m) ** 2, 0) / (x.length - 1); };
  const se = Math.sqrt(variance(a) / a.length + variance(b) / b.length);
  return se > 0 ? (mean(a) - mean(b)) / se : 0;
};

/* ---------- exécution sur une série ---------- */

function study(label, candles, tf, context, periods) {
  const ctx = prepare(candles, tf, context);
  const result = { label, candles: candles.length, concepts: {} };

  const collect = (concept, dir, filter) => {
    const signals = [];
    for (let i = 260; i < candles.length; i += 1) {
      const detected = detect(concept, ctx, i);
      if (!detected || detected.dir !== dir) continue;
      if (filter && !filter(i)) continue;
      signals.push({ index: i, epoch: candles[i].epochSeconds + tf, close: candles[i].close, atr: ctx.atrSeries[i], reason: detected.reason });
    }
    return signals;
  };

  for (const concept of CONCEPTS) {
    result.concepts[concept] = {};
    for (const dir of [1, -1]) {
      const key = dir === 1 ? 'BUY' : 'SELL';
      const signals = collect(concept, dir);
      const entry = { signals: signals.length, periods: {} };
      for (const [name, [from, to]] of Object.entries(periods)) {
        const subset = signals.filter((s) => s.epoch >= from && s.epoch < to);
        const trades = simulate(subset, candles, tf, dir);
        entry.periods[name] = {
          trades: trades.length,
          S0: stats(trades, COSTS[0]),
          S1: stats(trades, COSTS[1]),
          S2: stats(trades, COSTS[2]),
          S3: stats(trades, COSTS[3]),
        };
      }
      result.concepts[concept][key] = entry;
    }
  }

  // Tests de session sur BOS
  result.sessions = {};
  for (const [name, predicate] of [
    ['LONDRES', (i) => sessionOfUtc(candles[i].epochSeconds) === 'LONDRES'],
    ['NEWYORK', (i) => sessionOfUtc(candles[i].epochSeconds) === 'NEWYORK'],
  ]) {
    result.sessions[name] = {};
    for (const dir of [1, -1]) {
      const key = dir === 1 ? 'BUY' : 'SELL';
      const signals = collect('BOS', dir, predicate);
      const entry = { signals: signals.length, periods: {} };
      for (const [periodName, [from, to]] of Object.entries(periods)) {
        const subset = signals.filter((s) => s.epoch >= from && s.epoch < to);
        const trades = simulate(subset, candles, tf, dir);
        entry.periods[periodName] = { trades: trades.length, S0: stats(trades, 0), S2: stats(trades, 1.0) };
      }
      result.sessions[name][key] = entry;
    }
  }

  // Placebo sur le développement
  const devTrades = Object.values(result.concepts).reduce((sum, c) => sum + c.BUY.periods.dev.trades + c.SELL.periods.dev.trades, 0);
  result.placebo = {
    BUY: describe(placebo(candles.filter((c) => c.epochSeconds >= periods.dev[0] && c.epochSeconds < periods.dev[1]), tf, Math.max(200, devTrades), 1, 4242)),
    SELL: describe(placebo(candles.filter((c) => c.epochSeconds >= periods.dev[0] && c.epochSeconds < periods.dev[1]), tf, Math.max(200, devTrades), -1, 8484)),
  };

  return result;
}

/* ---------- programme ---------- */

const usd = load(join(HERE, '..', 'gold', 'data', 'xauusd-m5.json.gz'));
const m15 = aggregate(usd.candles, 300, 900);
const h1 = aggregate(m15, 900, 3600);
const h4 = aggregate(h1, 3600, 14400);

const from = m15[0].epochSeconds;
const to = m15.at(-1).epochSeconds + 900;
const span = to - from;
const periods = {
  dev: [from, from + 0.4 * span],
  val: [from + 0.4 * span, from + 0.7 * span],
  test: [from + 0.7 * span, to],
};

console.log('=== GOLD V3 — ÉTUDE DES CONCEPTS ===');
console.log(`spécification : ${SPEC_HASH.slice(0, 16)}…`);
console.log(`XAUUSD M15 : ${m15.length} bougies · ${new Date(from * 1000).toISOString().slice(0, 10)} → ${new Date(to * 1000).toISOString().slice(0, 10)}`);
for (const [k, [a, b]] of Object.entries(periods)) {
  console.log(`  ${k.padEnd(5)} ${new Date(a * 1000).toISOString().slice(0, 10)} → ${new Date(b * 1000).toISOString().slice(0, 10)}`);
}

const primary = study('XAUUSD M15', m15, 900, { h1, h4 }, periods);

const row = (name, dir, entry) => {
  const d = entry.periods.dev.S2;
  const v = entry.periods.val.S2;
  const t = entry.periods.test.S2;
  const f = (s) => (s.n ? `${String(s.n).padStart(3)} · ${(s.winRate * 100).toFixed(0).padStart(3)} % · PF ${s.profitFactor.toFixed(2)} · ${s.netR.toFixed(0).padStart(4)} R · t ${s.tStat.toFixed(2).padStart(5)}` : '  0 ·    — · PF   — ·    — R · t     —');
  return `${name.padEnd(20)} ${dir.padEnd(4)} │ ${f(d)} │ ${f(v)} │ ${f(t)}`;
};

console.log('\n=== RÉSULTATS PAR CONCEPT (coûts S2) ===');
console.log('concept              sens │ DÉVELOPPEMENT (40 %)              │ VALIDATION (30 %)                 │ TEST FINAL (30 %)');
for (const concept of CONCEPTS) {
  for (const dir of ['BUY', 'SELL']) {
    console.log(row(concept, dir, primary.concepts[concept][dir]));
  }
}

console.log('\n=== TESTS DE SESSION (sur BOS, coûts S2) ===');
for (const [name, entry] of Object.entries(primary.sessions)) {
  for (const dir of ['BUY', 'SELL']) console.log(row(`BOS + ${name}`, dir, entry[dir]));
}

console.log('\n=== PLACEBO (développement) ===');
console.log(`  BUY  aléatoire : ${primary.placebo.BUY.n} · ${(primary.placebo.BUY.winRate * 100).toFixed(1)} % · ${primary.placebo.BUY.meanR.toFixed(4)} R`);
console.log(`  SELL aléatoire : ${primary.placebo.SELL.n} · ${(primary.placebo.SELL.winRate * 100).toFixed(1)} % · ${primary.placebo.SELL.meanR.toFixed(4)} R`);

/* Sélection selon les seuils pré-enregistrés */
const devRules = SPEC.tests.seuils_developpement;
const valRules = SPEC.tests.seuils_validation;
const testRules = SPEC.tests.test_final;

const selected = [];
for (const concept of CONCEPTS) {
  for (const dir of ['BUY', 'SELL']) {
    const d = primary.concepts[concept][dir].periods.dev.S2;
    if (d.n >= devRules.trades_minimum && d.profitFactor >= devRules.profit_factor_minimum && d.tStat >= devRules.t_minimum && d.netR > 0) {
      selected.push({ concept, dir });
    }
  }
}

console.log('\n=== SÉLECTION ===');
console.log(`  seuils développement : ${devRules.trades_minimum} trades · PF ≥ ${devRules.profit_factor_minimum} · t ≥ ${devRules.t_minimum} · S2 > 0`);
console.log(`  concepts retenus : ${selected.length ? selected.map((s) => `${s.concept}/${s.dir}`).join(', ') : 'AUCUN'}`);

const validated = [];
for (const candidate of selected) {
  const v = primary.concepts[candidate.concept][candidate.dir].periods.val.S2;
  const ok = v.n >= valRules.trades_minimum && v.profitFactor >= valRules.profit_factor_minimum && v.tStat >= valRules.t_minimum && v.netR > 0;
  console.log(`  ${candidate.concept}/${candidate.dir} validation : ${v.n} trades · PF ${v.profitFactor.toFixed(2)} · t ${v.tStat.toFixed(2)} → ${ok ? 'passe' : 'rejeté'}`);
  if (ok) validated.push(candidate);
}

const finalResults = [];
for (const candidate of validated) {
  const t = primary.concepts[candidate.concept][candidate.dir].periods.test.S2;
  const ok = t.n >= testRules.trades_minimum && t.profitFactor >= testRules.profit_factor_minimum && t.tStat >= testRules.t_minimum && t.netR > 0;
  const trades = primary.concepts[candidate.concept][candidate.dir];
  const rs = [];
  finalResults.push({ ...candidate, ok, test: t });
  console.log(`  ${candidate.concept}/${candidate.dir} TEST FINAL : ${t.n} trades · PF ${t.profitFactor.toFixed(2)} · t ${t.tStat.toFixed(2)} → ${ok ? 'VALIDÉ' : 'NON VALIDÉ'}`);
}

/* ---------- corroboration : autre instrument réel + proxy long ---------- */
const gcf = load(join(HERE, 'data', 'gcf-h1.json.gz'));
const gcfH4 = aggregate(gcf.candles, 3600, 14400);
const gcfPeriods = (() => {
  const a = gcf.candles[0].epochSeconds;
  const b = gcf.candles.at(-1).epochSeconds + 3600;
  const sp = b - a;
  return { dev: [a, a + 0.4 * sp], val: [a + 0.4 * sp, a + 0.7 * sp], test: [a + 0.7 * sp, b] };
})();
const gcfStudy = study('GC=F H1', gcf.candles, 3600, { h1: gcf.candles, h4: gcfH4 }, gcfPeriods);

const xaut = load(join(HERE, '..', 'gold', 'data', 'xaut-m15.json.gz'));
const xH1 = aggregate(xaut.candles, 900, 3600);
const xH4 = aggregate(xH1, 3600, 14400);
const xautPeriods = (() => {
  const a = xaut.candles[0].epochSeconds;
  const b = xaut.candles.at(-1).epochSeconds + 900;
  const sp = b - a;
  return { dev: [a, a + 0.4 * sp], val: [a + 0.4 * sp, a + 0.7 * sp], test: [a + 0.7 * sp, b] };
})();
const xautStudy = study('XAUT M15', xaut.candles, 900, { h1: xH1, h4: xH4 }, xautPeriods);

console.log('\n=== CORROBORATION — or COMEX H1 (2024-07 → 2026-12, autre instrument) ===');
console.log('concept              sens │ DÉVELOPPEMENT                     │ VALIDATION                        │ TEST FINAL');
for (const concept of CONCEPTS) for (const dir of ['BUY', 'SELL']) console.log(row(concept, dir, gcfStudy.concepts[concept][dir]));

console.log('\n=== CONTRÔLE TERTIAIRE — XAUT M15 (proxy, densité 60 %) ===');
for (const concept of CONCEPTS) for (const dir of ['BUY', 'SELL']) console.log(row(concept, dir, xautStudy.concepts[concept][dir]));

console.log('\n=== EXPECTATION PAR TRADE EN DÉVELOPPEMENT vs HASARD ===');
console.log('concept              sens │ réel R/trade │ hasard R/trade │ écart');
for (const concept of CONCEPTS) {
  for (const dir of ['BUY', 'SELL']) {
    const e = primary.concepts[concept][dir].periods.dev.S2;
    const base = primary.placebo[dir].meanR;
    if (!e.n) { console.log(`${concept.padEnd(20)} ${dir.padEnd(4)} │      —       │     ${base.toFixed(4)}     │ non testé`); continue; }
    const diff = e.expectancyR - base;
    console.log(`${concept.padEnd(20)} ${dir.padEnd(4)} │    ${e.expectancyR.toFixed(4).padStart(8)}  │     ${base.toFixed(4)}     │ ${diff >= 0 ? '+' : ''}${diff.toFixed(4)} ${diff < 0 ? '← pire que le hasard' : ''}`);
  }
}

const verdict = validated.length === 0 ? 'NON VALIDÉ' : (finalResults.some((r) => r.ok) ? 'VALIDÉ' : 'NON VALIDÉ');
console.log(`\n=== VERDICT PRIMAIRE : ${verdict} ===`);

mkdirSync(join(HERE, 'report'), { recursive: true });
writeFileSync(join(HERE, 'report', 'study.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  specHash: SPEC_HASH,
  dataHash: usd.hash,
  periods: Object.fromEntries(Object.entries(periods).map(([k, [a, b]]) => [k, [new Date(a * 1000).toISOString(), new Date(b * 1000).toISOString()]])),
  primary,
  corroboration: { gcf: gcfStudy, xaut: xautStudy },
  selected,
  validated,
  finalResults,
  verdict,
}, null, 2));
console.log('\nrapport : research/gold-v3/report/study.json');
