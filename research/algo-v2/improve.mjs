/**
 * Amélioration mesurée des signaux CONFIRMÉS existants.
 *
 * L'entrée du moteur n'est pas touchée : on ne change que la SORTIE et on
 * ajoute un filtre de tendance H4. Le simulateur est celui de lib.mjs,
 * avec vérification d'invariants avant tout affichage.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { DEFAULT_ANALYSIS_SETTINGS, MODES, STATE, aggregate, analyze } from '../../GoldSniperPro_Web/js/analysis.js';
import { atr, ema } from '../../GoldSniperPro_Web/js/engine.js';
import { invariants, simulate, stats } from './lib.mjs';

const SPREAD = 0.3, COST = 1.0, SLICE = 600;
const load = (p) => JSON.parse(gunzipSync(readFileSync(p)).toString())
  .map(([e, o, h, l, c]) => ({ epochSeconds: e, open: o, high: h, low: l, close: c }));

const usd = load('research/gold/data/xauusd-m5.json.gz');
const m15 = aggregate(usd, 300, 900);
const h1 = aggregate(m15, 900, 3600);
const h4 = aggregate(h1, 3600, 14400);

const idxAt = (series, tf, t) => {
  let lo = 0, hi = series.length - 1, found = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (series[m].epochSeconds + tf <= t) { found = m; lo = m + 1; } else hi = m - 1; }
  return found;
};

const h4Fast = ema(h4.map((c) => c.close), 50);
const h4Slow = ema(h4.map((c) => c.close), 200);
const h4Trend = (t) => {
  const i = idxAt(h4, 14400, t);
  if (i < 0 || !Number.isFinite(h4Fast[i]) || !Number.isFinite(h4Slow[i])) return 0;
  return h4Fast[i] > h4Slow[i] ? 1 : -1;
};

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
    signals.set(i, {
      dir: snap.direction === 'BUY' ? 1 : -1,
      close: entrySeries[i].close,
      stop: snap.levels.stopLoss,
      risk: snap.levels.riskPerUnit,
      tp2: snap.levels.tp3,
      h4: h4Trend(t),
    });
  }
  return signals;
}

const f = (s) => (s.n
  ? `${String(s.n).padStart(3)} · ${(s.win * 100).toFixed(0).padStart(3)}% · PF ${s.pf.toFixed(2)} · ${s.net.toFixed(0).padStart(4)}R · t ${s.t.toFixed(2).padStart(5)} · DD ${s.dd.toFixed(0).padStart(3)}R`
  : '  0');

const out = {};
let violationsTotal = 0;

console.log('=== AMÉLIORATION DES SIGNAUX CONFIRMÉS (simulateur vérifié) ===');
console.log('entrée inchangée · seule la sortie et le filtre H4 changent · coûts 1,0 USD\n');

for (const [modeKey, entrySeries, confirmSeries, contextSeries, tf] of [
  ['M15_SCALPING', m15, h1, h4, 900],
  ['M5_SCALPING', usd, m15, h1, 300],
]) {
  const signals = collect(modeKey, entrySeries, confirmSeries, contextSeries);
  const a = atr(entrySeries, 14);
  const from = entrySeries[0].epochSeconds;
  const to = entrySeries.at(-1).epochSeconds + tf;
  const span = to - from;
  const periods = {
    dev: [from, from + 0.4 * span],
    val: [from + 0.4 * span, from + 0.7 * span],
    test: [from + 0.7 * span, to],
    annee: [from, to],
  };

  out[modeKey] = { signals: signals.size, rows: [] };
  console.log(`--- ${modeKey} — ${signals.size} signaux confirmés ---`);

  for (const filter of ['aucun', 'H4']) {
    for (const variant of ['TP2R', 'TP4R', 'TRAIL2', 'TRAIL3']) {
      const per = {};
      for (const [name, period] of Object.entries(periods)) {
        const trades = simulate(entrySeries, a, signals, tf, { variant, filter, period });
        const violations = invariants(trades, variant);
        violationsTotal += violations.length;
        if (violations.length) console.log(`    INVARIANT VIOLÉ ${variant}/${filter}/${name} : ${violations.slice(0, 2).join(' · ')}`);
        per[name] = stats(trades.map((t) => t.grossR - COST / t.risk));
      }
      out[modeKey].rows.push({ filter, variant, per });
      console.log(`  ${filter.padEnd(5)} · ${variant.padEnd(6)} │ dev ${f(per.dev)} │ val ${f(per.val)} │ test ${f(per.test)} │ an ${f(per.annee)}`);
    }
  }
  console.log('');
}

console.log(`invariants violés : ${violationsTotal}`);
writeFileSync('research/algo-v2/report/improve.json', JSON.stringify(out, null, 2));
console.log('rapport : research/algo-v2/report/improve.json');
