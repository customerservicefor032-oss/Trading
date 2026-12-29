/**
 * Backtest BTCUSD Hybrid Adaptive — stratégie inchangée.
 *
 *   node tests/btc/backtest.mjs
 *
 * Principes :
 *  - M15 et H1 sont construits à partir du M5, uniquement avec des bougies
 *    complètes (12 M5 par M15, 12 M15 par H1) ;
 *  - à l'instant de décision t (clôture d'une bougie M5), seules les bougies
 *    dont la fin est <= t sont visibles ;
 *  - aucun paramètre de la stratégie n'est ajusté ;
 *  - les frais sont appliqués en R, après coup, selon plusieurs scénarios.
 *
 * Le profil broker utilisé ici est FICTIF et neutre : il ne sert qu'à ouvrir
 * la porte « profil validé » du moteur. Aucun dimensionnement n'en est tiré,
 * les résultats sont exprimés en R (risque unitaire).
 */

import { gzipSync, gunzipSync } from 'node:zlib';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { analyzeBtc, BTC_STATE, DEFAULT_BTC_SETTINGS, DIRECTION } from '../../archive/btc-v1/js/btc/analysis.js';
import { atr } from '../../GoldSniperPro_Web/js/engine.js';
import { createEmptyProfile } from '../../archive/btc-v1/js/btc/profile.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATA_FILE = join(ROOT, 'tests', 'btc', 'data', 'btc-m5.json.gz');
const OUT_DIR = join(ROOT, 'tests', 'btc', 'report');

const M5 = 300;
const M15 = 900;
const H1 = 3600;
const MAX_BARS_IN_TRADE = 288; // 24 h de M5

/** Profil neutre : ouvre la porte « profil validé », ne sert à rien d'autre. */
const PROFIL_NEUTRE = {
  ...createEmptyProfile(),
  symbol: 'PROFIL-FICTIF-BACKTEST',
  contractSize: 1,
  minVolume: 0.01,
  volumeStep: 0.01,
  tickSize: 0.01,
  tickValue: 0.01,
  spreadUsd: 3,
  commissionPerLot: 0,
  stopLevelPoints: 0,
  quoteWeekend: true,
};

const SPREAD_REFERENCE = 3; // USD, spread observé sur cryBTCUSD

/**
 * Scénarios de coûts, en unités de prix. Ce ne sont PAS les frais Weltrade :
 * ce sont des hypothèses encadrantes, à remplacer par les chiffres réels.
 */
const SCENARIOS = [
  { id: 'S0', label: 'Brut (aucun frais)', spread: 0, slippage: 0, commission: 0 },
  { id: 'S1', label: 'Référence Deriv (spread observé)', spread: 3, slippage: 0, commission: 0 },
  { id: 'S2', label: 'Modéré (spread 10, slippage 2, commission 5)', spread: 10, slippage: 2, commission: 5 },
  { id: 'S3', label: 'Pessimiste (spread 30, slippage 5, commission 10)', spread: 30, slippage: 5, commission: 10 },
];

/* ------------------------------------------------------------------ */
/* Données                                                             */
/* ------------------------------------------------------------------ */

function loadCandles() {
  const rows = JSON.parse(gunzipSync(readFileSync(DATA_FILE)).toString());
  return rows.map(([epoch, open, high, low, close]) => ({ epochSeconds: epoch, open, high, low, close }));
}

/**
 * Agrège le M5 en bougies supérieures. Une bougie n'est conservée que si elle
 * contient toutes ses sous-bougies : une bougie trouée fausserait les extrêmes.
 */
function aggregate(m5, tfSeconds) {
  const buckets = new Map();
  for (const candle of m5) {
    const start = Math.floor(candle.epochSeconds / tfSeconds) * tfSeconds;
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
  const expected = tfSeconds / M5;
  let dropped = 0;
  const kept = [];
  for (const bucket of [...buckets.values()].sort((a, b) => a.epochSeconds - b.epochSeconds)) {
    if (bucket.count === expected) kept.push(bucket);
    else dropped += 1;
  }
  return { candles: kept, dropped, expected };
}

/* ------------------------------------------------------------------ */
/* Simulation                                                          */
/* ------------------------------------------------------------------ */

function runBacktest(m5, m15, h1, tpKey = 'tp1') {
  const trades = [];
  const signalCounts = { BUY: 0, SELL: 0, CONFIRME: 0, evaluations: 0 };
  const audits = { lookAheadViolations: 0, overlapViolations: 0, sameHourSkips: 0, incompleteBuckets: 0 };

  let h1Ptr = 0;
  let m15Ptr = 0;
  let openTrade = null;
  let lastTradeHour = null;
  let lastExitIndex = -1;

  const warmupH1 = DEFAULT_BTC_SETTINGS.emaTrend + 10;

  for (let i = 0; i < m5.length; i += 1) {
    const t = m5[i].epochSeconds + M5; // instant de clôture

    // Bougies supérieures entièrement terminées à l'instant t.
    while (h1Ptr < h1.length && h1[h1Ptr].epochSeconds + H1 <= t) h1Ptr += 1;
    while (m15Ptr < m15.length && m15[m15Ptr].epochSeconds + M15 <= t) m15Ptr += 1;

    // Gestion du trade ouvert : on cherche le premier événement touché.
    if (openTrade) {
      const candle = m5[i];
      const hitStop = openTrade.direction === DIRECTION.BUY ? candle.low <= openTrade.stopLoss : candle.high >= openTrade.stopLoss;
      const hitTarget = openTrade.direction === DIRECTION.BUY ? candle.high >= openTrade.takeProfit : candle.low <= openTrade.takeProfit;
      if (hitStop || hitTarget) {
        // Les deux touchés dans la même bougie : on retient le stop (hypothèse défavorable).
        finishTrade(openTrade, candle, hitStop ? 'STOP' : 'TARGET');
        trades.push(openTrade);
        lastExitIndex = i;
        openTrade = null;
      } else if (i - openTrade.entryIndex >= MAX_BARS_IN_TRADE) {
        finishTrade(openTrade, candle, 'TIMEOUT');
        trades.push(openTrade);
        lastExitIndex = i;
        openTrade = null;
      }
    }

    if (h1Ptr < warmupH1) continue;

    // Fenêtres glissantes : au moins 2× la période la plus longue.
    const m5Window = m5.slice(Math.max(0, i - 599), i + 1);
    const m15Window = m15.slice(Math.max(0, m15Ptr - 399), m15Ptr);
    const h1Window = h1.slice(Math.max(0, h1Ptr - 399), h1Ptr);

    // Contrôle anti-look-ahead : la dernière bougie utilisée doit être close.
    const lastM5 = m5Window.at(-1);
    const lastM15 = m15Window.at(-1);
    const lastH1 = h1Window.at(-1);
    if (lastM5.epochSeconds + M5 > t || lastM15.epochSeconds + M15 > t || lastH1.epochSeconds + H1 > t) {
      audits.lookAheadViolations += 1;
    }

    signalCounts.evaluations += 1;

    const snapshot = analyzeBtc({
      h1: h1Window,
      m15: m15Window,
      m5: m5Window,
      bid: lastM5.close - SPREAD_REFERENCE / 2,
      ask: lastM5.close + SPREAD_REFERENCE / 2,
      nowEpochSeconds: t,
      quoteAgeSeconds: 0,
      profile: PROFIL_NEUTRE,
    });

    if (snapshot.state !== BTC_STATE.CONFIRME) continue;

    signalCounts.CONFIRME += 1;
    if (snapshot.direction === DIRECTION.BUY) signalCounts.BUY += 1;
    if (snapshot.direction === DIRECTION.SELL) signalCounts.SELL += 1;

    if (openTrade) continue; // une seule position à la fois
    if (i <= lastExitIndex) continue; // pas d'entrée sur la bougie de sortie

    const hour = Math.floor(t / H1);
    if (lastTradeHour === hour) {
      audits.sameHourSkips += 1;
      continue; // pas deux entrées sur la même heure : anti-double comptage
    }

    const { levels } = snapshot;
    if (!levels) continue;

    openTrade = {
      direction: snapshot.direction,
      entryIndex: i,
      entryEpoch: t,
      entry: lastM5.close,
      stopLoss: levels.stopLoss,
      takeProfit: levels[tpKey],
      riskPerUnit: Math.abs(lastM5.close - levels.stopLoss),
      score: snapshot.score,
      regime: snapshot.regime,
      hour,
      exitIndex: i + MAX_BARS_IN_TRADE,
      exitReason: null,
      exitPrice: null,
      grossR: null,
    };
    lastTradeHour = hour;
  }

  if (openTrade) {
    finishTrade(openTrade, m5.at(-1), 'TIMEOUT');
    trades.push(openTrade);
  }

  // Contrôle de chevauchement.
  for (let k = 1; k < trades.length; k += 1) {
    if (trades[k].entryEpoch <= trades[k - 1].exitEpoch) audits.overlapViolations += 1;
  }

  return { trades, signalCounts, audits };
}

function finishTrade(trade, candle, reason) {
  const { direction, entry, stopLoss, takeProfit, riskPerUnit } = trade;
  let price;
  if (reason === 'STOP') price = stopLoss;
  else if (reason === 'TARGET') price = takeProfit;
  else price = candle.close;

  const move = direction === DIRECTION.BUY ? price - entry : entry - price;
  trade.grossR = riskPerUnit > 0 ? move / riskPerUnit : 0;
  trade.exitPrice = price;
  trade.exitReason = reason;
  trade.exitEpoch = candle.epochSeconds + M5;
}

/* ------------------------------------------------------------------ */
/* Métriques                                                           */
/* ------------------------------------------------------------------ */

function maxDrawdown(rs) {
  let equity = 0;
  let peak = 0;
  let worst = 0;
  for (const r of rs) {
    equity += r;
    if (equity > peak) peak = equity;
    const dd = peak - equity;
    if (dd > worst) worst = dd;
  }
  return worst;
}

function maxLosingStreak(rs) {
  let streak = 0;
  let worst = 0;
  for (const r of rs) {
    if (r < 0) {
      streak += 1;
      if (streak > worst) worst = streak;
    } else streak = 0;
  }
  return worst;
}

function metrics(trades, scenario) {
  const rs = trades.map((trade) => trade.grossR - costInR(trade, scenario));
  const wins = rs.filter((r) => r > 0);
  const losses = rs.filter((r) => r <= 0);
  const grossProfit = wins.reduce((sum, r) => sum + r, 0);
  const grossLoss = Math.abs(losses.reduce((sum, r) => sum + r, 0));
  const net = rs.reduce((sum, r) => sum + r, 0);

  const mean = trades.length ? net / trades.length : 0;
  const variance = trades.length > 1
    ? rs.reduce((sum, r) => sum + (r - mean) ** 2, 0) / (trades.length - 1)
    : 0;
  const std = Math.sqrt(variance);
  const stderr = trades.length ? std / Math.sqrt(trades.length) : 0;
  const tStat = stderr > 0 ? mean / stderr : 0;

  return {
    scenario: scenario.id,
    stdR: std,
    tStat,
    ci95: [mean - 1.96 * stderr, mean + 1.96 * stderr],
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: trades.length ? wins.length / trades.length : 0,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0,
    netR: net,
    avgR: trades.length ? net / trades.length : 0,
    avgWinR: wins.length ? grossProfit / wins.length : 0,
    avgLossR: losses.length ? -grossLoss / losses.length : 0,
    maxDrawdownR: maxDrawdown(rs),
    maxLosingStreak: maxLosingStreak(rs),
  };
}

function costInR(trade, scenario) {
  if (!trade.riskPerUnit) return 0;
  const priceCost = scenario.spread + 2 * scenario.slippage + scenario.commission;
  return priceCost / trade.riskPerUnit;
}

function groupBy(trades, keyFn) {
  const groups = new Map();
  for (const trade of trades) {
    const key = keyFn(trade);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(trade);
  }
  return groups;
}

const WEEKDAYS = ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam'];

function weekdayOf(epochSeconds) {
  return WEEKDAYS[new Date(epochSeconds * 1000).getUTCDay()];
}

/**
 * Contrôle placebo : entrées aléatoires, même structure de sortie
 * (stop 1,5 × ATR, objectif 1 R). Si la stratégie ne fait pas mieux que
 * le hasard, le signal n'apporte rien.
 */
function placeboTest(m5, count = 2000, seed = 42) {
  let state = seed;
  const rand = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const results = [];
  const maxStart = m5.length - MAX_BARS_IN_TRADE - 1;
  for (let k = 0; k < count; k += 1) {
    const i = 200 + Math.floor(rand() * (maxStart - 200));
    const window = m5.slice(Math.max(0, i - 100), i + 1);
    const atrValue = atr(window, 14).at(-1);
    if (!atrValue) continue;

    const risk = 1.5 * atrValue;
    const buy = rand() < 0.5;
    const entry = m5[i].close;
    const stop = buy ? entry - risk : entry + risk;
    const target = buy ? entry + risk : entry - risk;

    let r = null;
    const last = Math.min(i + MAX_BARS_IN_TRADE, m5.length - 1);
    for (let j = i + 1; j <= last; j += 1) {
      const candle = m5[j];
      const hitStop = buy ? candle.low <= stop : candle.high >= stop;
      const hitTarget = buy ? candle.high >= target : candle.low <= target;
      if (hitStop) { r = -1; break; }
      if (hitTarget) { r = 1; break; }
    }
    if (r === null) {
      const candle = m5[last];
      r = ((buy ? candle.close - entry : entry - candle.close) / risk);
    }
    results.push(r);
  }
  return results;
}

function summarise(rs) {
  const wins = rs.filter((r) => r > 0);
  const losses = rs.filter((r) => r <= 0);
  const gp = wins.reduce((sum, r) => sum + r, 0);
  const gl = Math.abs(losses.reduce((sum, r) => sum + r, 0));
  const mean = rs.reduce((sum, r) => sum + r, 0) / rs.length;
  const variance = rs.reduce((sum, r) => sum + (r - mean) ** 2, 0) / (rs.length - 1);
  const stderr = Math.sqrt(variance / rs.length);
  return {
    n: rs.length,
    winRate: wins.length / rs.length,
    profitFactor: gl > 0 ? gp / gl : Infinity,
    netR: rs.reduce((sum, r) => sum + r, 0),
    meanR: mean,
    tStat: stderr > 0 ? mean / stderr : 0,
    ci95: [mean - 1.96 * stderr, mean + 1.96 * stderr],
  };
}


/** Test de Welch : la stratégie fait-elle mieux que des entrées aléatoires ? */
function welch(a, b) {
  const mean = (xs) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
  const variance = (xs) => {
    const m = mean(xs);
    return xs.reduce((sum, x) => sum + (x - m) ** 2, 0) / (xs.length - 1);
  };
  const diff = mean(a) - mean(b);
  const stderr = Math.sqrt(variance(a) / a.length + variance(b) / b.length);
  return { diff, tStat: stderr > 0 ? diff / stderr : 0 };
}

/* ------------------------------------------------------------------ */
/* Exécution                                                           */
/* ------------------------------------------------------------------ */

const VARIANTS = [
  { id: 'TP1', key: 'tp1', label: 'objectif 1 R' },
  { id: 'TP2', key: 'tp2', label: 'objectif 1,5 R' },
  { id: 'TP3', key: 'tp3', label: 'objectif 2 R' },
];

const m5 = loadCandles();
const m15Built = aggregate(m5, M15);
const h1Built = aggregate(m5, H1);
const dataHash = createHash('sha256').update(JSON.stringify(m5.map((c) => c.epochSeconds))).digest('hex');

console.log('=== BACKTEST BTCUSD HYBRID ADAPTIVE ===');
console.log(`bougies M5 : ${m5.length}`);
console.log(`du ${new Date(m5[0].epochSeconds * 1000).toISOString()} au ${new Date(m5.at(-1).epochSeconds * 1000).toISOString()}`);
console.log(`M15 : ${m15Built.candles.length} complètes, ${m15Built.dropped} écartées (incomplètes)`);
console.log(`H1  : ${h1Built.candles.length} complètes, ${h1Built.dropped} écartées (incomplètes)`);
console.log(`empreinte des données : ${dataHash.slice(0, 16)}…`);
console.log('');

const placebo = placeboTest(m5, 2000);
const placeboStats = summarise(placebo);
const runs = {};

for (const variant of VARIANTS) {
  const started = Date.now();
  const result = runBacktest(m5, m15Built.candles, h1Built.candles, variant.key);
  runs[variant.id] = { ...result, seconds: ((Date.now() - started) / 1000).toFixed(1) };
}

const primary = runs.TP1;
console.log(
  `évaluations : ${primary.signalCounts.evaluations} · signaux confirmés : ${primary.signalCounts.CONFIRME} ` +
    `(BUY ${primary.signalCounts.BUY} / SELL ${primary.signalCounts.SELL})`,
);
console.log(`trades retenus (TP1) : ${primary.trades.length} · durée ${primary.seconds} s`);
console.log('');
console.log('--- Contrôles ---');
console.log(`violations look-ahead        : ${primary.audits.lookAheadViolations}`);
console.log(`chevauchements de trades     : ${primary.audits.overlapViolations}`);
console.log(`signaux ignorés (même heure) : ${primary.audits.sameHourSkips}`);
console.log('');

console.log('--- Sensibilité à l’objectif (aucun réglage, les trois sorties sont montrées) ---');
for (const variant of VARIANTS) {
  const { trades } = runs[variant.id];
  const s0 = metrics(trades, SCENARIOS[0]);
  const s2 = metrics(trades, SCENARIOS[2]);
  const s3 = metrics(trades, SCENARIOS[3]);
  console.log(
    `  ${variant.id} (${variant.label}) : ${s0.trades} trades · réussite ${(s0.winRate * 100).toFixed(1)} % · ` +
      `brut ${s0.netR.toFixed(1)} R · S2 ${s2.netR.toFixed(1)} R · S3 ${s3.netR.toFixed(1)} R · t ${s0.tStat.toFixed(2)}`,
  );
}
console.log('');

/* --- Scénarios de coûts (variante principale) --------------------- */
console.log('--- Résultats par scénario de coûts (TP1) ---');
const table = [];
for (const scenario of SCENARIOS) {
  const m = metrics(primary.trades, scenario);
  table.push(m);
  console.log(
    `${m.scenario} ${scenario.label}\n` +
      `   trades ${m.trades} · réussite ${(m.winRate * 100).toFixed(1)} % · PF ${Number.isFinite(m.profitFactor) ? m.profitFactor.toFixed(2) : '∞'} · ` +
      `net ${m.netR.toFixed(2)} R · moy ${m.avgR.toFixed(3)} R · DD max ${m.maxDrawdownR.toFixed(2)} R · ` +
      `gain moy ${m.avgWinR.toFixed(2)} R · perte moy ${m.avgLossR.toFixed(2)} R · série pertes ${m.maxLosingStreak}`,
  );
}
console.log('');

/* --- In-sample / out-of-sample ------------------------------------ */
const half = Math.floor(primary.trades.length / 2);
const isTrades = primary.trades.slice(0, half);
const oosTrades = primary.trades.slice(half);
console.log('--- In-sample / out-of-sample (séparation chronologique) ---');
for (const scenario of [SCENARIOS[0], SCENARIOS[2]]) {
  const isM = metrics(isTrades, scenario);
  const oosM = metrics(oosTrades, scenario);
  console.log(
    `${scenario.id} IS  : ${isM.trades} trades · réussite ${(isM.winRate * 100).toFixed(1)} % · ` +
      `PF ${Number.isFinite(isM.profitFactor) ? isM.profitFactor.toFixed(2) : '∞'} · net ${isM.netR.toFixed(2)} R · t ${isM.tStat.toFixed(2)}`,
  );
  console.log(
    `${scenario.id} OOS : ${oosM.trades} trades · réussite ${(oosM.winRate * 100).toFixed(1)} % · ` +
      `PF ${Number.isFinite(oosM.profitFactor) ? oosM.profitFactor.toFixed(2) : '∞'} · net ${oosM.netR.toFixed(2)} R · t ${oosM.tStat.toFixed(2)}`,
  );
}
console.log('');

/* --- Walk-forward -------------------------------------------------- */
const folds = 4;
const foldSize = Math.floor(primary.trades.length / folds);
console.log('--- Walk-forward (4 fenêtres séquentielles, aucun réglage entre les fenêtres, coûts S2) ---');
for (let f = 0; f < folds; f += 1) {
  const slice = primary.trades.slice(f * foldSize, f === folds - 1 ? primary.trades.length : (f + 1) * foldSize);
  if (!slice.length) continue;
  const m = metrics(slice, SCENARIOS[2]);
  const from = new Date(slice[0].entryEpoch * 1000).toISOString().slice(0, 10);
  const to = new Date(slice.at(-1).entryEpoch * 1000).toISOString().slice(0, 10);
  console.log(
    `  F${f + 1} ${from} → ${to} · ${m.trades} trades · réussite ${(m.winRate * 100).toFixed(1)} % · ` +
      `PF ${Number.isFinite(m.profitFactor) ? m.profitFactor.toFixed(2) : '∞'} · net ${m.netR.toFixed(2)} R`,
  );
}
console.log('');

/* --- Par jour / régime -------------------------------------------- */
console.log('--- Par jour de la semaine (coûts S2) ---');
for (const [day, group] of [...groupBy(primary.trades, (trade) => weekdayOf(trade.entryEpoch))].sort()) {
  const m = metrics(group, SCENARIOS[2]);
  console.log(`  ${day} : ${m.trades} trades · réussite ${(m.winRate * 100).toFixed(1)} % · net ${m.netR.toFixed(2)} R`);
}
console.log('');

console.log('--- Par régime de volatilité (coûts S2) ---');
for (const [regime, group] of [...groupBy(primary.trades, (trade) => trade.regime || 'inconnu')].sort()) {
  const m = metrics(group, SCENARIOS[2]);
  console.log(`  ${regime} : ${m.trades} trades · réussite ${(m.winRate * 100).toFixed(1)} % · net ${m.netR.toFixed(2)} R`);
}
console.log('');

/* --- Placebo ------------------------------------------------------- */
const strategyGross = metrics(primary.trades, SCENARIOS[0]);
const test = welch(primary.trades.map((t) => t.grossR), placebo);
console.log('--- Contrôle placebo (2000 entrées aléatoires, même structure) ---');
console.log(
  `  hasard    : ${placeboStats.n} trades · réussite ${(placeboStats.winRate * 100).toFixed(1)} % · ` +
    `PF ${placeboStats.profitFactor.toFixed(2)} · moy ${placeboStats.meanR.toFixed(4)} R`,
);
console.log(
  `  stratégie : ${strategyGross.trades} trades · réussite ${(strategyGross.winRate * 100).toFixed(1)} % · ` +
    `PF ${strategyGross.profitFactor.toFixed(2)} · moy ${strategyGross.avgR.toFixed(4)} R`,
);
console.log(
  `  écart     : ${(test.diff * 1000).toFixed(1)} mR par trade · Welch t = ${test.tStat.toFixed(2)} ` +
    `(seuil de significativité ≈ 1,96) · IC95 stratégie ${strategyGross.ci95.map((v) => v.toFixed(3)).join(' … ')} R`,
);
console.log('');

/* --- Sorties ------------------------------------------------------- */
const reasons = groupBy(primary.trades, (trade) => trade.exitReason);
console.log('--- Motifs de sortie (TP1) ---');
for (const [reason, group] of [...reasons].sort()) {
  console.log(`  ${reason} : ${group.length} (${((group.length / primary.trades.length) * 100).toFixed(1)} %)`);
}
console.log('');

/* --- Écriture du rapport ------------------------------------------ */
mkdirSync(OUT_DIR, { recursive: true });
const report = {
  generatedAt: new Date().toISOString(),
  data: {
    file: 'tests/btc/data/btc-m5.json.gz',
    source: 'Deriv cryBTCUSD (référence provisoire, pas Weltrade)',
    m5Candles: m5.length,
    from: new Date(m5[0].epochSeconds * 1000).toISOString(),
    to: new Date(m5.at(-1).epochSeconds * 1000).toISOString(),
    hash: dataHash,
    m15Complete: m15Built.candles.length,
    m15Dropped: m15Built.dropped,
    h1Complete: h1Built.candles.length,
    h1Dropped: h1Built.dropped,
  },
  settings: DEFAULT_BTC_SETTINGS,
  profile: { ...PROFIL_NEUTRE, note: 'profil fictif neutre, aucun dimensionnement utilisé' },
  costs: SCENARIOS,
  signalCounts: primary.signalCounts,
  audits: primary.audits,
  variants: Object.fromEntries(
    VARIANTS.map((variant) => [
      variant.id,
      {
        label: variant.label,
        trades: runs[variant.id].trades.length,
        scenarios: Object.fromEntries(SCENARIOS.map((scenario) => [scenario.id, metrics(runs[variant.id].trades, scenario)])),
      },
    ]),
  ),
  primary: {
    variant: 'TP1',
    scenarios: Object.fromEntries(SCENARIOS.map((scenario) => [scenario.id, metrics(primary.trades, scenario)])),
    inSample: metrics(isTrades, SCENARIOS[2]),
    outOfSample: metrics(oosTrades, SCENARIOS[2]),
    folds: Array.from({ length: folds }, (_, f) => {
      const slice = primary.trades.slice(f * foldSize, f === folds - 1 ? primary.trades.length : (f + 1) * foldSize);
      return slice.length ? metrics(slice, SCENARIOS[2]) : null;
    }).filter(Boolean),
    byWeekday: Object.fromEntries(
      [...groupBy(primary.trades, (trade) => weekdayOf(trade.entryEpoch))].map(([k, v]) => [k, metrics(v, SCENARIOS[2])]),
    ),
    byRegime: Object.fromEntries(
      [...groupBy(primary.trades, (trade) => trade.regime || 'inconnu')].map(([k, v]) => [k, metrics(v, SCENARIOS[2])]),
    ),
    exitReasons: Object.fromEntries([...reasons].map(([k, v]) => [k, v.length])),
    placebo: placeboStats,
    placeboTest: test,
  },
  trades: primary.trades.map((trade) => ({
    entryEpoch: trade.entryEpoch,
    direction: trade.direction,
    entry: trade.entry,
    stopLoss: trade.stopLoss,
    takeProfit: trade.takeProfit,
    exitReason: trade.exitReason,
    grossR: trade.grossR,
    score: trade.score,
    regime: trade.regime,
  })),
};

writeFileSync(join(OUT_DIR, 'backtest-report.json'), JSON.stringify(report, null, 2));
console.log('rapport écrit : tests/btc/report/backtest-report.json');
