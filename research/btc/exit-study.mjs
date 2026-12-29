/**
 * Étude de sortie sur l'approche B (Donchian + filtre H4).
 *
 *   node research/btc/exit-study.mjs
 *
 * Question : l'avantage observé dépend-il de la politique de sortie ?
 * Toutes les variantes sont montrées, aucune n'est sélectionnée.
 */

import { load, aggregate, APPROACHES, simulate, stats, COSTS } from './compare.mjs';

const POLICIES = [
  { id: 'TP1', label: 'objectif 1 R', policy: { tpR: 1, breakevenAtR: null, trailAtr: null } },
  { id: 'TP1.5', label: 'objectif 1,5 R', policy: { tpR: 1.5, breakevenAtR: null, trailAtr: null } },
  { id: 'TP2', label: 'objectif 2 R', policy: { tpR: 2, breakevenAtR: null, trailAtr: null } },
  { id: 'TP3', label: 'objectif 3 R', policy: { tpR: 3, breakevenAtR: null, trailAtr: null } },
  { id: 'TP4', label: 'objectif 4 R', policy: { tpR: 4, breakevenAtR: null, trailAtr: null } },
  { id: 'BE1', label: 'équilibre à 1 R, objectif 2 R', policy: { tpR: 2, breakevenAtR: 1, trailAtr: null } },
  { id: 'TRAIL', label: 'suivi 1,5 ATR, sans objectif', policy: { tpR: null, breakevenAtR: 1, trailAtr: 1.5 } },
];

const m5 = load();
const m15 = aggregate(m5, 900);
const h1 = aggregate(m5, 3600);
const h4 = aggregate(m5, 14400);

const start = m5[0].epochSeconds;
const end = m5.at(-1).epochSeconds;
const split = start + Math.floor((end - start) * 0.6);
const approach = APPROACHES.find((a) => a.id === 'B');

console.log('=== APPROCHE B — SENSIBILITÉ À LA SORTIE (exploration) ===');
console.log(`${new Date(start * 1000).toISOString().slice(0, 10)} → ${new Date(split * 1000).toISOString().slice(0, 10)}\n`);

const s2 = COSTS.find((c) => c.id === 'S2');
const rows = [];
for (const variant of POLICIES) {
  const { trades } = simulate(m5, m15, h1, h4, approach, start, split, variant.policy);
  const gross = stats(trades, COSTS[0]);
  const net = stats(trades, s2);
  rows.push({ id: variant.id, label: variant.label, gross, net });
  console.log(
    `  ${variant.id.padEnd(6)} ${variant.label.padEnd(32)} ${String(gross.n).padStart(4)} trades · ` +
      `${(gross.winRate * 100).toFixed(1)} % · PF ${gross.pf.toFixed(2)} · brut ${gross.netR.toFixed(1)} R · ` +
      `S2 ${net.netR.toFixed(1)} R · t ${gross.tStat.toFixed(2)}`,
  );
}

const positifs = rows.filter((r) => r.gross.netR > 0).length;
const significatifs = rows.filter((r) => r.gross.tStat > 1.96).length;
const rentablesS2 = rows.filter((r) => r.net.netR > 0).length;
console.log(`\n  variantes positives brutes : ${positifs}/${rows.length}`);
console.log(`  variantes significatives (t > 1,96) : ${significatifs}/${rows.length}`);
console.log(`  variantes rentables après coûts S2 : ${rentablesS2}/${rows.length}`);
