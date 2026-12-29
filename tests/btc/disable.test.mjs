/**
 * Preuves de désactivation du module BTCUSD.
 *
 *   node tests/btc/disable.test.mjs
 *
 * Ce fichier attaque le verrou : arguments forgés, objets de statut modifiés,
 * signaux confirmés authentiques, balayage d'un an de bascule. Aucun de ces
 * essais ne doit produire d'alerte.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BTC_STATUS,
  assertBtcUsable,
  btcDisabledReason,
  btcStatusLabel,
  guardBtc,
  isBtcEnabled,
} from '../../archive/btc-v1/js/btc/activation.js';
import { alertKeyFor, alertKindFor, buildBtcAlert, buildBtcCancellation } from '../../archive/btc-v1/js/btc/alerts.js';
import { analyzeBtc, BTC_STATE, DIRECTION } from '../../archive/btc-v1/js/btc/analysis.js';
import { createEmptyProfile } from '../../archive/btc-v1/js/btc/profile.js';
import { SIZING_STATUS } from '../../archive/btc-v1/js/btc/risk.js';
import { activeInstrument, INSTRUMENT } from '../../archive/btc-v1/js/instrument-switch.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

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

function eq(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message} — attendu ${JSON.stringify(expected)}, obtenu ${JSON.stringify(actual)}`);
}

function section(title) {
  console.log(`\n${title}`);
}

const PROFIL_TEST = {
  ...createEmptyProfile(),
  symbol: 'PROFIL-FICTIF',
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

function series({ count, step, start = 90000, drift = 5, wave = 120, volatility = 25, endEpoch = 1700300000 }) {
  const candles = [];
  const epoch0 = endEpoch - (count - 1) * step;
  let previous = start;
  for (let i = 0; i < count; i += 1) {
    const close = start + i * drift + wave * Math.sin(i / 9);
    candles.push({
      epochSeconds: epoch0 + i * step,
      open: previous,
      high: Math.max(previous, close) + volatility,
      low: Math.min(previous, close) - volatility,
      close,
    });
    previous = close;
  }
  return candles;
}

/* ------------------------------------------------------------------ */
section('1. Verrou d’activation');
/* ------------------------------------------------------------------ */

test('le module est désactivé', () => {
  eq(isBtcEnabled(), false, 'état');
  eq(BTC_STATUS.enabled, false, 'statut');
  eq(BTC_STATUS.code, 'DISABLED_BACKTEST_NOT_VALIDATED', 'code');
});

test('le libellé de statut est celui exigé', () => {
  eq(btcStatusLabel(), 'BTCUSD DÉSACTIVÉ — BACKTEST NON VALIDÉ', 'libellé');
});

test('aucun argument ne peut activer le module', () => {
  const tentatives = [
    [],
    [true],
    [{ enabled: true }],
    [{ force: true }],
    ['BTC_ENABLED'],
    [{ env: { BTC_ENABLED: '1' } }],
  ];
  for (const args of tentatives) {
    eq(isBtcEnabled(...args), false, `arguments ${JSON.stringify(args)}`);
  }
});

test('le statut est gelé : impossible de le réécrire', () => {
  const avant = BTC_STATUS.enabled;
  try {
    BTC_STATUS.enabled = true;
  } catch {
    /* mode strict : l'écriture lève, c'est attendu */
  }
  eq(BTC_STATUS.enabled, avant, 'statut inchangé');
  assert(Object.isFrozen(BTC_STATUS), 'objet gelé');
  assert(Object.isFrozen(BTC_STATUS.evidence), 'preuves gelées');
});

test('guardBtc refuse et explique', () => {
  const guard = guardBtc();
  eq(guard.allowed, false, 'refus');
  assert(guard.reason.includes('BACKTEST NON VALIDÉ'), 'motif');
});

test('assertBtcUsable lève une erreur explicite', () => {
  let leve = false;
  try {
    assertBtcUsable();
  } catch (error) {
    leve = true;
    assert(error.message.includes('DÉSACTIVÉ'), 'message');
  }
  assert(leve, 'erreur levée');
});

test('le motif de désactivation cite les preuves du backtest', () => {
  const motif = btcDisabledReason();
  assert(/t = 1,12|t = 1.12/.test(motif), 'statistique citée');
  assert(/out-of-sample/i.test(motif), 'OOS cité');
});

/* ------------------------------------------------------------------ */
section('2. Aucune alerte ne peut être construite');
/* ------------------------------------------------------------------ */

const snapshotConfirme = {
  instrument: 'BTCUSD',
  state: BTC_STATE.CONFIRME,
  exploitable: true,
  direction: DIRECTION.BUY,
  score: 95,
  levels: { entryLow: 90000, entryHigh: 90050, stopLoss: 89500, tp1: 90500, tp2: 90750, tp3: 91000 },
};

const sizingOk = { status: SIZING_STATUS.OK, lots: 0.01, lossIfStopped: 0.48 };
const sizingRefus = { status: SIZING_STATUS.REFUSE, lots: null, reason: 'Lot minimum refusé.' };

test('BUY confirmé : rien', () => {
  eq(alertKindFor(snapshotConfirme, sizingOk), null, 'type');
  eq(buildBtcAlert(snapshotConfirme, sizingOk), null, 'message');
  eq(alertKeyFor(snapshotConfirme, sizingOk), null, 'clé');
});

test('SELL confirmé : rien', () => {
  const sell = { ...snapshotConfirme, direction: DIRECTION.SELL };
  eq(alertKindFor(sell, sizingOk), null, 'type');
  eq(buildBtcAlert(sell, sizingOk), null, 'message');
});

test('refus de lot : rien', () => {
  eq(alertKindFor(snapshotConfirme, sizingRefus), null, 'type');
  eq(buildBtcAlert(snapshotConfirme, sizingRefus), null, 'message');
});

test('annulation : rien', () => {
  eq(buildBtcCancellation({ previous: { direction: DIRECTION.BUY, stopLoss: 89500 } }), null, 'annulation');
});

test('snapshot forgé avec tous les drapeaux à true : rien', () => {
  const forge = {
    ...snapshotConfirme,
    exploitable: true,
    enabled: true,
    force: true,
    bypass: true,
    state: BTC_STATE.CONFIRME,
  };
  eq(buildBtcAlert(forge, sizingOk), null, 'message');
  eq(buildBtcAlert(forge, { ...sizingOk, forced: true }), null, 'message avec sizing forcé');
});

test('appels répétés : le verrou ne s’use pas', () => {
  for (let i = 0; i < 100; i += 1) {
    eq(buildBtcAlert(snapshotConfirme, sizingOk), null, `appel ${i}`);
  }
});

test('un signal réellement confirmé par le moteur ne produit rien', () => {
  const h1 = series({ count: 300, step: 3600, drift: 40, wave: 400, volatility: 60, endEpoch: 1700300000 - 3600 });
  const m15 = series({ count: 500, step: 900, drift: 15, wave: 200, volatility: 35, endEpoch: 1700300000 - 900 });
  const m5 = series({ count: 800, step: 300, drift: 5, wave: 120, volatility: 25, endEpoch: 1700300000 - 300 });

  const snapshot = analyzeBtc({
    h1,
    m15,
    m5,
    bid: m5.at(-1).close - 1.5,
    ask: m5.at(-1).close + 1.5,
    nowEpochSeconds: 1700300000,
    quoteAgeSeconds: 1,
    profile: PROFIL_TEST,
  });

  eq(buildBtcAlert(snapshot, sizingOk), null, 'alerte issue du moteur');
  eq(alertKindFor(snapshot, sizingOk), null, 'type issue du moteur');
});

/* ------------------------------------------------------------------ */
section('3. La bascule ne sélectionne jamais BTC');
/* ------------------------------------------------------------------ */

test('balayage de 400 jours × 4 combinaisons de cotations', () => {
  const debut = Date.UTC(2026, 0, 1, 0, 0) / 1000;
  const combinaisons = [
    { goldFresh: true, btcFresh: true },
    { goldFresh: true, btcFresh: false },
    { goldFresh: false, btcFresh: true },
    { goldFresh: false, btcFresh: false },
  ];
  let btc = 0;
  for (let t = debut; t < debut + 400 * 86400; t += 3600) {
    for (const combo of combinaisons) {
      const actif = activeInstrument({ nowEpochSeconds: t, ...combo, btcProfileValidated: true });
      if (actif.instrument === INSTRUMENT.BTC) btc += 1;
    }
  }
  eq(btc, 0, 'sélections BTC');
});

test('le week-end renvoie Gold ou rien, jamais BTC', () => {
  const samedi = Date.UTC(2026, 11, 19, 9, 0) / 1000;
  for (const goldFresh of [true, false, null]) {
    for (const btcFresh of [true, false, null]) {
      const actif = activeInstrument({ nowEpochSeconds: samedi, goldFresh, btcFresh, btcProfileValidated: true });
      assert(actif.instrument !== INSTRUMENT.BTC, `BTC sélectionné (${goldFresh}/${btcFresh})`);
      eq(actif.disabled, true, 'désactivation signalée');
    }
  }
});

/* ------------------------------------------------------------------ */
section('4. Aucun câblage en production');
/* ------------------------------------------------------------------ */

const PRODUCTION_FILES = [
  'GoldSniperPro_Web/js/app.js',
  'GoldSniperPro_Web/index.html',
  'GoldSniperPro_Web/sw.js',
  'push/monitor.mjs',
  '.github/workflows/watch.yml',
];

test('aucun fichier de production ne référence le module BTC', () => {
  const offenders = [];
  for (const path of PRODUCTION_FILES) {
    const source = readFileSync(join(ROOT, path), 'utf8');
    if (/js\/btc\/|btc\/analysis|btc\/alerts|instrument-switch|analyzeBtc/.test(source)) offenders.push(path);
  }
  if (offenders.length) throw new Error(`câblage détecté : ${offenders.join(', ')}`);
});

test('les modules BTC n’émettent ni réseau ni voix', () => {
  const files = ['activation.js', 'alerts.js', 'analysis.js', 'risk.js', 'profile.js', 'feed.js'];
  const interdits = /speechSynthesis|SpeechSynthesisUtterance|new Audio\(|showNotification\(|webpush|fetch\(/;
  const offenders = [];
  for (const file of files) {
    const source = readFileSync(join(ROOT, 'archive/btc-v1/js/btc', file), 'utf8');
    if (interdits.test(source)) offenders.push(file);
  }
  if (offenders.length) throw new Error(`effet de bord détecté : ${offenders.join(', ')}`);
});

test('les fichiers de recherche sont conservés', () => {
  const conserves = [
    'archive/btc-v1/js/btc/analysis.js',
    'archive/btc-v1/js/btc/feed.js',
    'archive/btc-v1/js/btc/profile.js',
    'archive/btc-v1/js/btc/risk.js',
    'archive/btc-v1/js/btc/alerts.js',
    'tests/btc/backtest.mjs',
    'tests/btc/fetch-history.mjs',
    'tests/btc/report/backtest-report.json',
  ];
  for (const path of conserves) {
    readFileSync(join(ROOT, path));
  }
});

/* ------------------------------------------------------------------ */

console.log(`\n${'─'.repeat(56)}`);
console.log(`${passed} test(s) réussi(s), ${failed} échec(s).`);
if (failed) {
  for (const failure of failures) console.log(`  · ${failure.name} : ${failure.error.message}`);
  process.exit(1);
}
