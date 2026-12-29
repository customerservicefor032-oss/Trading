#!/usr/bin/env node
/**
 * Contrôle de la fiche de spécifications du symbole.
 *
 *   node research/mt5-import/check-specs.mjs [chemin/specs.json] [--stop 13.13]
 *
 * Refuse de calculer le moindre lot si une valeur obligatoire manque.
 * Aucune valeur par défaut n'est appliquée.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const path = argv.find((a) => !a.startsWith('--')) || join(HERE, 'specs.json');
const stopIndex = argv.indexOf('--stop');
const stopDistance = stopIndex >= 0 ? Number(argv[stopIndex + 1]) : null;

if (!existsSync(path)) {
  console.log(`Aucune fiche de spécifications : ${path}`);
  console.log('');
  console.log('Copiez specs.template.json vers specs.json, puis remplissez les valeurs');
  console.log('lues dans MT5. Tant que ce fichier est absent, aucun dimensionnement');
  console.log('de position ne peut être calculé.');
  process.exit(1);
}

const specs = JSON.parse(readFileSync(path, 'utf8'));

const REQUIRED = [
  ['contract_size_oz', 'taille du contrat'],
  ['volume_min_lots', 'volume minimum'],
  ['volume_step_lots', 'pas de volume'],
  ['tick_size', 'taille du tick'],
  ['tick_value_usd', 'valeur du tick'],
  ['levier', 'levier'],
];

const missing = REQUIRED.filter(([key]) => specs[key] === null || specs[key] === undefined || specs[key] === '');

console.log(`=== FICHE ${specs.symbol || '?'} — ${specs.broker || '?'} ===\n`);

const rows = [
  ['Taille du contrat', specs.contract_size_oz, 'oz'],
  ['Volume minimum', specs.volume_min_lots, 'lot'],
  ['Volume maximum', specs.volume_max_lots, 'lot'],
  ['Pas de volume', specs.volume_step_lots, 'lot'],
  ['Décimales', specs.digits, ''],
  ['Point', specs.point, ''],
  ['Taille du tick', specs.tick_size, ''],
  ['Valeur du tick', specs.tick_value_usd, 'USD'],
  ['Spread typique', specs.spread_typique_points, 'points'],
  ['Commission A/R', specs.commission_aller_retour_usd_par_lot, 'USD/lot'],
  ['Levier', specs.levier, ''],
  ['Marge initiale', specs.marge_initiale_pct, '%'],
  ['Niveau de stop', specs.stop_level_points, 'points'],
];
for (const [label, value, unit] of rows) {
  const shown = value === null || value === undefined || value === '' ? 'MANQUANT' : `${value} ${unit}`.trim();
  console.log(`  ${label.padEnd(20)} ${shown}`);
}

console.log('');

if (missing.length) {
  console.log(`INCOMPLET — ${missing.length} champ(s) obligatoire(s) manquant(s) :`);
  for (const [key, label] of missing) console.log(`  · ${label} (${key})`);
  console.log('');
  console.log('Aucun lot ne sera calculé. Ce n\'est pas un blocage technique : c\'est la');
  console.log('seule façon d\'éviter de dimensionner sur des valeurs inventées.');
  process.exit(1);
}

console.log('COMPLET — calculs possibles.\n');

const contract = specs.contract_size_oz;
const tickSize = specs.tick_size;
const tickValue = specs.tick_value_usd;
const minLot = specs.volume_min_lots;
const step = specs.volume_step_lots;
const leverage = specs.levier;

// Valeur d'un mouvement de 1 USD par once, pour 1 lot.
const usdPerDollarPerLot = (1 / tickSize) * tickValue;

console.log(`Valeur d'un mouvement de 1,00 USD sur l'or, pour 1 lot : ${usdPerDollarPerLot.toFixed(2)} USD`);
console.log(`(contrôle : ${contract} oz × 1 USD = ${contract} USD attendu)`);
if (Math.abs(usdPerDollarPerLot - contract) > 0.01) {
  console.log('  ÉCART : la valeur du tick ne correspond pas à la taille du contrat.');
  console.log('  Vérifiez les deux valeurs dans MT5 avant d\'aller plus loin.');
}

if (stopDistance !== null) {
  const budget = 10;
  const riskPerLot = stopDistance * usdPerDollarPerLot;
  const rawLots = budget / riskPerLot;
  const lots = Math.floor(rawLots / step) * step;
  console.log('');
  console.log(`Stop de ${stopDistance.toFixed(2)} USD · budget 10 USD (1 % de 1 000 USD)`);
  console.log(`  risque pour 1 lot : ${riskPerLot.toFixed(2)} USD`);
  console.log(`  volume brut       : ${rawLots.toFixed(4)} lot`);
  console.log(`  volume arrondi    : ${lots >= minLot ? lots.toFixed(2) + ' lot' : 'REFUSÉ (sous le minimum)'}`);
  if (lots >= minLot) {
    const price = 3650;
    const margin = (lots * contract * price) / leverage;
    console.log(`  risque réel       : ${(lots * riskPerLot).toFixed(2)} USD`);
    console.log(`  marge à ${price} USD/oz et 1:${leverage} : ${margin.toFixed(2)} USD`);
  }
}
