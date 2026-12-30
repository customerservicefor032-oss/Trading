/**
 * Suite du moteur Or Momentum. Aucun navigateur, aucun réseau : les bougies
 * sont fabriquées, le moteur est appelé tel qu'en production.
 */

import {
  OM_DEFAULTS,
  OM_UNITES,
  adxSeries,
  atrSeries,
  closedSeries,
  emaSeries,
  evaluateOrMomentum,
  orMomentumKey,
} from '../js/or_momentum.js';

let pass = 0;
let fail = 0;
const echecs = [];

function ok(condition, label) {
  if (condition) { pass += 1; return; }
  fail += 1;
  echecs.push(label);
}

function eq(actual, expected, label) {
  const identique = JSON.stringify(actual) === JSON.stringify(expected);
  if (identique) { pass += 1; return; }
  fail += 1;
  echecs.push(`${label} (attendu ${JSON.stringify(expected)}, obtenu ${JSON.stringify(actual)})`);
}

const bougie = (epochSeconds, open, high, low, close) => ({ epochSeconds, open, high, low, close });

function proche(actual, expected, label, tolerance = 0.02) {
  if (Math.abs(Number(actual) - Number(expected)) <= tolerance) { pass += 1; return; }
  fail += 1;
  echecs.push(`${label} (attendu ${expected}, obtenu ${actual})`);
}

const T0 = Date.UTC(2026, 11, 30, 0, 0, 0) / 1000;
/* Les séries M15 se terminent à 12:00 UTC : en pleine séance 08h–17h. */
const FIN = T0 + 12 * 3600;

/** H1 haussière régulière : 260 bougies, +0,5 par heure, mèches contenues. */
function h1Haussiere(n = 260) {
  const debut = FIN - n * 3600;
  return Array.from({ length: n }, (_, i) => {
    const p = 3400 + i * 0.5;
    return bougie(debut + i * 3600, p, p + 0.9, p - 0.9, p + 0.4);
  });
}

/** H1 baissière symétrique. */
function h1Baissiere(n = 260) {
  const debut = FIN - n * 3600;
  return Array.from({ length: n }, (_, i) => {
    const p = 3600 - i * 0.5;
    return bougie(debut + i * 3600, p, p + 0.9, p - 0.9, p - 0.4);
  });
}

/**
 * M15 calme puis cassure : `sens` = 'BUY' ou 'SELL', la dernière bougie casse
 * franchement les trois précédentes.
 */
function m15Cassure(sens, { heures = 100, base = 3550 } = {}) {
  const bougies = [];
  const debut = FIN - heures * 900;
  for (let i = 0; i < heures; i += 1) {
    const p = base + i * 0.35;
    bougies.push(bougie(debut + i * 900, p, p + 1.1, p - 1.1, p + 0.2));
  }
  const derniere = bougies[bougies.length - 1].close;
  if (sens === 'BUY') {
    bougies.push(bougie(FIN, derniere + 2, derniere + 9, derniere + 1.5, derniere + 8));
  } else {
    bougies.push(bougie(FIN, derniere - 2, derniere - 1.5, derniere - 9, derniere - 8));
  }
  return bougies;
}

/* ------------------------------------------------------------- indicateurs */

{
  eq(emaSeries([1, 2, 3, 4, 5], 3)[1], null, 'I1 EMA : rien avant la période');
  eq(emaSeries([1, 2, 3, 4, 5], 3)[2], 2, 'I2 EMA : graine = moyenne des 3 premiers');
  eq(Number(emaSeries([1, 2, 3, 4, 5], 3)[4].toFixed(4)), 4, 'I3 EMA : suit une rampe linéaire');

  const atr = atrSeries([bougie(0, 10, 12, 8, 11), bougie(1, 11, 13, 11, 12)], 2);
  eq(atr[0], null, 'I4 ATR : rien avant la période');
  eq(Number(atr[1].toFixed(3)), 3, 'I5 ATR : moyenne des deux vraies étendues');

  const hausse = Array.from({ length: 60 }, (_, i) => {
    const p = 100 + i;
    return bougie(i, p, p + 0.6, p - 0.4, p + 0.5);
  });
  const adx = adxSeries(hausse, 14);
  ok(adx[25] === null, 'I6 ADX : rien avant 2 × période');
  ok(adx[59] !== null && adx[59] > 60, 'I7 ADX : forte hausse régulière au-dessus de 60');
  const plat = Array.from({ length: 60 }, (_, i) => bougie(i, 100, 100.5, 99.5, 100));
  ok(adxSeries(plat, 14)[59] < 5, 'I8 ADX : marché plat sous 5');

  const maintenant = 1000;
  const melange = [bougie(maintenant - 900, 1, 1, 1, 1), bougie(maintenant, 2, 2, 2, 2)];
  eq(closedSeries(melange, 900, maintenant).length, 1, 'I9 bougies closes : la bougie en formation est exclue');
}

/* ----------------------------------------------------------------- moteur */

{
  const h1 = h1Haussiere();
  const m15 = m15Cassure('BUY');
  const maintenant = m15[m15.length - 1].epochSeconds + 900;
  const signal = evaluateOrMomentum({ m15, h1, nowSec: maintenant });

  eq(signal.conditionsOk, true, 'M1 cassure haussière en tendance, séance ouverte : signal');
  eq(signal.direction, 'BUY', 'M2 sens BUY');
  eq(signal.score, 5, 'M3 cinq conditions réunies');
  eq(signal.plan.direction, 'BUY', 'M4 plan BUY');
  eq(signal.plan.entry, Number(m15[m15.length - 1].close.toFixed(2)), 'M5 entrée = clôture de la bougie de cassure');
  const atr = signal.plan.atr;
  proche(signal.plan.risk, 1.5 * atr, 'M6 stop = 1,5 × ATR');
  proche(signal.plan.stopLoss, signal.plan.entry - 1.5 * atr, 'M7 stop sous l’entrée en BUY');
  proche(signal.plan.tp, signal.plan.entry + 3 * atr, 'M8 objectif à 3 × ATR');
  eq(signal.plan.tpR, 2, 'M9 rapport 2 : 1');
  eq(signal.plan.expireAt, m15[m15.length - 1].epochSeconds + 24 * 900, 'M10 expiration 24 bougies plus tard');
  eq(orMomentumKey(signal.unite, signal.direction, signal.trigger), `OM|M15|BUY|${m15[m15.length - 1].epochSeconds}`, 'M11 clé de dédoublonnage');
}

{
  const m15 = m15Cassure('SELL');
  const signal = evaluateOrMomentum({ m15, h1: h1Baissiere(), nowSec: m15[m15.length - 1].epochSeconds + 900 });
  eq(signal.conditionsOk, true, 'M12 cassure baissière en tendance descendante : signal');
  eq(signal.direction, 'SELL', 'M13 sens SELL');
  ok(signal.plan.stopLoss > signal.plan.entry, 'M14 stop au-dessus de l’entrée en SELL');
  ok(signal.plan.tp < signal.plan.entry, 'M15 objectif sous l’entrée en SELL');
}

{
  const m15 = m15Cassure('SELL');
  const signal = evaluateOrMomentum({ m15, h1: h1Haussiere(), nowSec: m15[m15.length - 1].epochSeconds + 900 });
  eq(signal.conditionsOk, false, 'M16 cassure contre la tendance H1 : refus');
  eq(signal.plan, null, 'M17 refus : aucun plan');
  eq(signal.conditions.find((c) => c.key === 'tendance').ok, false, 'M18 refus :tendance non cochée');
  ok(/REFUS/.test(signal.state), 'M19 refus : état explicite');
}

{
  const m15 = m15Cassure('BUY').map((c) => bougie(c.epochSeconds + 8 * 3600, c.open, c.high, c.low, c.close));
  const signal = evaluateOrMomentum({ m15, h1: h1Haussiere(), nowSec: m15[m15.length - 1].epochSeconds + 900 });
  eq(signal.conditionsOk, false, 'M20 bougie à 03h UTC : hors séance');
  eq(signal.state, 'HORS SÉANCE', 'M21 état hors séance');
}

{
  const plat = Array.from({ length: 120 }, (_, i) => {
    const p = 3550 + (i % 2 === 0 ? 0.4 : -0.4);
    return bougie(FIN - (120 - i) * 900, p, p + 0.5, p - 0.5, p);
  });
  const signal = evaluateOrMomentum({ m15: plat, h1: h1Haussiere(), nowSec: FIN });
  eq(signal.conditionsOk, false, 'M22 marché sans cassure : aucun signal');
  eq(signal.state, 'PAS DE CASSURE', 'M23 état sans cassure');
  eq(signal.score < 5, true, 'M24 score incomplet');
}

{
  const m15 = m15Cassure('BUY');
  const signal = evaluateOrMomentum({ m15, h1: h1Haussiere().slice(0, 120), nowSec: m15[m15.length - 1].epochSeconds + 900 });
  eq(signal.conditionsOk, false, 'M25 pas assez d’historique H1 : refus');
  ok(/DONNÉES/.test(signal.state), 'M26 état données insuffisantes');
}

{
  /* La bougie en formation casse mais n'est pas close : elle doit être ignorée. */
  const m15 = m15Cassure('BUY');
  const derniere = m15[m15.length - 1];
  const enCours = bougie(derniere.epochSeconds + 900, derniere.close, derniere.close + 40, derniere.close, derniere.close + 39);
  const signal = evaluateOrMomentum({
    m15: [...m15, enCours],
    h1: h1Haussiere(),
    nowSec: derniere.epochSeconds + 900,
  });
  eq(signal.trigger, derniere.epochSeconds, 'M27 bougie en formation ignorée : le signal reste celui de la bougie close');
  eq(signal.conditionsOk, true, 'M28 le signal de la bougie close reste valable');
}

{
  const m15 = m15Cassure('BUY');
  const signal = evaluateOrMomentum({ m15, h1: h1Haussiere(), nowSec: m15[m15.length - 1].epochSeconds + 900 });
  eq(evaluateOrMomentum({ m15: [], h1: [], nowSec: 1 }).conditionsOk, false, 'M29 flux vide : aucun signal');
  eq(evaluateOrMomentum({}).plan, null, 'M30 appel sans argument : aucun plan');
  eq(Object.keys(OM_DEFAULTS).length > 0, true, 'M31 réglages par défaut exposés');
  eq(signal.conditions.length, 5, 'M32 cinq conditions affichées');
  ok(signal.conditions.every((c) => typeof c.label === 'string' && c.label.length > 3), 'M33 chaque condition porte un libellé lisible');
}

/* --------------------------------------------------- unités M5 et M15 */

function serieCassure(sens, pas, nombre) {
  const bougies = [];
  const debut = FIN - nombre * pas;
  for (let i = 0; i < nombre; i += 1) {
    const p = 3550 + i * (pas === 300 ? 0.15 : 0.35);
    bougies.push(bougie(debut + i * pas, p, p + 1.1, p - 1.1, p + 0.2));
  }
  const derniere = bougies[bougies.length - 1].close;
  const marge = pas === 300 ? 8 : 8;
  bougies.push(sens === 'BUY'
    ? bougie(FIN, derniere + 2, derniere + marge, derniere + 1.5, derniere + marge - 1)
    : bougie(FIN, derniere - 2, derniere - 1.5, derniere - marge, derniere - marge + 1));
  return bougies;
}

{
  eq(OM_UNITES.M5.step, 300, 'U1 le M5 avance par 300 secondes');
  eq(OM_UNITES.M15.step, 900, 'U2 le M15 avance par 900 secondes');
  eq(OM_UNITES.M15.cassure, 2, 'U3 le M15 casse les 2 dernières bougies');
  eq([OM_UNITES.M15.sessionDebut, OM_UNITES.M15.sessionFin], [4, 17], 'U4 séance 04h–17h UTC, soit 07h–20h à Madagascar');
}

{
  const m5 = serieCassure('BUY', 300, 100);
  const signal = evaluateOrMomentum({ unite: 'M5', bougies: m5, h1: h1Haussiere(), nowSec: FIN + 300 });
  eq(signal.unite, 'M5', 'U5 le signal porte son unité');
  eq(signal.conditionsOk, true, 'U6 cassure M5 en tendance : signal');
  eq(signal.plan.expireAt, FIN + 48 * 300, 'U7 expiration M5 : 48 bougies de 5 min');
  proche(signal.plan.risk, 2 * signal.plan.atr, 'U8 stop M5 à 2 ATR', 0.05);
  proche(signal.plan.tp - signal.plan.entry, 4 * signal.plan.atr, 'U9 objectif M5 à 4 ATR', 0.05);
  eq(signal.plan.tpR, 2, 'U10 rapport M5 : 2 pour 1');
  eq(orMomentumKey('M5', 'BUY', FIN), `OM|M5|BUY|${FIN}`, 'U11 clé M5 distincte de la clé M15');
}

{
  const m15 = serieCassure('BUY', 900, 100);
  const signal = evaluateOrMomentum({ unite: 'M15', bougies: m15, h1: h1Haussiere(), nowSec: FIN + 900 });
  eq(signal.plan.expireAt, FIN + 24 * 900, 'U12 expiration M15 : 24 bougies de 15 min');
  proche(signal.plan.risk, 1.5 * signal.plan.atr, 'U13 stop M15 à 1,5 ATR', 0.05);
  proche(signal.plan.tp - signal.plan.entry, 3 * signal.plan.atr, 'U14 objectif M15 à 3 ATR', 0.05);
  eq(orMomentumKey('M15', 'BUY', FIN) !== orMomentumKey('M5', 'BUY', FIN), true, 'U15 une même bougie ne mélange pas les deux unités');
}

{
  /* 03h45 UTC : en dehors de la séance 04h–17h. */
  const serie = serieCassure('BUY', 900, 100).map((c) => bougie(c.epochSeconds - 8 * 3600 - 900, c.open, c.high, c.low, c.close));
  const signal = evaluateOrMomentum({ unite: 'M15', bougies: serie, h1: h1Haussiere(), nowSec: FIN - 8 * 3600 });
  eq(signal.conditionsOk, false, 'U16 03h45 UTC : refusé');
  eq(signal.state, 'HORS SÉANCE', 'U17 03h45 UTC : hors séance');
}

/* ------------------------------------------------------------------ resultat */

console.log(`\n  ${pass} PASS / ${fail} FAIL`);
if (fail) {
  for (const echec of echecs) console.log(`   - ${echec}`);
  process.exit(1);
}
