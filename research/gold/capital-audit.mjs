/**
 * Audit correctif — capital 1 000 USD.
 *
 *   node research/gold/capital-audit.mjs
 *
 * Moteur inchangé. Aucune alerte, aucun ordre, aucun déploiement.
 *
 * Rejoue les signaux historiques XAUUSD et calcule, avec la fonction de
 * dimensionnement de production (planPosition), le volume réellement
 * possible selon la distance du stop.
 */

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
import { CONTRACT_SIZE_OZ, planPosition } from '../../GoldSniperPro_Web/js/engine.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'report');
const SPREAD = 0.3;
const SLIPPAGE = DEFAULT_ANALYSIS_SETTINGS.slippageUsd;
const SLICE = 600;
const HOLD_BARS = 288;

const SETTINGS = [
  { id: 'A', label: '50 USD · 0,5 % (défaut du code)', capital: 50, risk: 0.5 },
  { id: 'B', label: '1 000 USD · 0,5 % (capital seul changé)', capital: 1000, risk: 0.5 },
  { id: 'C', label: '1 000 USD · 1,0 % (demandé)', capital: 1000, risk: 1.0 },
  { id: 'D', label: '2 000 USD · 1,0 %', capital: 2000, risk: 1.0 },
  { id: 'E', label: '3 000 USD · 1,0 %', capital: 3000, risk: 1.0 },
];

const COSTS = [
  { id: 'S0', price: 0 },
  { id: 'S1', price: 0.3 },
  { id: 'S2', price: 1.0 },
  { id: 'S3', price: 2.0 },
];

const m5 = JSON.parse(gunzipSync(readFileSync(join(HERE, 'data', 'xauusd-m5.json.gz'))).toString())
  .map(([e, o, h, l, c]) => ({ epochSeconds: e, open: o, high: h, low: l, close: c }));

const m15 = aggregate(m5, 300, 900);
const h1 = aggregate(m15, 900, 3600);
const h4 = aggregate(h1, 3600, 14400);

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

/* 1. Collecte de tous les signaux confirmés */
function collect(modeKey) {
  const mode = MODES[modeKey];
  const series = modeKey === 'M5_SCALPING' ? m5 : m15;
  const confirm = modeKey === 'M5_SCALPING' ? m15 : h1;
  const context = modeKey === 'M5_SCALPING' ? h1 : h4;
  const signals = [];
  let lookAhead = 0;

  for (let i = 260; i < series.length; i += 1) {
    const t = series[i].epochSeconds + mode.entrySeconds;
    const ci = indexAtOrBefore(confirm, mode.confirmSeconds, t);
    const xi = indexAtOrBefore(context, mode.contextSeconds, t);
    if (ci < 0 || xi < 0) continue;

    const e = series.slice(Math.max(0, i - SLICE + 1), i + 1);
    const c = confirm.slice(Math.max(0, ci - SLICE + 1), ci + 1);
    const x = context.slice(Math.max(0, xi - SLICE + 1), xi + 1);

    if (e.at(-1).epochSeconds + mode.entrySeconds > t) lookAhead += 1;
    if (c.at(-1).epochSeconds + mode.confirmSeconds > t) lookAhead += 1;
    if (x.at(-1).epochSeconds + mode.contextSeconds > t) lookAhead += 1;

    const snapshot = analyze({
      modeKey,
      entryCandles: e,
      confirmCandles: c,
      contextCandles: x,
      bid: series[i].close - SPREAD / 2,
      ask: series[i].close + SPREAD / 2,
      nowEpochSeconds: t,
      quoteAgeSeconds: 0,
      capitalUsd: 1000,
      riskPercent: 1,
      settings: DEFAULT_ANALYSIS_SETTINGS,
    });

    if (snapshot.state !== STATE.CONFIRME || !snapshot.levels) continue;
    signals.push({
      epoch: t,
      m5Index: indexAtOrBefore(m5, 300, t),
      direction: snapshot.direction,
      close: series[i].close,
      stop: snapshot.levels.stopLoss,
      tp1: snapshot.levels.tp1,
      tp2: snapshot.levels.tp2,
      tp3: snapshot.levels.tp3,
      risk: snapshot.levels.riskPerUnit,
      sizingRisk: snapshot.levels.sizingRiskUsd,
      score: snapshot.score,
    });
  }
  return { signals, lookAhead };
}

/* 2. Volume possible selon le capital */
function lotsFor(signal, setting) {
  return planPosition(setting.capital, setting.risk, signal.sizingRisk).lots;
}

/* 3. Simulation des trades exécutables */
function simulate(signals, setting, tpKey) {
  const trades = [];
  let open = null;
  let lastExit = -1;

  const closeAt = (from, to) => {
    for (let j = from; j <= to; j += 1) {
      const candle = m5[j];
      if (!candle) break;
      const buy = open.direction === 'BUY';
      const hitStop = buy ? candle.low <= open.stop : candle.high >= open.stop;
      const hitTarget = buy ? candle.high >= open.target : candle.low <= open.target;
      if (hitStop || hitTarget) {
        open.exit = hitStop ? 'STOP' : 'TARGET';
        open.exitPrice = hitStop ? open.stop : open.target;
        return j;
      }
      if (j - open.entryIndex >= HOLD_BARS) {
        open.exit = 'EXPIRATION';
        open.exitPrice = candle.close;
        return j;
      }
    }
    return null;
  };

  for (const signal of signals) {
    const lots = lotsFor(signal, setting);
    if (open) {
      const at = indexAtOrBefore(m5, 300, signal.epoch) - 1;
      const end = closeAt(open.scanned + 1, at);
      if (end !== null) { trades.push(open); lastExit = end; open = null; }
      else if (at >= 0) open.scanned = at;
    }
    if (open) continue;
    if (signal.m5Index <= lastExit) continue;
    if (lots == null) continue;
    open = {
      ...signal,
      lots,
      target: signal[tpKey],
      entryIndex: signal.m5Index,
      scanned: signal.m5Index,
      exit: null,
      exitPrice: null,
    };
  }
  if (open) {
    const end = closeAt(open.scanned + 1, m5.length - 1);
    if (end === null) { open.exit = 'EXPIRATION'; open.exitPrice = m5.at(-1).close; }
    trades.push(open);
  }

  for (const trade of trades) {
    const move = trade.direction === 'BUY' ? trade.exitPrice - trade.close : trade.close - trade.exitPrice;
    trade.grossR = move / trade.risk;
    trade.riskUsd = trade.lots * CONTRACT_SIZE_OZ * trade.risk;
  }
  return trades;
}

function stats(trades, costPrice) {
  const rs = trades.map((t) => t.grossR - costPrice / t.risk);
  if (!rs.length) return { n: 0, netR: 0, netUsd: 0, winRate: 0, profitFactor: 0, tStat: 0, maxDrawdownR: 0, worstStreak: 0, avgRiskUsd: 0, avgLots: 0 };
  const usd = trades.map((t, k) => rs[k] * t.riskUsd);
  const wins = rs.filter((r) => r > 0);
  const losses = rs.filter((r) => r <= 0);
  const gp = wins.reduce((s, r) => s + r, 0);
  const gl = Math.abs(losses.reduce((s, r) => s + r, 0));
  const mean = rs.reduce((s, r) => s + r, 0) / rs.length;
  const sd = Math.sqrt(rs.reduce((s, r) => s + (r - mean) ** 2, 0) / (rs.length - 1));
  let equity = 0, peak = 0, dd = 0, streak = 0, worst = 0;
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
    netUsd: usd.reduce((s, v) => s + v, 0),
    expectancyR: mean,
    tStat: sd > 0 ? mean / (sd / Math.sqrt(rs.length)) : 0,
    maxDrawdownR: dd,
    worstStreak: worst,
    avgRiskUsd: trades.reduce((s, t) => s + t.riskUsd, 0) / trades.length,
    avgLots: trades.reduce((s, t) => s + t.lots, 0) / trades.length,
  };
}

/* 4. Exécution */
const report = { generatedAt: new Date().toISOString(), contractOz: CONTRACT_SIZE_OZ, settings: SETTINGS, costs: COSTS, modes: {} };

console.log('=== AUDIT CAPITAL — XAUUSD ===');
console.log(`contrat supposé par le code : ${CONTRACT_SIZE_OZ} oz · volume min 0,01 · pas 0,01`);
console.log(`spread supposé ${SPREAD} USD · slippage ${SLIPPAGE} USD\n`);

for (const modeKey of Object.keys(MODES)) {
  const { signals, lookAhead } = collect(modeKey);
  const modeReport = { signals: signals.length, lookAhead, buys: signals.filter((s) => s.direction === 'BUY').length, sells: signals.filter((s) => s.direction === 'SELL').length, executable: {}, exits: {} };

  console.log(`--- ${MODES[modeKey].label} ---`);
  console.log(`  ${signals.length} signaux confirmés (BUY ${modeReport.buys} / SELL ${modeReport.sells}) · look-ahead ${lookAhead}`);

  for (const setting of SETTINGS) {
    const lots = signals.map((s) => lotsFor(s, setting));
    const ok = lots.filter((l) => l != null).length;
    modeReport.executable[setting.id] = { ok, total: signals.length, pct: (100 * ok) / signals.length };
    console.log(`  ${setting.id} ${setting.label.padEnd(38)} ${String(ok).padStart(4)}/${signals.length} exécutables (${((100 * ok) / signals.length).toFixed(1)} %)`);
  }

  const risks = signals.map((s) => s.risk).sort((a, b) => a - b);
  const q = (p) => risks[Math.floor(p * (risks.length - 1))];
  console.log(`  distance au stop : médiane ${q(0.5).toFixed(2)} USD · 10e ${q(0.1).toFixed(2)} · 90e ${q(0.9).toFixed(2)} · max ${risks.at(-1).toFixed(2)}`);

  for (const setting of SETTINGS) {
    modeReport.exits[setting.id] = {};
    for (const [tpKey, tpR] of [['tp1', 1], ['tp2', 1.5], ['tp3', 2]]) {
      const trades = simulate(signals, setting, tpKey);
      const byCost = Object.fromEntries(COSTS.map((c) => [c.id, stats(trades, c.price)]));
      modeReport.exits[setting.id][tpKey] = { tpR, trades: trades.length, scenarios: byCost };
      const s = byCost.S2;
      if (['C','D','E'].includes(setting.id) && s.n > 0) {
        console.log(`    ${setting.id} · sortie ${tpR} R : ${String(s.n).padStart(3)} trades · ${(s.winRate * 100).toFixed(1)} % · PF ${s.profitFactor.toFixed(2)} · ${s.netR.toFixed(1)} R · ${s.netUsd.toFixed(1)} USD · t ${s.tStat.toFixed(2)} · DD ${s.maxDrawdownR.toFixed(1)} R · lot moy ${s.avgLots.toFixed(3)} · risque moy ${s.avgRiskUsd.toFixed(2)} USD`);
      }
    }
  }
  report.modes[modeKey] = modeReport;
  console.log('');
}

/* 5. Marge et sensibilité au contrat */
console.log('=== MARGE (non vérifiée par l\'application) ===');
const samplePrice = m5.at(-1).close;
const notionalPerLot = samplePrice * CONTRACT_SIZE_OZ;
console.log(`  or à ${samplePrice.toFixed(2)} USD · 1 lot = ${CONTRACT_SIZE_OZ} oz = ${notionalPerLot.toFixed(0)} USD notionnels`);
console.log(`  0,01 lot = ${(notionalPerLot * 0.01).toFixed(0)} USD notionnels → marge requise :`);
for (const lev of [30, 100, 500]) {
  const margin = notionalPerLot * 0.01 / lev;
  console.log(`    levier 1:${String(lev).padEnd(3)} → ${margin.toFixed(2)} USD (${((margin / 1000) * 100).toFixed(1)} % d'un capital de 1 000 USD)`);
}
report.margin = { price: samplePrice, notionalPerLot, per001: Object.fromEntries([30, 100, 500].map((l) => [l, (notionalPerLot * 0.01) / l])) };

console.log('\n=== SENSIBILITÉ AU CONTRAT (si Weltrade ≠ 100 oz) ===');
console.log('  capital 1 000 USD · risque 1 % · stop médian 8,11 USD');
for (const oz of [1, 10, 100]) {
  const riskPerLot = (8.11 + SPREAD / 2 + SLIPPAGE) * oz;
  const raw = 10 / riskPerLot;
  console.log(`    contrat ${String(oz).padStart(3)} oz → risque par lot ${riskPerLot.toFixed(1)} USD · volume brut ${raw.toFixed(3)} lot · ${raw < 0.01 ? 'REFUSÉ (sous 0,01)' : 'exécutable'}`);
}

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'capital-audit.json'), JSON.stringify(report, null, 2));
console.log('\nrapport : research/gold/report/capital-audit.json');
