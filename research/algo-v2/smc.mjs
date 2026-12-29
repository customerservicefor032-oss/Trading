/**
 * Les modules SMC de l'application discriminent-ils ?
 *
 * On prend les signaux CONFIRMÉS et on compare, à sortie identique (2 R),
 * les trades où le module va dans le sens du signal et ceux où il ne va pas.
 * Si l'app est « puissante », le premier groupe doit dominer.
 */

import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { DEFAULT_ANALYSIS_SETTINGS, MODES, STATE, aggregate, analyze } from '../../GoldSniperPro_Web/js/analysis.js';
import { atr } from '../../GoldSniperPro_Web/js/engine.js';
import { simulate, stats } from './lib.mjs';

const SPREAD = 0.3, COST = 1.0, SLICE = 600;
const load = (p) => JSON.parse(gunzipSync(readFileSync(p)).toString())
  .map(([e, o, h, l, c]) => ({ epochSeconds: e, open: o, high: h, low: l, close: c }));

const usd = load('research/gold/data/xauusd-m5.json.gz');
const m15 = aggregate(usd, 300, 900);
const h1 = aggregate(m15, 900, 3600);
const h4 = aggregate(h1, 3600, 14400);
const idxAt = (s, tf, t) => { let lo = 0, hi = s.length - 1, f = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (s[m].epochSeconds + tf <= t) { f = m; lo = m + 1; } else hi = m - 1; } return f; };

const sideOf = (dir) => (dir === 1 ? 'HAUSSIER' : 'BAISSIER');
const moduleOf = (smc, key) => (smc && smc.modules ? smc.modules.find((m) => m.key === key) : null);

function collect(modeKey, entrySeries, confirmSeries, contextSeries) {
  const mode = MODES[modeKey];
  const signals = new Map();
  for (let i = 260; i < entrySeries.length; i += 1) {
    const t = entrySeries[i].epochSeconds + mode.entrySeconds;
    const ci = idxAt(confirmSeries, mode.confirmSeconds, t);
    const xi = idxAt(contextSeries, mode.contextSeconds, t);
    if (ci < 0 || xi < 0) continue;
    const snap = analyze({
      modeKey,
      entryCandles: entrySeries.slice(Math.max(0, i - SLICE + 1), i + 1),
      confirmCandles: confirmSeries.slice(Math.max(0, ci - SLICE + 1), ci + 1),
      contextCandles: contextSeries.slice(Math.max(0, xi - SLICE + 1), xi + 1),
      bid: entrySeries[i].close - SPREAD / 2, ask: entrySeries[i].close + SPREAD / 2,
      nowEpochSeconds: t, quoteAgeSeconds: 0,
      capitalUsd: 1000, riskPercent: 1, settings: DEFAULT_ANALYSIS_SETTINGS,
    });
    if (snap.state !== STATE.CONFIRME || !snap.levels) continue;
    const dir = snap.direction === 'BUY' ? 1 : -1;
    const want = sideOf(dir);
    const aligned = (key) => {
      const m = moduleOf(snap.smc, key);
      return m ? m.side === want : false;
    };
    signals.set(i, {
      dir, close: entrySeries[i].close, stop: snap.levels.stopLoss,
      risk: snap.levels.riskPerUnit, tp2: snap.levels.tp3,
      fvg: aligned('fvg'), ob: aligned('orderBlock'), liq: aligned('liquidity'),
      structure: aligned('structure'),
      anySmc: aligned('fvg') || aligned('orderBlock') || aligned('liquidity'),
      score: snap.score,
    });
  }
  return signals;
}

const f = (s) => (s.n ? `${String(s.n).padStart(3)} · ${(s.win * 100).toFixed(0).padStart(3)}% · PF ${s.pf.toFixed(2)} · ${s.net.toFixed(0).padStart(4)}R · t ${s.t.toFixed(2).padStart(5)}` : '  0');
const R = (trades) => stats(trades.map((t) => t.grossR - COST / t.risk));

console.log('=== LES MODULES SMC DISCRIMINENT-ILS ? ===');
console.log('sortie identique (2 R) · coûts 1,0 USD · année complète\n');

for (const [modeKey, entrySeries, confirmSeries, contextSeries, tf] of [
  ['M15_SCALPING', m15, h1, h4, 900],
  ['M5_SCALPING', usd, m15, h1, 300],
]) {
  const signals = collect(modeKey, entrySeries, confirmSeries, contextSeries);
  const a = atr(entrySeries, 14);
  const period = [entrySeries[0].epochSeconds, entrySeries.at(-1).epochSeconds + tf];
  const run = (pred) => simulate(entrySeries, a, signals, tf, { variant: 'TP2R', filter: pred, period });

  console.log(`--- ${modeKey} — ${signals.size} signaux ---`);
  console.log(`  ${'filtre'.padEnd(28)} │ AVEC le module                     │ SANS le module`);
  const groups = [
    ['tous les signaux', null],
    ['FVG aligné', (s) => s.fvg],
    ['Order Block aligné', (s) => s.ob],
    ['Liquidité alignée', (s) => s.liq],
    ['Structure BOS/CHOCH alignée', (s) => s.structure],
    ['au moins un module aligné', (s) => s.anySmc],
    ['aucun module aligné', (s) => !s.anySmc],
    ['score ≥ 70', (s) => s.score >= 70],
    ['score < 70', (s) => s.score < 70],
  ];
  for (const [label, pred] of groups) {
    if (pred === null) {
      console.log(`  ${label.padEnd(28)} │ ${f(R(run(() => true)))}`);
      continue;
    }
    const withIt = R(run(pred));
    const without = R(run((s) => !pred(s)));
    console.log(`  ${label.padEnd(28)} │ ${f(withIt)} │ ${f(without)}`);
  }
  console.log('');
}
