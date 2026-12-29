/**
 * Validation finale — BTC Trend Breakout v2.
 *
 *   node research/btc/validation/run.mjs --dry-run   # vérifie la chaîne sur l'exploration
 *   node research/btc/validation/run.mjs             # ouverture unique de la fenêtre scellée
 *
 * Le script refuse de s'exécuter si l'empreinte de la spécification, du moteur
 * ou des données diffère de celle enregistrée dans protocol.json.
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { COSTS, prepare, runBacktest, stats } from './engine.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const DRY = process.argv.includes('--dry-run');

const protocol = JSON.parse(readFileSync(join(HERE, 'protocol.json')).toString());
const sha = (buffer) => createHash('sha256').update(buffer).digest('hex');

/* --- Vérification des empreintes ----------------------------------- */

const checks = {
  spec: sha(readFileSync(join(ROOT, protocol.spec.file))) === protocol.spec.sha256,
  engine: sha(readFileSync(join(ROOT, protocol.engine.file))) === protocol.engine.sha256,
  data: sha(readFileSync(join(ROOT, protocol.data.file))) === protocol.data.sha256File,
};

if (!checks.spec || !checks.engine || !checks.data) {
  console.error('ARRÊT : une empreinte ne correspond pas au protocole.');
  console.error(checks);
  process.exit(1);
}

/* --- Données -------------------------------------------------------- */

const rows = JSON.parse(gunzipSync(readFileSync(join(ROOT, protocol.data.file))).toString());
const m5 = rows.map(([e, o, h, l, c]) => ({ epochSeconds: e, open: o, high: h, low: l, close: c }));
const prepared = prepare(m5);

const window = DRY ? protocol.windows.exploration : protocol.windows.sealed;
const from = Math.floor(new Date(window.from).getTime() / 1000);
const to = Math.floor(new Date(window.to).getTime() / 1000);

/* --- Utilitaires ---------------------------------------------------- */

function m15IndexAt(epoch) {
  let lo = 0;
  let hi = prepared.m15.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (prepared.m15[mid].epochSeconds + 900 <= epoch) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

function atrPercentile(index, lookback = 100) {
  const current = prepared.m15Atr[index];
  if (!Number.isFinite(current)) return null;
  let count = 0;
  let total = 0;
  for (let j = Math.max(0, index - lookback); j < index; j += 1) {
    if (Number.isFinite(prepared.m15Atr[j])) {
      total += 1;
      if (prepared.m15Atr[j] <= current) count += 1;
    }
  }
  return total < 20 ? null : count / total;
}

function regimeOf(index) {
  const rank = atrPercentile(index);
  if (rank === null) return 'inconnu';
  if (rank < 1 / 3) return 'BASSE';
  if (rank > 2 / 3) return 'HAUTE';
  return 'NORMALE';
}

const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

function groupStats(trades, keyFn, cost) {
  const groups = new Map();
  for (const trade of trades) {
    const key = keyFn(trade);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(trade);
  }
  return [...groups.entries()]
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    .map(([key, list]) => ({ key, ...stats(list, cost) }));
}

/* --- Placebo -------------------------------------------------------- */

function mulberry32(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function placebo(count = 2000, seed = 20261220) {
  const rand = mulberry32(seed);
  const startIndex = m5.findIndex((c) => c.epochSeconds + 300 >= from);
  const endIndex = m5.findIndex((c) => c.epochSeconds + 300 >= to);
  const results = [];
  for (let k = 0; k < count; k += 1) {
    const i = startIndex + Math.floor(rand() * Math.max(1, endIndex - startIndex - 289));
    const index = m15IndexAt(m5[i].epochSeconds + 300);
    if (index < 0) continue;
    const atrValue = prepared.m15Atr[index];
    if (!Number.isFinite(atrValue) || atrValue <= 0) continue;
    const risk = 1.5 * atrValue;
    const buy = rand() < 0.5;
    const entry = m5[i].close;
    const stop = buy ? entry - risk : entry + risk;
    const target = buy ? entry + 4 * risk : entry - 4 * risk;
    let r = null;
    const last = Math.min(i + 288, m5.length - 1);
    for (let j = i + 1; j <= last; j += 1) {
      const candle = m5[j];
      const hitStop = buy ? candle.low <= stop : candle.high >= stop;
      const hitTarget = buy ? candle.high >= target : candle.low <= target;
      if (hitStop) { r = -1; break; }
      if (hitTarget) { r = 4; break; }
    }
    if (r === null) r = (buy ? m5[last].close - entry : entry - m5[last].close) / risk;
    results.push(r);
  }
  return results;
}

function describe(rs) {
  const wins = rs.filter((r) => r > 0);
  const losses = rs.filter((r) => r <= 0);
  const gp = wins.reduce((s, r) => s + r, 0);
  const gl = Math.abs(losses.reduce((s, r) => s + r, 0));
  const mean = rs.reduce((s, r) => s + r, 0) / rs.length;
  const sd = Math.sqrt(rs.reduce((s, r) => s + (r - mean) ** 2, 0) / (rs.length - 1));
  return {
    n: rs.length,
    winRate: wins.length / rs.length,
    profitFactor: gl > 0 ? gp / gl : Infinity,
    meanR: mean,
    tStat: sd > 0 ? mean / (sd / Math.sqrt(rs.length)) : 0,
  };
}

function welch(a, b) {
  const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const variance = (xs) => {
    const m = mean(xs);
    return xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1);
  };
  const diff = mean(a) - mean(b);
  const stderr = Math.sqrt(variance(a) / a.length + variance(b) / b.length);
  return { diff, tStat: stderr > 0 ? diff / stderr : 0 };
}

/* --- Exécution ------------------------------------------------------ */

console.log(`=== VALIDATION BTC TREND BREAKOUT v2 ${DRY ? '(RÉPÉTITION À BLANC — exploration)' : '(FENÊTRE SCELLÉE)'} ===`);
console.log(`fenêtre : ${window.from} → ${window.to} (${window.days} jours)`);
console.log(`empreintes vérifiées : spec ✓ · moteur ✓ · données ✓\n`);

const { trades, audit } = runBacktest({ m5, prepared, from, to });

console.log(`trades : ${trades.length} · signaux : ${audit.signals}`);
console.log(`look-ahead ${audit.lookAhead} · chevauchements ${audit.overlap} · entrées hors M15 ${audit.nonM15Entries}\n`);

const byCost = Object.fromEntries(COSTS.map((cost) => [cost.id, stats(trades, cost)]));
for (const cost of COSTS) {
  const s = byCost[cost.id];
  console.log(
    `${cost.id} ${cost.label.padEnd(42)} ${String(s.n).padStart(4)} trades · ${(s.winRate * 100).toFixed(1)} % · ` +
      `PF ${Number.isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : '∞'} · net ${s.netR.toFixed(1)} R · ` +
      `moy ${s.expectancyR.toFixed(3)} R · DD ${s.maxDrawdownR.toFixed(1)} R · série ${s.worstLosingStreak} · t ${s.tStat.toFixed(2)}`,
  );
}

/* --- Sous-périodes -------------------------------------------------- */

const span = to - from;
const thirds = [0, 1, 2].map((k) => {
  const a = from + (k * span) / 3;
  const b = from + ((k + 1) * span) / 3;
  const subset = trades.filter((t) => t.entryEpoch >= a && t.entryEpoch < b);
  return {
    label: `T${k + 1}`,
    from: new Date(a * 1000).toISOString().slice(0, 10),
    to: new Date(b * 1000).toISOString().slice(0, 10),
    ...stats(subset, COSTS.find((c) => c.id === 'S2')),
  };
});

console.log('\n--- Sous-périodes (S2) ---');
for (const third of thirds) {
  console.log(`  ${third.label} ${third.from} → ${third.to} : ${third.n} trades · ${(third.winRate * 100).toFixed(1)} % · ${third.netR.toFixed(1)} R · t ${third.tStat.toFixed(2)}`);
}

/* --- Sens / jour / régime ------------------------------------------- */

const s2 = COSTS.find((c) => c.id === 'S2');
const byDirection = groupStats(trades, (t) => t.direction, s2);
const byWeekday = groupStats(trades, (t) => WEEKDAYS[new Date(t.entryEpoch * 1000).getUTCDay()], s2);
const byRegime = groupStats(trades, (t) => regimeOf(m15IndexAt(t.entryEpoch)), s2);

console.log('\n--- Par sens (S2) ---');
for (const row of byDirection) console.log(`  ${row.key} : ${row.n} · ${(row.winRate * 100).toFixed(1)} % · ${row.netR.toFixed(1)} R · t ${row.tStat.toFixed(2)}`);

console.log('\n--- Par jour (S2) ---');
for (const row of byWeekday) console.log(`  ${row.key.padEnd(9)} : ${String(row.n).padStart(4)} · ${(row.winRate * 100).toFixed(1)} % · ${row.netR.toFixed(1)} R`);

console.log('\n--- Par régime de volatilité (S2) ---');
for (const row of byRegime) console.log(`  ${row.key.padEnd(8)} : ${String(row.n).padStart(4)} · ${(row.winRate * 100).toFixed(1)} % · ${row.netR.toFixed(1)} R`);

/* --- Placebo -------------------------------------------------------- */

const placeboRs = placebo(protocol.reporting.placebo.count, protocol.reporting.placebo.seed);
const placeboStats = describe(placeboRs);
const strategyGross = trades.map((t) => t.grossR);
const test = welch(strategyGross, placeboRs);

console.log('\n--- Placebo ---');
console.log(`  hasard    : ${placeboStats.n} · ${(placeboStats.winRate * 100).toFixed(1)} % · PF ${placeboStats.profitFactor.toFixed(2)} · moy ${placeboStats.meanR.toFixed(4)} R`);
console.log(`  stratégie : ${strategyGross.length} · ${((byCost.S0.winRate) * 100).toFixed(1)} % · PF ${byCost.S0.profitFactor.toFixed(2)} · moy ${byCost.S0.expectancyR.toFixed(4)} R`);
console.log(`  écart     : ${(test.diff * 1000).toFixed(1)} mR · Welch t = ${test.tStat.toFixed(2)}`);

/* --- Critères de décision ------------------------------------------- */

const criteria = protocol.decisionCriteria;
const positives = thirds.filter((t) => t.netR > 0).length;
const evaluation = [
  { critere: 'Net R en S2 strictement positif', valeur: `${byCost.S2.netR.toFixed(2)} R`, seuil: '> 0', ok: byCost.S2.netR > 0 },
  { critere: 'Profit Factor', valeur: byCost.S2.profitFactor.toFixed(2), seuil: `≥ ${criteria.profitFactor_min}`, ok: byCost.S2.profitFactor >= criteria.profitFactor_min },
  { critere: 't de Student', valeur: byCost.S2.tStat.toFixed(2), seuil: `≥ ${criteria.tStat_min}`, ok: byCost.S2.tStat >= criteria.tStat_min },
  { critere: 'Sous-périodes positives', valeur: `${positives}/3`, seuil: `≥ ${criteria.positiveSubPeriods_min}`, ok: positives >= criteria.positiveSubPeriods_min },
  { critere: 'Drawdown maximal', valeur: `${byCost.S2.maxDrawdownR.toFixed(1)} R`, seuil: `≤ ${criteria.maxDrawdownR_max} R`, ok: byCost.S2.maxDrawdownR <= criteria.maxDrawdownR_max },
  { critere: 'Nombre de trades', valeur: byCost.S2.n, seuil: `≥ ${criteria.minTrades}`, ok: byCost.S2.n >= criteria.minTrades },
];

const allPass = evaluation.every((c) => c.ok);
const verdict = allPass ? 'VALIDÉ' : 'NON VALIDÉ';

console.log('\n--- Critères préenregistrés ---');
for (const c of evaluation) console.log(`  ${c.ok ? '✓' : '✗'} ${c.critere.padEnd(34)} ${String(c.valeur).padStart(10)}  (seuil ${c.seuil})`);
console.log(`\nVERDICT : ${verdict}`);

/* --- Capital -------------------------------------------------------- */

const atrs = prepared.m15Atr.filter(Number.isFinite).sort((a, b) => a - b);
const quantile = (p) => atrs[Math.floor(p * (atrs.length - 1))];
const capital = [0.1, 0.5, 0.9].map((p) => {
  const stop = 1.5 * quantile(p);
  const risk001 = 0.01 * stop;
  return { centile: p, atr: quantile(p), stop, risk001, capitalRequis: risk001 / 0.01 };
});

console.log('\n--- Capital requis (hypothèse 1 lot = 1 BTC, à confirmer Weltrade) ---');
for (const row of capital) {
  console.log(`  centile ${(row.centile * 100).toFixed(0)} % : ATR ${row.atr.toFixed(0)} · stop ${row.stop.toFixed(0)} · risque 0,01 lot ${row.risk001.toFixed(2)} USD · capital ${row.capitalRequis.toFixed(0)} USD`);
}
console.log(`  budget réel (50 USD × 1 %) : 0,50 USD`);

/* --- Écriture ------------------------------------------------------- */

const report = {
  generatedAt: new Date().toISOString(),
  mode: DRY ? 'dry-run (exploration)' : 'validation (fenêtre scellée)',
  verdict,
  window: { from: window.from, to: window.to, days: window.days },
  integrity: {
    specSha256: protocol.spec.sha256,
    engineSha256: protocol.engine.sha256,
    dataFileSha256: protocol.data.sha256File,
    checks,
  },
  audits: audit,
  costs: COSTS.map((c) => ({ id: c.id, label: c.label, priceCost: c.priceCost, ...byCost[c.id] })),
  subPeriods: thirds,
  byDirection,
  byWeekday,
  byRegime,
  placebo: { ...placeboStats, welch: test, strategyGross: byCost.S0 },
  criteria: evaluation,
  capital: { hypothesis: '1 lot = 1 BTC, non confirmé', quantiles: capital, budgetUsd: 0.5 },
  trades: trades.map((t) => ({
    entry: new Date(t.entryEpoch * 1000).toISOString(),
    direction: t.direction,
    price: t.entry,
    stop: t.stop,
    target: t.target,
    risk: t.risk,
    exit: t.exitReason,
    grossR: Number(t.grossR.toFixed(4)),
  })),
};

writeFileSync(join(HERE, DRY ? 'dry-run.json' : 'report.json'), JSON.stringify(report, null, 2));
console.log(`\nrapport : research/btc/validation/${DRY ? 'dry-run.json' : 'report.json'}`);
