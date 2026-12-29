/**
 * Contrôle de conformité : le moteur applique-t-il exactement la spec gelée ?
 *
 *   node research/btc/validation/conformance.mjs
 *
 * S'exécute UNIQUEMENT sur la fenêtre d'exploration (déjà ouverte).
 * La fenêtre scellée n'est jamais lue ici.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SPEC_CONSTANTS, COSTS, prepare, runBacktest, h4Direction, stats } from './engine.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');

const SPEC_HASH = 'c4aea9e4afcd279d267616a3385ea6b551a6e5cd23aa4205bf03f0bd2dcd5324';

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed += 1;
    failures.push({ name, error });
    console.log(`  ✗ ${name}\n      ${error.message}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const specRaw = readFileSync(join(HERE, 'spec.json'));
const spec = JSON.parse(specRaw.toString());
const specHash = createHash('sha256').update(specRaw).digest('hex');

console.log('=== CONFORMITÉ DU MOTEUR À LA SPÉCIFICATION GELÉE ===\n');
console.log(`empreinte spec.json : ${specHash}`);

test('l’empreinte de la spécification est celle gelée', () => {
  assert(specHash === SPEC_HASH, `attendu ${SPEC_HASH}, obtenu ${specHash}`);
});

test('les constantes du moteur correspondent au fichier de spécification', () => {
  assert(SPEC_CONSTANTS.H4 === spec.timeframes.direction, 'H4');
  assert(SPEC_CONSTANTS.M15 === spec.timeframes.entry, 'M15');
  assert(SPEC_CONSTANTS.M5 === spec.timeframes.trigger, 'M5');
  assert(SPEC_CONSTANTS.directionFast === spec.direction.fast, 'EMA rapide');
  assert(SPEC_CONSTANTS.directionSlow === spec.direction.slow, 'EMA lente');
  assert(SPEC_CONSTANTS.breakoutLookback === spec.entry.breakoutLookback, 'Donchian');
  assert(SPEC_CONSTANTS.atrPeriod === spec.risk.atrPeriod, 'ATR');
  assert(SPEC_CONSTANTS.stopAtrMultiple === spec.risk.stopAtrMultiple, 'multiplicateur stop');
  assert(SPEC_CONSTANTS.tp2R === spec.exit.tp2R, 'TP2');
  assert(SPEC_CONSTANTS.maxHoldBars === spec.exit.maxHoldBarsM5, 'expiration');
  assert(spec.exit.testedExit === 'tp2', 'sortie testée = TP2');
});

/* --- Données et fenêtres ------------------------------------------- */

const rows = JSON.parse(gunzipSync(readFileSync(join(ROOT, 'research', 'btc', 'data', 'bitstamp-m5.json.gz'))).toString());
const m5 = rows.map(([e, o, h, l, c]) => ({ epochSeconds: e, open: o, high: h, low: l, close: c }));

const dataStart = m5[0].epochSeconds;
const dataEnd = m5.at(-1).epochSeconds;
const splitEpoch = dataStart + Math.floor((dataEnd - dataStart) * 0.6);

console.log(`données : ${m5.length} bougies M5`);
console.log(`exploration : ${new Date(dataStart * 1000).toISOString().slice(0, 10)} → ${new Date(splitEpoch * 1000).toISOString().slice(0, 10)}`);
console.log(`scellée     : ${new Date(splitEpoch * 1000).toISOString().slice(0, 10)} → ${new Date(dataEnd * 1000).toISOString().slice(0, 10)}\n`);

const prepared = prepare(m5);
const { trades, audit } = runBacktest({ m5, prepared, from: dataStart, to: splitEpoch });

console.log(`exploration : ${trades.length} trades produits\n`);

/* --- Invariants sur chaque trade ----------------------------------- */

test('chaque entrée a lieu à la clôture d’une bougie M15', () => {
  const bad = trades.filter((trade) => trade.entryEpoch % 900 !== 0);
  assert(bad.length === 0, `${bad.length} entrée(s) hors clôture M15`);
});

test('le prix d’entrée est bien celui de la bougie M5 de clôture M15', () => {
  assert(audit.nonM15Entries === 0, `${audit.nonM15Entries} écart(s) de prix`);
});

test('chaque direction respecte l’EMA50/EMA200 H4', () => {
  // La dernière bougie H4 close est celle dont la fin est <= instant d'entrée.
  const bad = trades.filter((trade) => {
    let index = -1;
    for (let i = 0; i < prepared.h4.length; i += 1) {
      if (prepared.h4[i].epochSeconds + 14400 <= trade.entryEpoch) index = i;
      else break;
    }
    return index < 0 || h4Direction(prepared, index) !== trade.direction;
  });
  assert(bad.length === 0, `${bad.length} trade(s) contraires à la direction H4`);
});

test('le stop vaut exactement 1,5 × ATR(14) M15', () => {
  const bad = trades.filter((trade) => {
    const expected = 1.5 * trade.atr;
    return Math.abs(trade.risk - expected) > 1e-6;
  });
  assert(bad.length === 0, `${bad.length} stop(s) non conformes`);
});

test('l’objectif vaut exactement 4 R', () => {
  const bad = trades.filter((trade) => {
    const distance = Math.abs(trade.target - trade.entry);
    return Math.abs(distance - 4 * trade.risk) > 1e-6;
  });
  assert(bad.length === 0, `${bad.length} objectif(s) non conformes`);
});

test('le stop est du bon côté de l’entrée', () => {
  const bad = trades.filter((trade) =>
    trade.direction === 'BUY' ? trade.stop >= trade.entry : trade.stop <= trade.entry,
  );
  assert(bad.length === 0, `${bad.length} stop(s) du mauvais côté`);
});

test('aucun chevauchement de position', () => {
  assert(audit.overlap === 0, `${audit.overlap} chevauchement(s)`);
});

test('jamais deux entrées dans la même heure', () => {
  const hours = trades.map((trade) => Math.floor(trade.entryEpoch / 3600));
  const doublons = hours.filter((h, i) => i > 0 && h === hours[i - 1]);
  assert(doublons.length === 0, `${doublons.length} doublon(s) horaire(s)`);
});

test('aucune position ne dépasse 24 heures', () => {
  const bad = trades.filter((trade) => (trade.exitEpoch - trade.entryEpoch) > 24 * 3600 + 300);
  assert(bad.length === 0, `${bad.length} position(s) trop longue(s)`);
});

test('aucune violation de look-ahead', () => {
  assert(audit.lookAhead === 0, `${audit.lookAhead} violation(s)`);
});

test('une seule position à la fois : les sorties précèdent les entrées', () => {
  for (let k = 1; k < trades.length; k += 1) {
    assert(trades[k].entryEpoch >= trades[k - 1].exitEpoch, `trade ${k} entamé avant la sortie du précédent`);
  }
});

/* --- Reproductibilité de l'exploration ----------------------------- */

const s2 = COSTS.find((cost) => cost.id === 'S2');
const exploration = stats(trades, s2);
console.log(`\n  exploration (S2) : ${exploration.n} trades · PF ${exploration.profitFactor.toFixed(2)} · ${exploration.netR.toFixed(1)} R`);

test('le moteur reproduit le résultat d’exploration de référence', () => {
  assert(exploration.n >= 1000 && exploration.n <= 1400, `nombre de trades inattendu : ${exploration.n}`);
  assert(Math.abs(exploration.netR - 154.8) < 60, `net S2 inattendu : ${exploration.netR.toFixed(1)} R`);
});

console.log(`\n${'─'.repeat(56)}`);
console.log(`${passed} test(s) réussi(s), ${failed} échec(s).`);
if (failed) {
  for (const failure of failures) console.log(`  · ${failure.name} : ${failure.error.message}`);
  process.exit(1);
}
