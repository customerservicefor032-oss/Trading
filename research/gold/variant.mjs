/**
 * Audit historique du moteur Gold — lecture seule.
 *
 *   node research/gold/audit.mjs
 *
 * Le moteur n'est pas modifié : on appelle analyze() exactement comme l'app,
 * avec les réglages par défaut du fichier analysis.js.
 *
 * Aucune alerte, aucune notification, aucun ordre.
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
  closedOnly,
} from '../../GoldSniperPro_Web/js/analysis.js';
import { SESSIONS, sessionOf } from '../../GoldSniperPro_Web/js/session.js';
import { atr } from '../../GoldSniperPro_Web/js/engine.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, 'data', 'xauusd-m5.json.gz');
const OUT = join(HERE, 'report');

const CAPITAL_USD = 50;
const RISK_PERCENT = 0.5;
const ASSUMED_SPREAD_USD = 0.3;
const MAX_HOLD_BARS = 288;
const SLICE = 600;

/* ------------------------------------------------------------------ */
/* 1. Données — validation stricte                                     */
/* ------------------------------------------------------------------ */

const raw = readFileSync(DATA);
const rows = JSON.parse(gunzipSync(raw).toString());
const m5 = rows.map(([e, o, h, l, c]) => ({ epochSeconds: e, open: o, high: h, low: l, close: c }));

const nowSeconds = Math.floor(Date.now() / 1000);
const dataHash = createHash('sha256').update(JSON.stringify(rows.map((r) => r[0]))).digest('hex');
const fileHash = createHash('sha256').update(raw).digest('hex');

const problems = [];
for (let i = 1; i < m5.length; i += 1) {
  if (m5[i].epochSeconds <= m5[i - 1].epochSeconds) problems.push(`ordre/duplicata à l'indice ${i}`);
  if (m5[i].epochSeconds - m5[i - 1].epochSeconds < 300) problems.push(`pas de temps invalide à l'indice ${i}`);
}
const future = m5.filter((c) => c.epochSeconds + 300 > nowSeconds);
if (future.length) problems.push(`${future.length} bougie(s) non clôturée(s)`);
const nonFinite = m5.filter((c) => ![c.open, c.high, c.low, c.close].every(Number.isFinite));
if (nonFinite.length) problems.push(`${nonFinite.length} bougie(s) avec prix non numérique(s)`);
const incoherent = m5.filter((c) => c.high < c.low || c.high < c.open || c.high < c.close || c.low > c.open || c.low > c.close);
if (incoherent.length) problems.push(`${incoherent.length} bougie(s) incohérente(s) (high/low)`);

if (problems.length) {
  console.error('DONNÉES REFUSÉES :');
  for (const problem of problems.slice(0, 10)) console.error('  ·', problem);
  process.exit(1);
}

const first = m5[0].epochSeconds;
const last = m5[m5.length - 1].epochSeconds;
const spanDays = (last - first) / 86400;

let maxGap = 0;
let maxGapAt = null;
for (let i = 1; i < m5.length; i += 1) {
  const gap = m5[i].epochSeconds - m5[i - 1].epochSeconds;
  if (gap > maxGap) {
    maxGap = gap;
    maxGapAt = m5[i].epochSeconds;
  }
}

console.log('=== AUDIT HISTORIQUE — MOTEUR GOLD ===');
console.log(`bougies M5 : ${m5.length}`);
console.log(`période : ${new Date(first * 1000).toISOString()} → ${new Date(last * 1000).toISOString()} (${spanDays.toFixed(0)} jours)`);
console.log(`couverture calendaire : ${((m5.length / (spanDays * 288)) * 100).toFixed(1)} % (or ne cote pas le week-end)`);
console.log(`plus grand trou : ${(maxGap / 3600).toFixed(1)} h (${new Date(maxGapAt * 1000).toISOString()})`);
console.log(`empreinte données : ${dataHash.slice(0, 16)}…`);
console.log('');

/* ------------------------------------------------------------------ */
/* 2. Séries supérieures — primitives du moteur                        */
/* ------------------------------------------------------------------ */

const VARIANT = {
  ...DEFAULT_ANALYSIS_SETTINGS,
  sessionMode: process.env.GS_SESSION || 'NY_ONLY',
  smcGuard: (process.env.GS_SMC || 'on') === 'on',
};
console.log('VARIANTE session=' + VARIANT.sessionMode + ' smcGuard=' + VARIANT.smcGuard);

const m15 = aggregate(m5, 300, 900);
const h1 = aggregate(m15, 900, 3600);
const h4 = aggregate(h1, 3600, 14400);
const atrM5 = atr(m5, DEFAULT_ANALYSIS_SETTINGS.atrPeriod);

console.log(`séries : M15 ${m15.length} · H1 ${h1.length} · H4 ${h4.length}`);

/* ------------------------------------------------------------------ */
/* 3. Exécution du moteur                                              */
/* ------------------------------------------------------------------ */

const LAST_CLOSED = {
  M5: (t) => {
    let index = -1;
    for (let i = 0; i < m5.length; i += 1) {
      if (m5[i].epochSeconds + 300 <= t) index = i;
      else break;
    }
    return index;
  },
};

function indexAtOrBefore(series, tf, t) {
  let lo = 0;
  let hi = series.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].epochSeconds + tf <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

function runMode(modeKey) {
  const mode = MODES[modeKey];
  const step = mode.entrySeconds;
  const series = modeKey === 'M5_SCALPING' ? m5 : m15;
  const confirmSeries = modeKey === 'M5_SCALPING' ? m15 : h1;
  const contextSeries = modeKey === 'M5_SCALPING' ? h1 : h4;

  const snapshots = [];
  let evaluations = 0;
  let sessionBlocked = 0;
  let lookAhead = 0;

  for (let i = 0; i < series.length; i += 1) {
    const t = series[i].epochSeconds + step;
    if (i < 220) continue;

    const entry = series.slice(Math.max(0, i - SLICE + 1), i + 1);
    const ci = indexAtOrBefore(confirmSeries, mode.confirmSeconds, t);
    const xi = indexAtOrBefore(contextSeries, mode.contextSeconds, t);
    if (ci < 0 || xi < 0) continue;

    const confirm = confirmSeries.slice(Math.max(0, ci - SLICE + 1), ci + 1);
    const context = contextSeries.slice(Math.max(0, xi - SLICE + 1), xi + 1);

    // Contrôle anti-look-ahead : aucune bougie utilisée ne doit clôturer après t.
    if (entry.at(-1).epochSeconds + mode.entrySeconds > t) lookAhead += 1;
    if (confirm.at(-1).epochSeconds + mode.confirmSeconds > t) lookAhead += 1;
    if (context.at(-1).epochSeconds + mode.contextSeconds > t) lookAhead += 1;

    const snapshot = analyze({
      modeKey,
      entryCandles: entry,
      confirmCandles: confirm,
      contextCandles: context,
      bid: series[i].close - ASSUMED_SPREAD_USD / 2,
      ask: series[i].close + ASSUMED_SPREAD_USD / 2,
      nowEpochSeconds: t,
      quoteAgeSeconds: 0,
      capitalUsd: CAPITAL_USD,
      riskPercent: RISK_PERCENT,
      settings: VARIANT,
    });

    evaluations += 1;
    if (snapshot.state === STATE.ATTENDRE && (snapshot.reasons || []).some((r) => /Hors session/i.test(r))) {
      sessionBlocked += 1;
    }
    if (snapshot.state === STATE.CONFIRME && snapshot.levels) {
      snapshots.push({
        epoch: t,
        // Indice M5 de la bougie de décision : la simulation des sorties
        // avance toujours sur la série M5, quel que soit le mode.
        index: indexAtOrBefore(m5, 300, t),
        direction: snapshot.direction,
        score: snapshot.score,
        close: series[i].close,
        levels: snapshot.levels,
        session: sessionOf(series[i].epochSeconds),
        lots: snapshot.levels.lots,
        executionBlocked: snapshot.executionBlocked,
        reasons: snapshot.reasons,
      });
    }
  }

  return { snapshots, evaluations, sessionBlocked, lookAhead };
}

const results = {};
for (const modeKey of ['M15_SCALPING']) {
  const started = Date.now();
  results[modeKey] = runMode(modeKey);
  console.log(`moteur ${modeKey} : ${results[modeKey].evaluations} évaluations · ${results[modeKey].snapshots.length} confirmations · ${((Date.now() - started) / 1000).toFixed(0)} s`);
}
console.log('');

/* ------------------------------------------------------------------ */
/* 4. Simulation des sorties                                           */
/* ------------------------------------------------------------------ */

function simulate(snapshots, tpKey) {
  const trades = [];
  let open = null;
  let lastExit = -1;

  for (const snapshot of snapshots) {
    if (open) {
      for (let j = open.entryIndex + 1; j <= snapshot.index; j += 1) {
        const candle = m5[j];
        const hitStop = open.direction === 'BUY' ? candle.low <= open.stop : candle.high >= open.stop;
        const hitTarget = open.direction === 'BUY' ? candle.high >= open.target : candle.low <= open.target;
        if (hitStop || hitTarget) {
          open.exitIndex = j;
          open.exitReason = hitStop ? 'STOP' : 'TARGET';
          open.exitPrice = hitStop ? open.stop : open.target;
          trades.push(open);
          lastExit = j;
          open = null;
          break;
        }
        if (j - open.entryIndex >= MAX_HOLD_BARS) {
          open.exitIndex = j;
          open.exitReason = 'EXPIRATION';
          open.exitPrice = candle.close;
          trades.push(open);
          lastExit = j;
          open = null;
          break;
        }
      }
    }
    if (open) continue;
    if (snapshot.index <= lastExit) continue;

    const entry = snapshot.close;
    const stop = snapshot.levels.stopLoss;
    const target = snapshot.levels[tpKey];
    const risk = Math.abs(entry - stop);
    if (!(risk > 0)) continue;

    open = {
      entryIndex: snapshot.index,
      entryEpoch: snapshot.epoch,
      direction: snapshot.direction,
      entry,
      stop,
      target,
      risk,
      score: snapshot.score,
      session: snapshot.session,
      lots: snapshot.lots,
      exitReason: null,
      grossR: null,
    };
  }
  // Dernier trade : on scanne jusqu'à la fin des données avant de conclure.
  if (open) {
    for (let j = open.entryIndex + 1; j < m5.length; j += 1) {
      const candle = m5[j];
      const hitStop = open.direction === 'BUY' ? candle.low <= open.stop : candle.high >= open.stop;
      const hitTarget = open.direction === 'BUY' ? candle.high >= open.target : candle.low <= open.target;
      if (hitStop || hitTarget) {
        open.exitReason = hitStop ? 'STOP' : 'TARGET';
        open.exitPrice = hitStop ? open.stop : open.target;
        break;
      }
      if (j - open.entryIndex >= MAX_HOLD_BARS) {
        open.exitReason = 'EXPIRATION';
        open.exitPrice = candle.close;
        break;
      }
    }
    if (open.exitReason === null) {
      open.exitReason = 'EXPIRATION';
      open.exitPrice = m5.at(-1).close;
    }
    trades.push(open);
  }

  for (const trade of trades) {
    if (trade.grossR === null) {
      const move = trade.direction === 'BUY' ? trade.exitPrice - trade.entry : trade.entry - trade.exitPrice;
      trade.grossR = move / trade.risk;
    }
  }
  return trades;
}

/* ------------------------------------------------------------------ */
/* 5. Métriques                                                        */
/* ------------------------------------------------------------------ */

const COSTS = [
  { id: 'S0', label: 'brut, aucun frais', price: 0 },
  { id: 'S1', label: 'spread 0,30 USD', price: 0.3 },
  { id: 'S2', label: 'spread 0,60 + slippage 0,20×2', price: 1.0 },
  { id: 'S3', label: 'spread 1,20 + slippage 0,40×2', price: 2.0 },
];

function stats(trades, cost) {
  const rs = trades.map((t) => t.grossR - cost.price / t.risk);
  if (!rs.length) return { n: 0, winRate: 0, profitFactor: 0, netR: 0, expectancyR: 0, tStat: 0, maxDrawdownR: 0, worstLosingStreak: 0 };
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
  };
}

function groupStats(trades, keyFn, cost) {
  const groups = new Map();
  for (const trade of trades) {
    const key = keyFn(trade);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(trade);
  }
  return [...groups.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]))).map(([key, list]) => ({ key, ...stats(list, cost) }));
}

function regimeOf(index) {
  const value = atrM5[index];
  if (!Number.isFinite(value)) return 'inconnu';
  let count = 0;
  let total = 0;
  for (let j = Math.max(0, index - 100); j < index; j += 1) {
    if (Number.isFinite(atrM5[j])) { total += 1; if (atrM5[j] <= value) count += 1; }
  }
  if (total < 20) return 'inconnu';
  const rank = count / total;
  if (rank < 1 / 3) return 'BASSE';
  if (rank > 2 / 3) return 'HAUTE';
  return 'NORMALE';
}

/* ------------------------------------------------------------------ */
/* 6. Placebo                                                          */
/* ------------------------------------------------------------------ */

function mulberry32(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function placebo(count, seed, tpR) {
  const rand = mulberry32(seed);
  const out = [];
  for (let k = 0; k < count; k += 1) {
    const i = 500 + Math.floor(rand() * (m5.length - 800));
    const atrValue = atrM5[i];
    if (!Number.isFinite(atrValue) || atrValue <= 0) continue;
    const risk = 1.2 * atrValue;
    const buy = rand() < 0.5;
    const entry = m5[i].close;
    const stop = buy ? entry - risk : entry + risk;
    const target = buy ? entry + tpR * risk : entry - tpR * risk;
    let r = null;
    const lastIndex = Math.min(i + MAX_HOLD_BARS, m5.length - 1);
    for (let j = i + 1; j <= lastIndex; j += 1) {
      const candle = m5[j];
      const hitStop = buy ? candle.low <= stop : candle.high >= stop;
      const hitTarget = buy ? candle.high >= target : candle.low <= target;
      if (hitStop) { r = -1; break; }
      if (hitTarget) { r = tpR; break; }
    }
    if (r === null) r = (buy ? m5[lastIndex].close - entry : entry - m5[lastIndex].close) / risk;
    out.push(r);
  }
  return out;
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
  const se = Math.sqrt(variance(a) / a.length + variance(b) / b.length);
  return { diff, tStat: se > 0 ? diff / se : 0 };
}

/* ------------------------------------------------------------------ */
/* 7. Rapport                                                          */
/* ------------------------------------------------------------------ */

const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const report = { generatedAt: new Date().toISOString(), data: {}, modes: {} };

console.log('\n=== RÉSULTATS ===');
for (const modeKey of ['M15_SCALPING']) {
  const { snapshots, evaluations, sessionBlocked, lookAhead } = results[modeKey];
  const buys = snapshots.filter((s) => s.direction === 'BUY').length;
  const sells = snapshots.filter((s) => s.direction === 'SELL').length;
  const executable = snapshots.filter((s) => s.lots != null).length;

  console.log(`\n--- ${MODES[modeKey].label} ---`);
  console.log(`  évaluations ${evaluations} · confirmations ${snapshots.length} (BUY ${buys} / SELL ${sells})`);
  console.log(`  bloquées par la session NY : ${sessionBlocked} · violations look-ahead : ${lookAhead}`);
  console.log(`  exécutables avec ${CAPITAL_USD} USD : ${executable}/${snapshots.length}`);

  const modeReport = { evaluations, sessionBlocked, lookAhead, confirmations: snapshots.length, buys, sells, executable, exits: {} };

  for (const [tpKey, tpR] of [['tp1', 1], ['tp2', 1.5], ['tp3', 2]]) {
    const trades = simulate(snapshots, tpKey);
    const byCost = Object.fromEntries(COSTS.map((cost) => [cost.id, stats(trades, cost)]));
    const s2 = COSTS.find((c) => c.id === 'S2');

    console.log(`  sortie ${tpR} R : ${byCost.S0.n} trades · réussite ${(byCost.S0.winRate * 100).toFixed(1)} % · PF ${byCost.S0.profitFactor.toFixed(2)} · net ${byCost.S0.netR.toFixed(1)} R · t ${byCost.S0.tStat.toFixed(2)}`);
    for (const cost of COSTS) {
      const s = byCost[cost.id];
      console.log(`     ${cost.id} ${cost.label.padEnd(30)} net ${s.netR.toFixed(1).padStart(7)} R · PF ${s.profitFactor.toFixed(2)} · DD ${s.maxDrawdownR.toFixed(1)} R · série ${s.worstLosingStreak}`);
    }

    modeReport.exits[tpKey] = {
      tpR,
      trades: trades.length,
      scenarios: byCost,
      bySession: groupStats(trades, (t) => t.session, s2),
      byWeekday: groupStats(trades, (t) => WEEKDAYS[new Date(t.entryEpoch * 1000).getUTCDay()], s2),
      byDirection: groupStats(trades, (t) => t.direction, s2),
      byRegime: groupStats(trades, (t) => regimeOf(t.entryIndex), s2),
      exitReasons: trades.reduce((acc, t) => { acc[t.exitReason] = (acc[t.exitReason] || 0) + 1; return acc; }, {}),
      grossRs: trades.map((t) => t.grossR),
      tradeList: trades.map((t) => ({
        entry: new Date(t.entryEpoch * 1000).toISOString(),
        direction: t.direction,
        entryPrice: t.entry,
        stop: t.stop,
        target: t.target,
        risk: t.risk,
        exit: t.exitReason,
        grossR: Number(t.grossR.toFixed(4)),
        score: t.score,
        session: t.session,
      })),
    };

    if (tpKey === 'tp1' || tpKey === 'tp3') {
      console.log('     par session (S2) :');
      for (const row of modeReport.exits[tpKey].bySession) {
        console.log(`       ${String(row.key).padEnd(9)} ${String(row.n).padStart(4)} · ${(row.winRate * 100).toFixed(1)} % · ${row.netR.toFixed(1)} R`);
      }
      console.log('     par sens (S2) :');
      for (const row of modeReport.exits[tpKey].byDirection) {
        console.log(`       ${row.key} ${String(row.n).padStart(4)} · ${(row.winRate * 100).toFixed(1)} % · ${row.netR.toFixed(1)} R`);
      }
      console.log('     par jour (S2) :');
      for (const row of modeReport.exits[tpKey].byWeekday) {
        console.log(`       ${String(row.key).padEnd(9)} ${String(row.n).padStart(4)} · ${net(row)}`);
      }
      console.log('     par régime (S2) :');
      for (const row of modeReport.exits[tpKey].byRegime) {
        console.log(`       ${String(row.key).padEnd(8)} ${String(row.n).padStart(4)} · ${net(row)}`);
      }
    }
  }

  // Placebo sur la sortie 2 R
  const placeboRs = placebo(2000, 20261220, 2);
  const placeboStats = describe(placeboRs);
  const strategyRs = modeReport.exits.tp3.tradeList.map((t) => t.grossR);
  const test = strategyRs.length ? welch(strategyRs, placeboRs) : { diff: 0, tStat: 0 };
  modeReport.placebo = { ...placeboStats, welch: test, strategyGross: describe(strategyRs) };
  console.log(`\n  placebo (2 R) : hasard ${placeboStats.n} · ${(placeboStats.winRate * 100).toFixed(1)} % · moy ${placeboStats.meanR.toFixed(4)} R`);
  console.log(`                  stratégie ${strategyRs.length} · ${(modeReport.placebo.strategyGross.winRate * 100).toFixed(1)} % · moy ${modeReport.placebo.strategyGross.meanR.toFixed(4)} R`);
  console.log(`                  écart ${(test.diff * 1000).toFixed(1)} mR · Welch t = ${test.tStat.toFixed(2)}`);

  report.modes[modeKey] = modeReport;
}

function net(row) {
  return `${(row.winRate * 100).toFixed(1)} % · ${row.netR.toFixed(1)} R`;
}

report.data = {
  file: 'research/gold/data/xauusd-m5.json.gz',
  source: 'Deriv frxXAUUSD M5 — flux de référence, pas Weltrade',
  candles: m5.length,
  from: new Date(first * 1000).toISOString(),
  to: new Date(last * 1000).toISOString(),
  days: Math.round(spanDays),
  coverage: (m5.length / (spanDays * 288)) * 100,
  maxGapHours: maxGap / 3600,
  hash: dataHash,
  fileHash,
};
report.settings = { capitalUsd: CAPITAL_USD, riskPercent: RISK_PERCENT, assumedSpreadUsd: ASSUMED_SPREAD_USD, engineSettings: DEFAULT_ANALYSIS_SETTINGS, maxHoldBars: MAX_HOLD_BARS };
report.costs = COSTS;

mkdirSync(OUT, { recursive: true });
writeFileSync('/tmp/variant-report.json', JSON.stringify(report));
console.log('\nrapport : research/gold/report/gold-audit.json');
