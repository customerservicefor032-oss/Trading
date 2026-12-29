/**
 * Tests des modules BTCUSD. Aucun framework, aucune dépendance.
 *   node tests/btc/run.mjs
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  createEmptyProfile,
  isProfileValidated,
  missingFields,
  validateProfile,
  PROFILE_UNVALIDATED,
} from '../../archive/btc-v1/js/btc/profile.js';
import { planBtcPosition, SIZING_STATUS } from '../../archive/btc-v1/js/btc/risk.js';
import {
  analyzeBtc,
  closedCandles,
  marketStructure,
  scoreSetup,
  trendH1,
  triggerM5,
  volatilityRegime,
  BTC_STATE,
  DEFAULT_BTC_SETTINGS,
  DIRECTION,
} from '../../archive/btc-v1/js/btc/analysis.js';
import { alertKeyFor, alertKindFor, buildBtcAlert, buildBtcCancellation, BTC_ALERT } from '../../archive/btc-v1/js/btc/alerts.js';
import { BtcReferenceFeed, parseHistoryFrame, parseTickFrame, normalizeCandles, timeframeFromCandles } from '../../archive/btc-v1/js/btc/feed.js';
import {
  activeInstrument,
  mustClearCandles,
  plannedInstrument,
  INSTRUMENT,
} from '../../archive/btc-v1/js/instrument-switch.js';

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

function near(actual, expected, tolerance, message) {
  if (Math.abs(actual - expected) > tolerance) {
    throw new Error(`${message} — attendu ≈${expected}, obtenu ${actual}`);
  }
}

function section(title) {
  console.log(`\n${title}`);
}

/** Série synthétique : tendance + oscillation, OHLC cohérents, alignée sur `endEpoch`. */
function series({ count, step, start = 90000, drift = 2, wave = 300, wavePeriod = 9, volatility = 40, endEpoch = 1700000000 }) {
  const candles = [];
  const epoch0 = endEpoch - (count - 1) * step;
  let previousClose = start;
  for (let i = 0; i < count; i += 1) {
    const center = start + i * drift + wave * Math.sin(i / wavePeriod);
    const open = previousClose;
    const close = center;
    candles.push({
      epochSeconds: epoch0 + i * step,
      open,
      high: Math.max(open, close) + volatility,
      low: Math.min(open, close) - volatility,
      close,
    });
    previousClose = close;
  }
  return candles;
}

/* ------------------------------------------------------------------ */
section('1. Profil broker');
/* ------------------------------------------------------------------ */

test('un profil vierge est non validé et liste tous les champs manquants', () => {
  const profile = createEmptyProfile();
  const verdict = validateProfile(profile);
  eq(verdict.validated, false, 'profil vierge');
  assert(verdict.message.includes(PROFILE_UNVALIDATED), 'message attendu');
  assert(verdict.missing.includes('contractSize'), 'contractSize doit manquer');
  assert(verdict.missing.includes('tickValue'), 'tickValue doit manquer');
  assert(verdict.missing.includes('quoteWeekend'), 'quoteWeekend doit manquer');
});

test('aucune valeur n’est inventée par défaut', () => {
  const profile = createEmptyProfile();
  for (const key of ['contractSize', 'minVolume', 'volumeStep', 'tickSize', 'tickValue']) {
    eq(profile[key], null, `${key} doit rester null`);
  }
});

test('un profil partiel reste non validé', () => {
  const profile = { ...createEmptyProfile(), symbol: 'BTCUSD', contractSize: 1, minVolume: 0.01 };
  eq(isProfileValidated(profile), false, 'profil partiel');
  assert(missingFields(profile).includes('tickValue'), 'tickValue doit manquer');
});

test('un profil complet est validé', () => {
  const profile = {
    ...createEmptyProfile(),
    symbol: 'BTCUSD',
    contractSize: 1,
    minVolume: 0.01,
    volumeStep: 0.01,
    tickSize: 0.01,
    tickValue: 0.01,
    spreadUsd: 20,
    commissionPerLot: 0,
    stopLevelPoints: 0,
    quoteWeekend: true,
  };
  const verdict = validateProfile(profile);
  eq(verdict.validated, true, 'profil complet');
  eq(verdict.missing.length, 0, 'aucun champ manquant');
});

/* ------------------------------------------------------------------ */
section('2. Dimensionnement (risque 1 % max)');
/* ------------------------------------------------------------------ */

/** Profil FICTIF, uniquement pour vérifier l'arithmétique. Ce n'est pas Weltrade. */
const PROFIL_FICTIF = {
  ...createEmptyProfile(),
  symbol: 'PROFIL-DE-TEST-UNIQUEMENT',
  contractSize: 1,
  minVolume: 0.01,
  volumeStep: 0.01,
  tickSize: 0.01,
  tickValue: 0.01,
  spreadUsd: 20,
  commissionPerLot: 5,
  stopLevelPoints: 0,
  quoteWeekend: true,
};

test('profil non validé : aucun dimensionnement, statut explicite', () => {
  const plan = planBtcPosition({ profile: createEmptyProfile(), capitalUsd: 50, riskPercent: 1, entry: 90000, stop: 89500 });
  eq(plan.status, SIZING_STATUS.PROFIL_NON_VALIDE, 'statut');
  eq(plan.lots, null, 'aucun lot');
  assert(plan.reason.includes(PROFILE_UNVALIDATED), 'raison explicite');
});

test('capital 50 USD : le lot minimum est refusé (règle absolue)', () => {
  const plan = planBtcPosition({ profile: PROFIL_FICTIF, capitalUsd: 50, riskPercent: 1, entry: 90000, stop: 89500 });
  eq(plan.status, SIZING_STATUS.REFUSE, 'statut');
  eq(plan.lots, null, 'aucun lot');
  near(plan.budget, 0.5, 1e-9, 'budget 1 % de 50');
  assert(/Lot minimum/.test(plan.reason), 'raison lisible');
});

test('le risque n’est jamais augmenté pour faire entrer la position', () => {
  const plan = planBtcPosition({ profile: PROFIL_FICTIF, capitalUsd: 50, riskPercent: 5, entry: 90000, stop: 89500 });
  near(plan.budget, 0.5, 1e-9, 'plafond à 1 %');
  eq(plan.status, SIZING_STATUS.REFUSE, 'statut');
  assert(plan.assumptions.some((line) => line.includes('plafond')), 'plafond signalé');
});

test('capital suffisant : lot calculé et perte plafonnée au budget', () => {
  const plan = planBtcPosition({ profile: PROFIL_FICTIF, capitalUsd: 5000, riskPercent: 1, entry: 90000, stop: 89500 });
  eq(plan.status, SIZING_STATUS.OK, 'statut');
  eq(plan.lots, 0.09, 'lot après spread et commission');
  assert(plan.lossIfStopped <= plan.budget + 1e-9, `perte ${plan.lossIfStopped} ≤ budget ${plan.budget}`);
  assert(plan.costsPerLot > 0, 'les frais sont bien comptés');
});

test('stop plus serré que le stop level du broker : refus', () => {
  const profile = { ...PROFIL_FICTIF, stopLevelPoints: 1000, tickSize: 0.01 };
  const plan = planBtcPosition({ profile, capitalUsd: 5000, riskPercent: 1, entry: 90000, stop: 89999.9 });
  eq(plan.status, SIZING_STATUS.REFUSE, 'statut');
  assert(/trop serré/.test(plan.reason), 'raison stop level');
});

test('entrée et stop confondus : refus, pas de division par zéro', () => {
  const plan = planBtcPosition({ profile: PROFIL_FICTIF, capitalUsd: 5000, riskPercent: 1, entry: 90000, stop: 90000 });
  eq(plan.status, SIZING_STATUS.INVALIDE, 'statut');
  eq(plan.lots, null, 'aucun lot');
});

test('le Reward/Risk est calculé quand le TP est fourni', () => {
  const plan = planBtcPosition({
    profile: PROFIL_FICTIF,
    capitalUsd: 5000,
    riskPercent: 1,
    entry: 90000,
    stop: 89500,
    takeProfit: 90750,
  });
  near(plan.rewardRisk, 1.5, 1e-9, 'R:R');
});

/* ------------------------------------------------------------------ */
section('3. Structure et indicateurs');
/* ------------------------------------------------------------------ */

test('les bougies non clôturées sont écartées', () => {
  const candles = series({ count: 10, step: 300 });
  const now = candles.at(-1).epochSeconds + 100; // dernière bougie encore ouverte
  const closed = closedCandles(candles, 300, now);
  eq(closed.length, 9, 'bougies clôturées');
});

test('une tendance haussière donne un biais BUY', () => {
  const structure = marketStructure(series({ count: 120, step: 900, drift: 30, wave: 200 }), 3);
  eq(structure.bias, DIRECTION.BUY, 'biais');
  assert(structure.lastHigh !== null, 'swing haut trouvé');
});

test('une tendance baissière donne un biais SELL', () => {
  const structure = marketStructure(series({ count: 120, step: 900, drift: -30, wave: 200 }), 3);
  eq(structure.bias, DIRECTION.SELL, 'biais');
});

test('le régime de volatilité est classé par percentile', () => {
  const flat = Array.from({ length: 120 }, (_, i) => (i < 100 ? 10 : 40));
  const regime = volatilityRegime(flat, DEFAULT_BTC_SETTINGS);
  eq(regime.regime, 'EXCESSIVE', 'volatilité excessive détectée');
  const calm = Array.from({ length: 120 }, (_, i) => (i < 100 ? 40 : 10));
  eq(volatilityRegime(calm, DEFAULT_BTC_SETTINGS).regime, 'BASSE', 'volatilité basse détectée');
});

test('H1 sans ADX suffisant ne donne pas de direction', () => {
  const flat = Array.from({ length: 260 }, (_, i) => ({
    epochSeconds: 1700000000 + i * 3600,
    open: 90000,
    high: 90010,
    low: 89990,
    close: 90000 + (i % 2),
  }));
  const trend = trendH1(flat, DEFAULT_BTC_SETTINGS);
  eq(trend.direction, DIRECTION.NEUTRE, 'direction');
  assert(trend.reasons.some((line) => line.includes('ADX')), 'ADX signalé');
});

/* ------------------------------------------------------------------ */
section('4. Score');
/* ------------------------------------------------------------------ */

const trendFort = {
  direction: DIRECTION.BUY,
  ema50: 90500,
  ema200: 88000,
  adx: 30,
  diPlus: 28,
  diMinus: 12,
  slope: 120,
};
const structureBuy = { bias: DIRECTION.BUY, bos: DIRECTION.BUY, choch: null };
const triggerBuy = {
  direction: DIRECTION.BUY,
  checks: { emaBuy: true, emaSell: false, rsiBuy: true, rsiSell: false, macdBuy: true, macdSell: false, adxBuy: true, adxSell: false },
};

test('toutes les confirmations réunies : score 100', () => {
  const scored = scoreSetup(
    { trend: trendFort, structure: structureBuy, trigger: triggerBuy, volatility: { regime: 'NORMALE' }, traps: { type: null }, spreadOk: true },
    DEFAULT_BTC_SETTINGS,
  );
  eq(scored.direction, DIRECTION.BUY, 'direction');
  eq(scored.score, 100, 'score');
  eq(scored.breakdown.reduce((sum, part) => sum + part.max, 0), 100, 'total des poids');
});

test('un déclencheur contraire annule la direction', () => {
  const scored = scoreSetup(
    { trend: trendFort, structure: structureBuy, trigger: { ...triggerBuy, direction: DIRECTION.SELL }, volatility: { regime: 'NORMALE' }, traps: { type: null }, spreadOk: true },
    DEFAULT_BTC_SETTINGS,
  );
  eq(scored.direction, DIRECTION.NEUTRE, 'direction');
  eq(scored.score, 0, 'score');
});

test('un piège contre le sens retire des points', () => {
  const avecPiege = scoreSetup(
    { trend: trendFort, structure: structureBuy, trigger: triggerBuy, volatility: { regime: 'NORMALE' }, traps: { type: 'BEARISH_TRAP' }, spreadOk: true },
    DEFAULT_BTC_SETTINGS,
  );
  eq(avecPiege.score, 95, 'score sans le bonus de piège');
});

/* ------------------------------------------------------------------ */
section('5. Analyse complète');
/* ------------------------------------------------------------------ */

const NOW = 1700300000;
const h1 = series({ count: 300, step: 3600, drift: 40, wave: 400, volatility: 60, endEpoch: NOW - 3600 });
const m15 = series({ count: 500, step: 900, drift: 15, wave: 200, volatility: 35, endEpoch: NOW - 900 });
const m5 = series({ count: 800, step: 300, drift: 5, wave: 120, volatility: 25, endEpoch: NOW - 300 });
const nowM5 = NOW;

test('profil non validé : état explicite, aucun niveau exploitable', () => {
  const snapshot = analyzeBtc({
    h1,
    m15,
    m5,
    bid: 90000,
    ask: 90020,
    nowEpochSeconds: nowM5,
    quoteAgeSeconds: 2,
    profile: createEmptyProfile(),
  });
  eq(snapshot.state, BTC_STATE.PROFIL_NON_VALIDE, 'état');
  eq(snapshot.levels, null, 'aucun niveau');
  eq(snapshot.exploitable, false, 'non exploitable');
  assert(snapshot.executionNotes.some((line) => line.includes(PROFILE_UNVALIDATED)), 'note explicite');
});

test('données insuffisantes : état DONNÉES, pas de crash', () => {
  const snapshot = analyzeBtc({ h1: [], m15: [], m5: [], nowEpochSeconds: 1700000000, profile: PROFIL_FICTIF });
  eq(snapshot.state, BTC_STATE.DONNEES, 'état');
  eq(snapshot.exploitable, false, 'non exploitable');
});

test('cotation périmée : jamais CONFIRMÉ', () => {
  const snapshot = analyzeBtc({
    h1,
    m15,
    m5,
    bid: 90000,
    ask: 90020,
    nowEpochSeconds: nowM5,
    quoteAgeSeconds: 999,
    profile: PROFIL_FICTIF,
  });
  assert(snapshot.state !== BTC_STATE.CONFIRME, `état ${snapshot.state}`);
  eq(snapshot.gates.cotation, false, 'porte cotation');
});

test('spread trop large : jamais CONFIRMÉ', () => {
  const snapshot = analyzeBtc({
    h1,
    m15,
    m5,
    bid: 90000,
    ask: 95000,
    nowEpochSeconds: nowM5,
    quoteAgeSeconds: 1,
    profile: PROFIL_FICTIF,
  });
  assert(snapshot.state !== BTC_STATE.CONFIRME, `état ${snapshot.state}`);
  eq(snapshot.gates.spread, false, 'porte spread');
});

test('CONFIRMÉ implique des niveaux et un état cohérent', () => {
  const snapshot = analyzeBtc({
    h1,
    m15,
    m5,
    bid: 90000,
    ask: 90005,
    nowEpochSeconds: nowM5,
    quoteAgeSeconds: 1,
    profile: PROFIL_FICTIF,
  });
  if (snapshot.state === BTC_STATE.CONFIRME) {
    assert(snapshot.levels !== null, 'niveaux présents');
    eq(snapshot.exploitable, true, 'exploitable');
    assert(snapshot.score >= DEFAULT_BTC_SETTINGS.minScore, 'score au-dessus du seuil');
    assert(snapshot.direction !== DIRECTION.NEUTRE, 'direction définie');
    const { stopLoss, tp1 } = snapshot.levels;
    if (snapshot.direction === DIRECTION.BUY) assert(stopLoss < snapshot.price && tp1 > snapshot.price, 'SL/TP BUY cohérents');
    else assert(stopLoss > snapshot.price && tp1 < snapshot.price, 'SL/TP SELL cohérents');
  } else {
    assert(snapshot.levels === null || snapshot.exploitable === false, 'état non confirmé cohérent');
  }
});

test('aucun signal confirmé sans les trois timeframes alignés', () => {
  const snapshot = analyzeBtc({
    h1: series({ count: 300, step: 3600, drift: -40, wave: 400, volatility: 60 }),
    m15: series({ count: 500, step: 900, drift: 15, wave: 200, volatility: 35 }),
    m5,
    bid: 90000,
    ask: 90005,
    nowEpochSeconds: nowM5,
    quoteAgeSeconds: 1,
    profile: PROFIL_FICTIF,
  });
  assert(snapshot.state !== BTC_STATE.CONFIRME, `état ${snapshot.state}`);
});

/* ------------------------------------------------------------------ */
section('6. Alertes — module désactivé');
/* ------------------------------------------------------------------ */

const snapshotConfirme = {
  instrument: 'BTCUSD',
  state: BTC_STATE.CONFIRME,
  exploitable: true,
  direction: DIRECTION.BUY,
  score: 88,
  levels: { entryLow: 90000, entryHigh: 90050, stopLoss: 89500, tp1: 90500, tp2: 90750, tp3: 91000 },
};

const sizingOk = { status: SIZING_STATUS.OK, lots: 0.01, lossIfStopped: 0.48 };
const sizingRefus = { status: SIZING_STATUS.REFUSE, lots: null, reason: 'Lot minimum 0.01 refusé : 9.00 USD pour 0.50 USD.' };

test('un BUY confirmé ne produit plus aucune alerte', () => {
  eq(alertKindFor(snapshotConfirme, sizingOk), null, 'type');
  eq(buildBtcAlert(snapshotConfirme, sizingOk), null, 'message');
});

test('un SELL confirmé ne produit plus aucune alerte', () => {
  const sell = { ...snapshotConfirme, direction: DIRECTION.SELL };
  eq(alertKindFor(sell, sizingOk), null, 'type');
  eq(buildBtcAlert(sell, sizingOk), null, 'message');
});

test('un refus de lot ne produit plus aucune alerte', () => {
  eq(alertKindFor(snapshotConfirme, sizingRefus), null, 'type');
  eq(buildBtcAlert(snapshotConfirme, sizingRefus), null, 'message');
});

test('POTENTIEL et profil non validé restent muets', () => {
  eq(alertKindFor({ ...snapshotConfirme, state: BTC_STATE.POTENTIEL, exploitable: false }, sizingOk), null, 'potentiel');
  eq(alertKindFor({ ...snapshotConfirme, state: BTC_STATE.PROFIL_NON_VALIDE, exploitable: false }, sizingOk), null, 'profil');
});

test('la clé d’alerte est nulle : rien à dédupliquer', () => {
  eq(alertKeyFor(snapshotConfirme, sizingOk), null, 'clé');
});

test('une annulation ne produit plus aucune alerte', () => {
  eq(buildBtcCancellation({ previous: { direction: DIRECTION.BUY, stopLoss: 89500 }, reason: 'CHOCH M15' }), null, 'annulation');
});

/* ------------------------------------------------------------------ */
section('7. Bascule Gold / BTCUSD');
/* ------------------------------------------------------------------ */

const samediMidi = Date.UTC(2026, 11, 19, 9, 0) / 1000; // samedi 12:00 à Antananarivo
const mercrediMidi = Date.UTC(2026, 11, 16, 9, 0) / 1000; // mercredi 12:00

test('samedi : le calendrier prévoit BTCUSD, mais la bascule refuse', () => {
  eq(plannedInstrument(samediMidi).instrument, INSTRUMENT.BTC, 'calendrier');
  const actif = activeInstrument({ nowEpochSeconds: samediMidi, goldFresh: true, btcFresh: true });
  assert(actif.instrument !== INSTRUMENT.BTC, `BTC ne doit jamais être actif (obtenu ${actif.instrument})`);
  eq(actif.disabled, true, 'désactivation signalée');
});

test('mercredi : moteur Gold prévu', () => {
  eq(plannedInstrument(mercrediMidi).instrument, INSTRUMENT.GOLD, 'instrument prévu');
});

test('instrument prévu muet : repli sur l’autre', () => {
  const actif = activeInstrument({ nowEpochSeconds: samediMidi, goldFresh: true, btcFresh: false, btcProfileValidated: true });
  eq(actif.instrument, INSTRUMENT.GOLD, 'repli');
  eq(actif.fallback, true, 'repli signalé');
});

test('les deux muets : aucune analyse', () => {
  const actif = activeInstrument({ nowEpochSeconds: samediMidi, goldFresh: false, btcFresh: false });
  eq(actif.instrument, INSTRUMENT.AUCUN, 'instrument');
  assert(actif.reason.length > 0, 'raison renseignée');
  assert(/suspendue|DÉSACTIVÉ/.test(actif.reason), 'raison explicite');
});

test('samedi sans cotation Gold : aucune analyse, jamais BTC', () => {
  const actif = activeInstrument({ nowEpochSeconds: samediMidi, goldFresh: false, btcFresh: true, btcProfileValidated: true });
  eq(actif.instrument, INSTRUMENT.AUCUN, 'instrument');
  eq(actif.blocked, true, 'bloqué');
  assert(actif.reason.includes('DÉSACTIVÉ'), 'motif explicite');
});

test('changement d’instrument : bougies à vider', () => {
  eq(mustClearCandles(INSTRUMENT.GOLD, INSTRUMENT.BTC), true, 'changement');
  eq(mustClearCandles(INSTRUMENT.BTC, INSTRUMENT.BTC), false, 'même instrument');
});

/* ------------------------------------------------------------------ */
section('8. Flux de référence');
/* ------------------------------------------------------------------ */

test('les trames Deriv sont normalisées', () => {
  const candles = parseHistoryFrame({
    msg_type: 'history',
    candles: [{ epoch: 1700000000, open: 1, high: 2, low: 0.5, close: 1.5 }],
  });
  eq(candles.length, 1, 'une bougie');
  eq(candles[0].epochSeconds, 1700000000, 'epoch');
  eq(candles[0].close, 1.5, 'close');
});

test('une trame invalide ne casse rien', () => {
  eq(parseHistoryFrame(null).length, 0, 'null');
  eq(parseHistoryFrame({ candles: 'x' }).length, 0, 'mauvais type');
  eq(normalizeCandles([{ epoch: 'a' }]).length, 0, 'epoch invalide');
});

test('une trame tick donne bid/ask', () => {
  const quote = parseTickFrame({ msg_type: 'tick', tick: { epoch: 1700000000, quote: 90000, bid: 89995, ask: 90005 } });
  eq(quote.bid, 89995, 'bid');
  eq(quote.ask, 90005, 'ask');
});

test('le timeframe est déduit de l’espacement réel des bougies', () => {
  const m5 = [0, 1, 2, 3].map((i) => ({ epoch: 1700000000 + i * 300, close: 1, open: 1, high: 1, low: 1 }));
  const h1 = [0, 1, 2].map((i) => ({ epoch: 1700000000 + i * 3600, close: 1, open: 1, high: 1, low: 1 }));
  eq(timeframeFromCandles(m5), 'M5', 'M5');
  eq(timeframeFromCandles(h1), 'H1', 'H1');
  eq(timeframeFromCandles([{ epoch: 1, close: 1 }]), null, 'une seule bougie');
  eq(timeframeFromCandles(null), null, 'null');
});

test('une trame sans msg_type est quand même reconnue comme historique', () => {
  const feed = new BtcReferenceFeed({ onCandles: () => {} });
  const received = [];
  feed.onCandles = (key, candles) => received.push({ key, count: candles.length });
  feed.handleFrame({ candles: [{ epoch: 1700000000, open: 1, high: 2, low: 0.5, close: 1.5 }, { epoch: 1700000300, open: 1.5, high: 2, low: 1, close: 1.8 }] });
  eq(received.length, 1, 'trame traitée');
  eq(received[0].key, 'M5', 'timeframe déduit');
});

/* ------------------------------------------------------------------ */
section('9. Intégrité du moteur Gold (v29.4.1)');
/* ------------------------------------------------------------------ */

const GOLD_BASELINE = {
  'GoldSniperPro_Web/js/analysis.js': 'dc7e2aab82d6f3b8b97ec868bd15361458071c61b73fb8e736bf974139e7b824',
  'GoldSniperPro_Web/js/engine.js': 'c3ca21b172fcea6199e788e9e248d7119c2afbe43fdc3bd98394369560918994',
  'GoldSniperPro_Web/js/smc.js': '308bd5638ba023cb8b794297b5de10958f7091d04525879dd07cc0a4b970e552',
  'GoldSniperPro_Web/js/session.js': '092aa4a2d460d3f44292834802f37ce4f29545dc12a80e957a04caa3f76798ed',
  'GoldSniperPro_Web/js/alerts.js': '19193268140e5c7c488b988d3fad030b32e7d3690bf8e12b7e20c583cafa4a2a',
  'GoldSniperPro_Web/js/app.js': '7abc3a8f5720d1cc699ac4200433b068a0f9181c00caaf6a1ee1ac8ba908c654',
  'GoldSniperPro_Web/js/deriv.js': '4311cede9fd3af41ee7383f075ce191b7b2920ab5fcccffbc91a57d203a9083e',
  'GoldSniperPro_Web/index.html': '16a4c7f95d876cfdb4b59834b4c9a6a7f9686cdddc753932765a2ee51b24b061',
  'GoldSniperPro_Web/sw.js': '2fca7cc8acf4758a7530f21e73da4d308f3b0a2fae7bfb0fd4b419728562850d',
  'push/monitor.mjs': 'e1d3269c45a87c383210a8e254bbef66840d1ae4de4f9f1527b927dfb1c35ced',
  '.github/workflows/watch.yml': '2a2a7a42ba17a87ef4422dad7d4a9d84924f8264a219d93469c8a2679231a99f',
};

test('les fichiers Gold et le robot sont inchangés (empreinte SHA-256)', () => {
  const changed = [];
  for (const [path, expected] of Object.entries(GOLD_BASELINE)) {
    const actual = createHash('sha256').update(readFileSync(join(ROOT, path))).digest('hex');
    if (actual !== expected) changed.push(`${path} (${actual.slice(0, 12)}…)`);
  }
  if (changed.length) throw new Error(`fichiers modifiés : ${changed.join(', ')}`);
});

test('les modules BTC n’importent jamais le moteur Gold', () => {
  const files = ['profile.js', 'risk.js', 'analysis.js', 'feed.js', 'alerts.js'];
  const offenders = [];
  for (const file of files) {
    const source = readFileSync(join(ROOT, 'archive/btc-v1/js/btc', file), 'utf8');
    if (/from '\.\.\/analysis\.js'|from '\.\.\/smc\.js'|from '\.\.\/alerts\.js'/.test(source)) offenders.push(file);
  }
  if (offenders.length) throw new Error(`import interdit : ${offenders.join(', ')}`);
});

test('BTC n’hérite pas des spécifications Deriv pour le dimensionnement', () => {
  const source = readFileSync(join(ROOT, 'archive/btc-v1/js/btc/risk.js'), 'utf8');
  assert(!/CONTRACT_SIZE_OZ|100\s*\*\s*risk|frxXAUUSD|cryBTCUSD/.test(source), 'aucune constante d’un autre broker');
});

/* ------------------------------------------------------------------ */

console.log(`\n${'─'.repeat(56)}`);
console.log(`${passed} test(s) réussi(s), ${failed} échec(s).`);
if (failed) {
  for (const failure of failures) console.log(`  · ${failure.name} : ${failure.error.message}`);
  process.exit(1);
}
