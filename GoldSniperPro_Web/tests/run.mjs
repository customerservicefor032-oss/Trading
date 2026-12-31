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

/* ------------------------------------- MODULE A · ASIAN RANGE (19 verifs) */

{
  /* localStorage minimal : le journal du module n'existe pas dans Node. */
  if (!globalThis.localStorage) {
    const memoire = new Map();
    globalThis.localStorage = {
      getItem: (k) => (memoire.has(k) ? memoire.get(k) : null),
      setItem: (k, v) => memoire.set(k, String(v)),
      removeItem: (k) => memoire.delete(k),
      clear: () => memoire.clear(),
    };
  }
  const { evaluateAsianRange, heureEat, cleSignal } = await import('../js/asian_range_a.js');
  const journal = await import('../js/asan_journal.js');
  journal.oublierJournal();

  const JOUR = Date.UTC(2026, 11, 30, 0, 0, 0) / 1000;
  const T = (minutes) => JOUR + minutes * 60;
  const m15 = (minutes, open, high, low, close) => bougie(T(minutes), open, high, low, close);

  /* 24 bougies de range 00:00 -> 05:45, high 3900 quelque part, low 3847 ailleurs. */
  const plage = ({ haut = 3900, bas = 3847, clotureFin = 3872, nombre = 24, debutMin = 0 } = {}) => {
    const out = [];
    for (let i = 0; i < nombre; i += 1) {
      const m = debutMin + i * 15;
      const high = i === 3 ? haut : 3875;
      const low = i === 17 ? bas : 3855;
      const close = i === nombre - 1 ? clotureFin : 3872;
      out.push(m15(m, 3870, high, low, close));
    }
    return out;
  };

  const h1Serie = (sens, reference) => {
    const n = 120;
    const fin = reference - 2 * 3600;
    return Array.from({ length: n }, (_, i) => {
      const p = sens === 'BUY' ? 3700 + i * 1.5 : 4100 - i * 1.5;
      return bougie(fin - (n - i) * 3600, p - 0.5, p + 1, p - 1, p + (sens === 'BUY' ? 0.8 : -0.8));
    });
  };

  const evalAvec = (bougies, { sens = 'BUY', nowSec, journalModule = [] } = {}) => evaluateAsianRange({
    bougies,
    h1: h1Serie(sens, nowSec),
    nowSec,
    journal: journalModule,
  });

  /* 1. BUY valide */
  {
    const serie = [...plage({ clotureFin: 3898 }), m15(360, 3899, 3905, 3897, 3904)];
    const sig = evalAvec(serie, { sens: 'BUY', nowSec: T(375) });
    eq(sig.etat, 'SIGNAL', 'A1 BUY valide : état SIGNAL');
    eq(sig.signal.direction, 'BUY', 'A1b direction BUY');
    proche(sig.niveaux.entry, 3904, 'A1c entry 3904');
    proche(sig.niveaux.sl, 3846.99, 'A1d SL 3846.99');
    proche(sig.niveaux.riskDistance, 57, 'A1e riskDistance 57');
    proche(sig.niveaux.tp, 3989.5, 'A1f TP 3989.50');
  }

  /* 2. SELL valide */
  {
    const serie = [...plage({ clotureFin: 3849 }), m15(360, 3848, 3850, 3842, 3843)];
    const sig = evalAvec(serie, { sens: 'SELL', nowSec: T(375) });
    eq(sig.etat, 'SIGNAL', 'A2 SELL valide : état SIGNAL');
    eq(sig.signal.direction, 'SELL', 'A2b direction SELL');
    proche(sig.niveaux.entry, 3843, 'A2c entry 3843');
    proche(sig.niveaux.sl, 3900.01, 'A2d SL 3900.01');
    proche(sig.niveaux.riskDistance, 57, 'A2e riskDistance 57');
    proche(sig.niveaux.tp, 3757.5, 'A2f TP 3757.50');
  }

  /* 3. clôture exactement sur asianHigh */
  {
    const serie = [...plage({ clotureFin: 3898 }), m15(360, 3898, 3901, 3896, 3900)];
    const sig = evalAvec(serie, { sens: 'BUY', nowSec: T(375) });
    eq(sig.etat, 'ATTENTE_CASSURE', 'A3 clôture = asianHigh : aucun signal');
    eq(sig.signal, null, 'A3b aucun plan');
  }

  /* 4. cassure BUY contre un H1 baissier */
  {
    const serie = [...plage({ clotureFin: 3898 }), m15(360, 3899, 3905, 3897, 3904)];
    const sig = evalAvec(serie, { sens: 'SELL', nowSec: T(375) });
    eq(sig.etat, 'CASSURE_CONTRE_H1', 'A4 cassure contre H1 : état dédié');
    eq(sig.raison, 'Cassure contre filtre H1', 'A4b raison exacte');
    eq(sig.conditions[3].ok, true, 'A4c quota non consommé');
  }

  /* 5. même jour, retour dans le range puis cassure SELL alignée */
  {
    const serie = [
      ...plage({ clotureFin: 3898 }),
      m15(360, 3899, 3905, 3897, 3904),
      m15(375, 3904, 3904, 3893, 3895),
      m15(390, 3895, 3896, 3839, 3840),
    ];
    const sig = evalAvec(serie, { sens: 'SELL', nowSec: T(405) });
    eq(sig.etat, 'SIGNAL', 'A5 cassure SELL après retour dans le range');
    eq(sig.signal.direction, 'SELL', 'A5b direction SELL');
    proche(sig.niveaux.entry, 3840, 'A5c entry de la seconde cassure');
  }

  /* 6. avant 09:00 EAT, même avec sortie de range */
  {
    const serie = [...plage({ nombre: 20 }), m15(300, 3900, 3915, 3899, 3912)];
    const sig = evalAvec(serie, { sens: 'BUY', nowSec: T(320) });
    eq(sig.etat, 'RANGE_EN_FORMATION', 'A6 avant 06:00 UTC : range en formation');
    eq(sig.signal, null, 'A6b aucun signal provisoire');
    eq(sig.range.provisoire, true, 'A6c high/low étiquetés provisoires');
  }

  /* 7. moins de 12 bougies dans le range */
  {
    const serie = [...plage({ nombre: 10 }), m15(360, 3899, 3905, 3897, 3904)];
    const sig = evalAvec(serie, { sens: 'BUY', nowSec: T(375) });
    eq(sig.etat, 'DONNEES_INSUFFISANTES', 'A7 range trop court : données insuffisantes');
    ok(/insuffisantes/i.test(sig.raison), 'A7b raison explicite');
  }

  /* 8. prevClose déjà hors du range */
  {
    const serie = [...plage({ clotureFin: 3905 }), m15(360, 3906, 3912, 3904, 3910)];
    const sig = evalAvec(serie, { sens: 'BUY', nowSec: T(375) });
    eq(sig.etat, 'ATTENTE_CASSURE', 'A8 prevClose déjà au-dessus : pas une première cassure');
  }

  /* 9. deuxième cassure le même jour, signal déjà journalisé */
  {
    const serie = [
      ...plage({ clotureFin: 3898 }),
      m15(360, 3899, 3905, 3897, 3904),
      m15(375, 3904, 3904, 3893, 3895),
      m15(390, 3895, 3896, 3839, 3840),
    ];
    const entree = {
      module: 'ASIAN_RANGE_A',
      direction: 'BUY',
      entry: 3904,
      sl: 3846.99,
      tp: 3989.5,
      riskDistance: 57,
      asianHigh: 3900,
      asianLow: 3847,
      rangeWidth: 53,
      epochBougie: T(360),
      dateUtc: '2026-12-30',
      cle: cleSignal(T(360), 'BUY'),
      statut: 'en cours',
      resultatR: null,
    };
    const sig = evalAvec(serie, { sens: 'SELL', nowSec: T(405), journalModule: [entree] });
    eq(sig.etat, 'SIGNAL_DEJA_DONNE', 'A9 quota consommé : signal déjà donné');
    eq(sig.signal.direction, 'BUY', 'A9b on affiche le signal existant');
  }

  /* 10. même bougie rechargée trois fois : une seule entrée journal */
  {
    journal.oublierJournal();
    const signal = { direction: 'BUY', entry: 3904, sl: 3846.99, tp: 3989.5, riskDistance: 57, asianHigh: 3900, asianLow: 3847, rangeWidth: 53, epochBougie: T(360), cle: cleSignal(T(360), 'BUY') };
    journal.creerEntree(signal);
    journal.creerEntree(signal);
    journal.creerEntree(signal);
    eq(journal.lireJournal().length, 1, 'A10 trois rechargements : une seule entrée');
  }

  /* 11. app fermée pendant la cassure : reconstruction à la bonne heure */
  {
    journal.oublierJournal();
    const suite = [];
    for (let m = 375; m <= 825; m += 15) suite.push(m15(m, 3900, 3901, 3899, 3900));
    const serie = [...plage({ clotureFin: 3898 }), m15(360, 3899, 3905, 3897, 3904), ...suite];
    const sig = evalAvec(serie, { sens: 'BUY', nowSec: T(840) });
    eq(sig.etat, 'SIGNAL_DEJA_DONNE', 'A11 signal reconstruit : déjà donné');
    eq(sig.signal.heureEat, '09:15', 'A11b confirmation à 09:15 EAT, pas 09:00');
    eq(sig.signal.ouvertureUtc, '06:00', 'A11d bougie ouverte à 06:00 UTC');
    eq(sig.signal.clotureUtc, '06:15', 'A11e bougie close à 06:15 UTC');
    proche(sig.niveaux.entry, 3904, 'A11c entry reconstruite');
  }

  /* 12. jour UTC suivant : nouveau range, quota remis à zéro */
  {
    const veille = {
      module: 'ASIAN_RANGE_A', direction: 'BUY', entry: 3904, sl: 3846.99, tp: 3989.5, riskDistance: 57,
      asianHigh: 3900, asianLow: 3847, rangeWidth: 53, epochBougie: T(360), dateUtc: '2026-12-30',
      cle: cleSignal(T(360), 'BUY'), statut: 'TP', resultatR: 1.5,
    };
    const serie = [...plage({ clotureFin: 3898 }), m15(360, 3899, 3905, 3897, 3904)]
      .map((c) => ({ ...c, epochSeconds: c.epochSeconds + 86400 }));
    const sig = evalAvec(serie, { sens: 'BUY', nowSec: T(375) + 86400, journalModule: [veille] });
    eq(sig.etat, 'SIGNAL', 'A12 jour suivant : nouveau signal autorisé');
  }

  /* 13. position encore en cours : aucun nouveau signal */
  {
    const ouverte = {
      module: 'ASIAN_RANGE_A', direction: 'BUY', entry: 3904, sl: 3846.99, tp: 3989.5, riskDistance: 57,
      asianHigh: 3900, asianLow: 3847, rangeWidth: 53, epochBougie: T(360) - 86400, dateUtc: '2026-12-29',
      cle: cleSignal(T(360) - 86400, 'BUY'), statut: 'en cours', resultatR: null,
    };
    const serie = [...plage({ clotureFin: 3898 }), m15(360, 3899, 3905, 3897, 3904)];
    const sig = evalAvec(serie, { sens: 'BUY', nowSec: T(375), journalModule: [ouverte] });
    eq(sig.etat, 'POSITION_EN_COURS', 'A13 position ouverte : aucun signal');
    eq(sig.raison, 'Position Module A déjà en cours', 'A13b raison exacte');
  }

  /* 14. TP et SL, sans breakeven */
  {
    journal.oublierJournal();
    const signal = { direction: 'BUY', entry: 100, sl: 99, tp: 101.5, riskDistance: 1, asianHigh: 100, asianLow: 99, rangeWidth: 1, epochBougie: T(360), cle: 'ASIAN_RANGE_A|2026-12-30|BUY|' + T(360) };
    journal.creerEntree(signal);
    const closes = journal.suivrePrix(102);
    eq(closes.length, 1, 'A14 TP : une entrée clôturée');
    eq(closes[0].statut, 'TP', 'A14b statut TP');
    eq(closes[0].resultatR, 1.5, 'A14c résultat +1.5R');
    journal.oublierJournal();
    journal.creerEntree({ ...signal, cle: signal.cle + 'b' });
    const pertes = journal.suivrePrix(98.5);
    eq(pertes[0].statut, 'SL', 'A14d statut SL');
    eq(pertes[0].resultatR, -1, 'A14e résultat -1R');
    eq(journal.suivrePrix(100.2).length, 0, 'A14f aucune sortie à 0.2R : pas de breakeven');
    journal.oublierJournal();
  }

  /* 17. fuseau du téléphone sans effet : calcul UTC, affichage EAT */
  {
    eq(heureEat(JOUR + 6 * 3600), '09:00', 'A17 range figé à 09:00 EAT');
    const serie = [...plage({ clotureFin: 3898 }), m15(360, 3899, 3905, 3897, 3904)];
    const sig = evalAvec(serie, { sens: 'BUY', nowSec: T(375) });
    eq(sig.range.haut, 3900, 'A17b asianHigh indépendant du fuseau local');
    eq(heureEat(sig.signal.epochBougie), '09:00', 'A17c ouverture de la bougie en EAT');
    eq(sig.signal.heureEat, '09:15', 'A17d confirmation en EAT à la clôture');
    eq(sig.conditionsAuSignal, 4, 'A17e conditions au signal 4 sur 4');
  }
}

/* ------------------------- MODULE C · TURTLE DONCHIAN H4 (16 verifs) */

{
  const { evaluateTurtleC, reconstruireH4, cleTurtle, EFFICACITE_C } = await import('../js/turtle_c.js');
  const { EFFICACITE_A, formaterPrix, cleSignal } = await import('../js/asian_range_a.js');
  const journalC = await import('../js/turtle_journal.js');
  journalC.oublierJournal();

  const BASE = Date.UTC(2026, 11, 15, 0, 0, 0) / 1000;
  const B4 = 4 * 3600;

  const bloc = (index, { open = 3860, high = 3875, low = 3850, close = 3870, manquante = null } = {}) => {
    const ouverture = BASE + index * B4;
    const out = [];
    for (let i = 0; i < 4; i += 1) {
      if (manquante === i) continue;
      out.push(bougie(ouverture + i * 3600, open, high, low, close));
    }
    return out;
  };

  /* 20 H4 de réglage : high max 3900, low min 3800, range moyenne exactement 25. */
  const reglage = () => {
    const out = [];
    for (let i = 0; i < 20; i += 1) {
      if (i === 0) out.push(...bloc(i, { high: 3900, low: 3875 }));
      else if (i === 1) out.push(...bloc(i, { high: 3825, low: 3800 }));
      else out.push(...bloc(i));
    }
    return out;
  };
  const fin = (index) => BASE + index * B4 + B4;

  /* 1. BUY valide */
  {
    const h1 = [...reglage(), ...bloc(20, { open: 3900, high: 3908, low: 3900, close: 3905 })];
    const sig = evaluateTurtleC({ h1, nowSec: fin(20), journal: [] });
    eq(sig.etat, 'SIGNAL', 'C1 état SIGNAL');
    eq(sig.signal.direction, 'BUY', 'C1b direction BUY');
    proche(sig.signal.entry, 3905, 'C1c entryRef 3905');
    proche(sig.signal.riskDistance, 50, 'C1d riskDistance 50');
    proche(sig.signal.sl, 3855, 'C1e SL 3855');
    eq(sig.signal.tp, undefined, 'C1f aucun TP');
    proche(sig.donchian.high20, 3900, 'C1g Donchian High 20 = 3900');
    proche(sig.donchian.low20, 3800, 'C1h Donchian Low 20 = 3800');
    proche(sig.donchian.avgRange20, 25, 'C1i range moyenne 25');
  }

  /* 2. SELL valide */
  {
    const h1 = [...reglage(), ...bloc(20, { open: 3800, high: 3800, low: 3790, close: 3795 })];
    const sig = evaluateTurtleC({ h1, nowSec: fin(20), journal: [] });
    eq(sig.etat, 'SIGNAL', 'C2 état SIGNAL');
    eq(sig.signal.direction, 'SELL', 'C2b direction SELL');
    proche(sig.signal.entry, 3795, 'C2c entryRef 3795');
    proche(sig.signal.riskDistance, 50, 'C2d riskDistance 50');
    proche(sig.signal.sl, 3845, 'C2e SL 3845');
  }

  /* 3. clôture exactement au Donchian High 20 */
  {
    const h1 = [...reglage(), ...bloc(20, { open: 3898, high: 3900, low: 3895, close: 3900 })];
    const sig = evaluateTurtleC({ h1, nowSec: fin(20), journal: [] });
    eq(sig.etat, 'ATTENTE', 'C3 clôture = niveau : aucun signal');
    eq(sig.signal, null, 'C3b aucun plan');
  }

  /* 4. position C déjà en cours */
  {
    const ouverte = {
      module: 'TURTLE_C', direction: 'BUY', entry: 3890, sl: 3840, riskDistance: 50,
      epochBougie: BASE + 18 * B4, cle: cleTurtle(BASE + 18 * B4, 'BUY'), statut: 'en cours', resultatR: null,
    };
    const h1 = [...reglage(), ...bloc(20, { open: 3900, high: 3908, low: 3900, close: 3905 })];
    const sig = evaluateTurtleC({ h1, nowSec: fin(20), journal: [ouverte] });
    eq(sig.etat, 'POSITION_EN_COURS', 'C4 position ouverte : aucun nouveau signal');
    eq(sig.signal, null, 'C4b aucun signal supplémentaire');
  }

  /* 5. sortie Donchian BUY */
  {
    const h1 = [...reglage(), ...bloc(20, { open: 3900, high: 3908, low: 3870, close: 3905 })];
    for (let i = 21; i <= 29; i += 1) h1.push(...bloc(i, { open: 3890, high: 3900, low: 3880, close: 3890 }));
    h1.push(...bloc(30, { open: 3870, high: 3870, low: 3855, close: 3860 }));
    const entree = {
      module: 'TURTLE_C', direction: 'BUY', entry: 3905, sl: 3855, riskDistance: 50,
      epochBougie: BASE + 20 * B4, cle: cleTurtle(BASE + 20 * B4, 'BUY'), statut: 'en cours', resultatR: null,
    };
    const sig = evaluateTurtleC({ h1, nowSec: fin(30), journal: [entree] });
    eq(sig.etat, 'SORTIE_DONCHIAN', 'C5 état sortie Donchian');
    proche(sig.position.exitLevel, 3870, 'C5b niveau de sortie 3870');
    proche(sig.sortie.resultatR, -0.9, 'C5c résultat brut -0.9 R');
  }

  /* 6. sortie Donchian SELL, symétrique */
  {
    const h1 = [...reglage(), ...bloc(20, { open: 3800, high: 3830, low: 3790, close: 3795 })];
    for (let i = 21; i <= 29; i += 1) h1.push(...bloc(i, { open: 3810, high: 3830, low: 3800, close: 3810 }));
    h1.push(...bloc(30, { open: 3830, high: 3845, low: 3830, close: 3840 }));
    const entree = {
      module: 'TURTLE_C', direction: 'SELL', entry: 3795, sl: 3845, riskDistance: 50,
      epochBougie: BASE + 20 * B4, cle: cleTurtle(BASE + 20 * B4, 'SELL'), statut: 'en cours', resultatR: null,
    };
    const sig = evaluateTurtleC({ h1, nowSec: fin(30), journal: [entree] });
    eq(sig.etat, 'SORTIE_DONCHIAN', 'C6 état sortie Donchian');
    proche(sig.position.exitLevel, 3830, 'C6b niveau de sortie 3830');
    proche(sig.sortie.resultatR, -0.9, 'C6c résultat brut -0.9 R');
  }

  /* 7. +3R sans sortie ni SL : position toujours ouverte */
  {
    const h1 = [...reglage(), ...bloc(20, { open: 3900, high: 3908, low: 3870, close: 3905 })];
    for (let i = 21; i <= 29; i += 1) h1.push(...bloc(i, { open: 4000, high: 4060, low: 4000, close: 4055 }));
    const entree = {
      module: 'TURTLE_C', direction: 'BUY', entry: 3905, sl: 3855, riskDistance: 50,
      epochBougie: BASE + 20 * B4, cle: cleTurtle(BASE + 20 * B4, 'BUY'), statut: 'en cours', resultatR: null,
    };
    const sig = evaluateTurtleC({ h1, nowSec: fin(29), journal: [entree] });
    eq(sig.etat, 'POSITION_EN_COURS', 'C7 +3R : position toujours en cours');
    journalC.oublierJournal();
    journalC.creerEntree({ direction: 'BUY', entry: 3905, sl: 3855, riskDistance: 50, avgRange20: 25, donchianHigh20: 3900, donchianLow20: 3800, epochBougie: BASE + 20 * B4, heureEat: '01:00', cle: cleTurtle(BASE + 20 * B4, 'BUY') });
    eq(journalC.suivrePrix(4060).length, 0, 'C7b prix à +3R : aucun TP automatique');
    journalC.oublierJournal();
  }

  /* 8. SL sur prix live, BUY puis SELL */
  {
    journalC.oublierJournal();
    journalC.creerEntree({ direction: 'BUY', entry: 3905, sl: 3855, riskDistance: 50, avgRange20: 25, donchianHigh20: 3900, donchianLow20: 3800, epochBougie: BASE + 20 * B4, heureEat: '01:00', cle: cleTurtle(BASE + 20 * B4, 'BUY') });
    const a = journalC.suivrePrix(3850);
    eq(a.length, 1, 'C8 SL BUY : clôturé');
    eq(a[0].resultatR, -1, 'C8b résultat -1 R');
    journalC.oublierJournal();
    journalC.creerEntree({ direction: 'SELL', entry: 3795, sl: 3845, riskDistance: 50, avgRange20: 25, donchianHigh20: 3900, donchianLow20: 3800, epochBougie: BASE + 20 * B4, heureEat: '01:00', cle: cleTurtle(BASE + 20 * B4, 'SELL') });
    const b = journalC.suivrePrix(3850);
    eq(b.length, 1, 'C8c SL SELL : clôturé');
    eq(b[0].resultatR, -1, 'C8d résultat -1 R');
    journalC.oublierJournal();
  }

  /* 9. même H4 rechargée trois fois */
  {
    journalC.oublierJournal();
    const signal = { direction: 'BUY', entry: 3905, sl: 3855, riskDistance: 50, avgRange20: 25, donchianHigh20: 3900, donchianLow20: 3800, epochBougie: BASE + 20 * B4, heureEat: '01:00', cle: cleTurtle(BASE + 20 * B4, 'BUY') };
    journalC.creerEntree(signal);
    journalC.creerEntree(signal);
    journalC.creerEntree(signal);
    eq(journalC.lireJournal().length, 1, 'C9 trois rechargements : une seule entrée');
    journalC.oublierJournal();
  }

  /* 10. reconstruction d'une position ouverte */
  {
    const h1 = [...reglage(), ...bloc(20, { open: 3900, high: 3908, low: 3870, close: 3905 })];
    for (let i = 21; i <= 25; i += 1) h1.push(...bloc(i, { open: 3890, high: 3900, low: 3880, close: 3890 }));
    const sig = evaluateTurtleC({ h1, nowSec: fin(25), journal: [] });
    eq(sig.etat, 'POSITION_EN_COURS', 'C10 position retrouvée');
    eq(sig.position.reconstruite, true, 'C10b marquée reconstruite');
    proche(sig.position.entry, 3905, 'C10c entrée reconstruite');
    proche(sig.position.sl, 3855, 'C10d SL reconstruit');
    proche(sig.position.exitLevel, 3850, 'C10e niveau de sortie recalculé');
  }

  /* 11. H4 incomplète ignorée */
  {
    const h1 = [...reglage(), ...bloc(20, { open: 3900, high: 3908, low: 3900, close: 3905, manquante: 2 })];
    eq(reconstruireH4(h1, fin(20)).length, 20, 'C11 H4 incomplète exclue');
    const sig = evaluateTurtleC({ h1, nowSec: fin(20), journal: [] });
    eq(sig.etat, 'DONNEES_INSUFFISANTES', 'C11b aucun signal sur cette bougie');
  }

  /* 12. historique trop court */
  {
    const h1 = [];
    for (let i = 0; i < 15; i += 1) h1.push(...bloc(i));
    const sig = evaluateTurtleC({ h1, nowSec: fin(14), journal: [] });
    eq(sig.etat, 'DONNEES_INSUFFISANTES', 'C12 historique court : données insuffisantes');
    ok(/insuffisantes/i.test(sig.raison), 'C12b raison explicite');
  }

  /* 13. titres d'efficacité, constantes d'audit exactes */
  {
    eq(EFFICACITE_A.ligne, 'Efficacité audit : 2023-2024 +120,83 $ · 2025 +783,98 $ · 2026 exact non mesuré', 'C13 titre A exact');
    eq(EFFICACITE_A.base, 'Base : backtest ticks réels, 0,01 lot fixe, toutes heures, filtre H1. Pas un résultat de la PWA.', 'C13b base A exacte');
    eq(EFFICACITE_C.ligne, 'Efficacité audit : 2023* +1 169,77 $ · 2024 +312,83 $ · 2025 +1 448,73 $ · 2026* +1 039,97 $', 'C13c titre C exact');
    eq(EFFICACITE_C.base, 'Base : backtest MT5 H4, risque 1% composé, *2023 dès avril, *2026 au 18 décembre. Montants non comparables au Module A.', 'C13d base C exacte');
  }

  /* 14. corrections d'affichage du module A */
  {
    const JA = Date.UTC(2026, 11, 30, 0, 0, 0) / 1000;
    const barre = (min, o, h, l, c) => bougie(JA + min * 60, o, h, l, c);
    const plageA = [];
    for (let i = 0; i < 24; i += 1) {
      plageA.push(barre(i * 15, 3870, i === 3 ? 3900 : 3875, i === 17 ? 3847 : 3855, i === 23 ? 3898 : 3872));
    }
    const serie = [...plageA, barre(360, 3899, 3905, 3897, 3904)];
    const hausse = [];
    for (let i = 0; i < 120; i += 1) {
      const p = 3700 + i * 1.5;
      hausse.push(bougie(JA + 3000 - (120 - i) * 3600, p - 0.5, p + 1, p - 1, p + 0.8));
    }
    const { evaluateAsianRange } = await import('../js/asian_range_a.js');
    const entree = {
      module: 'ASIAN_RANGE_A', direction: 'BUY', entry: 3904, sl: 3846.99, tp: 3989.5, riskDistance: 57,
      asianHigh: 3900, asianLow: 3847, rangeWidth: 53, epochBougie: JA + 360 * 60,
      dateUtc: '2026-12-30', cle: cleSignal(JA + 360 * 60, 'BUY'), statut: 'en cours', resultatR: null,
    };
    const sig = evaluateAsianRange({ bougies: serie, h1: hausse, nowSec: JA + 375 * 60, journal: [entree] });
    eq(sig.conditionsAuSignal, 4, 'C14 conditions au signal 4/4');
    eq(sig.conditions.filter((c) => c.ok).length, 3, 'C14b état actuel 3/4, quota consommé');
    eq(sig.signal.ouvertureUtc, '06:00', 'C14c ouverture 06:00 UTC');
    eq(sig.signal.clotureUtc, '06:15', 'C14d clôture 06:15 UTC');
    eq(sig.signal.heureEat, '09:15', 'C14e confirmation 09:15 EAT');
    eq(formaterPrix(3572.77), '3\u00A0572,77 $', 'C14f 3572.77 affiché 3 572,77 $');
    eq(formaterPrix(3900), '3\u00A0900,00 $', 'C14g prix rond formaté');
  }
}

/* --------------------------------------- NOTIFICATIONS A ET C (groupe) */

{
  const { emaSeries } = await import('../js/or_momentum.js');
  const notif = await import('../js/notifications.js');
  notif.oublierNotifications();

  globalThis.__notifs = [];
  globalThis.Notification = class {
    constructor(titre, options) { globalThis.__notifs.push({ titre, options }); }
    static permission = 'granted';
    static requestPermission = async () => 'granted';
  };

  /* fraîcheur : quinze minutes après la confirmation, pas une de plus */
  const T0 = 1_800_000_000;
  eq(notif.estFrais(T0, T0), true, 'N1 à l\'instant de la confirmation : frais');
  eq(notif.estFrais(T0, T0 + 900), true, 'N2 quinze minutes pile : encore frais');
  eq(notif.estFrais(T0, T0 + 901), false, 'N3 quinze minutes et une seconde : trop tard');
  eq(notif.estFrais(T0, T0 + 10_800), false, 'N4 trois heures plus tard : aucune notification rétroactive');
  eq(notif.estFrais(T0, T0 - 30), true, 'N5 petite avance d\'horloge tolérée');
  eq(notif.estFrais(T0, T0 - 600), false, 'N6 avance trop grande : refusée');

  /* clés et doublons */
  eq(notif.cleNotif('ASIAN_RANGE_A', 'SIGNAL', 123), 'ASIAN_RANGE_A|SIGNAL|123', 'N7 clé de notification');
  eq(notif.envoyer('T', 'C', 'k1'), true, 'N8 premier envoi accepté');
  eq(notif.envoyer('T', 'C', 'k1'), false, 'N9 deuxième envoi refusé : une seule par signal');
  eq(notif.notifDejaEnvoyee('k1'), true, 'N10 clé mémorisée');
  eq(notif.envoyer('T', 'C', 'k2'), true, 'N11 autre signal : envoi accepté');
  globalThis.Notification.permission = 'denied';
  eq(notif.envoyer('T', 'C', 'k3'), false, 'N12 permission refusée : aucun envoi');
  eq(notif.notifDejaEnvoyee('k3'), false, 'N13 permission refusée : rien n\'est marqué');
  globalThis.Notification.permission = 'granted';

  /* textes */
  const texteA = notif.construireTexte({ module: 'ASIAN_RANGE_A', type: 'SIGNAL', direction: 'BUY', entry: 3582.9, sl: 3509.39, tp: 3693.15 });
  eq(texteA.titre, 'Module A · ASIAN RANGE', 'N14 titre de la notification A');
  ok(/BUY · entrée 3582.90 · SL 3509.39 · TP 3693.15/.test(texteA.corps), 'N15 corps de la notification A');
  const texteC = notif.construireTexte({ module: 'TURTLE_C', type: 'SIGNAL', direction: 'SELL', entry: 3563.24, sl: 3617.29 });
  ok(/SELL · entrée 3563.24 · SL 3617.29/.test(texteC.corps), 'N16 corps du signal C');
  const texteS = notif.construireTexte({ module: 'TURTLE_C', type: 'SORTIE', direction: 'BUY', exitRef: 3860, resultatR: -0.9 });
  eq(texteS.titre, 'Module C · sortie Donchian 10', 'N17 titre de la sortie C');
  ok(/-0\.90 R brut/.test(texteS.corps), 'N18 corps de la sortie C');

  /* la formule EMA utilisée par le module A */
  const closes = Array.from({ length: 60 }, (_, i) => 100 + i);
  const ema = emaSeries(closes, 50);
  eq(ema[48], null, 'N19 EMA50 : nulle avant la 50e clôture');
  proche(ema[49], closes.slice(0, 50).reduce((a, b) => a + b, 0) / 50, 'N20 EMA50 : première valeur = moyenne simple des 50 premières');
  proche(ema[50], closes[50] * (2 / 51) + ema[49] * (1 - 2 / 51), 'N21 EMA50 : k = 2 / 51 ensuite');

  /* une position C garde le score de son signal */
  const { evaluateTurtleC, cleTurtle } = await import('../js/turtle_c.js');
  const BASE = Date.UTC(2026, 11, 15, 0, 0, 0) / 1000;
  const B4 = 4 * 3600;
  const bloc = (index, o = {}) => {
    const { open = 3860, high = 3875, low = 3850, close = 3870 } = o;
    const t = BASE + index * B4;
    return [0, 1, 2, 3].map((i) => bougie(t + i * 3600, open, high, low, close));
  };
  const h1 = [];
  for (let i = 0; i < 20; i += 1) {
    if (i === 0) h1.push(...bloc(i, { high: 3900, low: 3875 }));
    else if (i === 1) h1.push(...bloc(i, { high: 3825, low: 3800 }));
    else h1.push(...bloc(i));
  }
  h1.push(...bloc(20, { open: 3900, high: 3908, low: 3870, close: 3905 }));
  const ouverte = {
    module: 'TURTLE_C', direction: 'BUY', entry: 3905, sl: 3855, riskDistance: 50,
    epochBougie: BASE + 20 * B4, cle: cleTurtle(BASE + 20 * B4, 'BUY'), statut: 'en cours', resultatR: null,
  };
  const ev = evaluateTurtleC({ h1, nowSec: BASE + 20 * B4 + B4, journal: [ouverte] });
  eq(ev.etat, 'POSITION_EN_COURS', 'N22 position C en cours');
  eq(ev.conditionsAuSignal, 4, 'N23 conditions au signal 4/4 pendant la position');
  eq(ev.conditions.filter((c) => c.ok).length, 2, 'N24 état actuel 2/4 pendant la position');

  notif.oublierNotifications();
}

/* ------------------- PREUVES CIBLÉES : fenêtre A, H4 UTC, moyenne, priorité */

{
  const { evaluateAsianRange, cleSignal } = await import('../js/asian_range_a.js');
  const { evaluateTurtleC, reconstruireH4, cleTurtle } = await import('../js/turtle_c.js');

  const JA = Date.UTC(2026, 11, 30, 0, 0, 0) / 1000;
  const barre = (min, o, h, l, c) => bougie(JA + min * 60, o, h, l, c);
  const hausse = [];
  for (let i = 0; i < 120; i += 1) {
    const p = 3700 + i * 1.5;
    hausse.push(bougie(JA + 3000 - (120 - i) * 3600, p - 0.5, p + 1, p - 1, p + 0.8));
  }

  /* fenêtre A : une bougie de la veille à 5 000 $ ne doit pas entrer dans le range */
  const serie = [barre(-30, 4000, 5000, 4000, 4500)];
  for (let i = 0; i < 24; i += 1) {
    serie.push(barre(i * 15, 3870, i === 3 ? 3900 : 3875, i === 17 ? 3847 : 3855, i === 23 ? 3898 : 3872));
  }
  serie.push(barre(360, 3899, 3905, 3897, 3904));
  const ev = evaluateAsianRange({ bougies: serie, h1: hausse, nowSec: JA + 375 * 60, journal: [] });
  eq(ev.range.bougies, 24, 'P1 fenêtre 00:00-06:00 : exactement 24 bougies retenues');
  proche(ev.range.haut, 3900, 'P2 bougie de la veille exclue : Asian High reste 3900');
  proche(ev.range.bas, 3847, 'P3 Asian Low sur la fenêtre seule');
  eq(ev.etat, 'SIGNAL', 'P4 fenêtre respectée : signal calculé normalement');

  /* C : blocs strictement alignés sur 00, 04, 08, 12, 16, 20 UTC */
  const BASE = Date.UTC(2026, 11, 15, 1, 0, 0) / 1000 - 3600; // 00:00 UTC
  const B4 = 4 * 3600;
  const bloc = (index, o = {}) => {
    const { open = 3860, high = 3875, low = 3850, close = 3870 } = o;
    const t = BASE + index * B4;
    return [0, 1, 2, 3].map((i) => bougie(t + i * 3600, open, high, low, close));
  };
  const h1 = [];
  for (let i = 0; i < 21; i += 1) h1.push(...bloc(i));
  const h4 = reconstruireH4(h1, BASE + 21 * B4);
  eq(h4.length, 21, 'P5 21 blocs H4 reconstruits');
  eq(h4.every((b) => b.epochSeconds % 14400 === 0), true, 'P6 toutes les H4 ouvertes à 00, 04, 08, 12, 16 ou 20 UTC');
  eq(h4.every((b) => b.heures.length === 4), true, 'P7 chaque H4 contient 4 H1');

  /* C : la range moyenne ignore les gaps, ce n\'est pas un ATR */
  const avecGap = [...bloc(0, { high: 3900, low: 3875 }), ...bloc(1, { high: 3825, low: 3800 })];
  for (let i = 2; i < 20; i += 1) avecGap.push(...bloc(i, { open: 3960, high: 3975, low: 3950, close: 3970 }));
  avecGap.push(...bloc(20, { open: 3980, high: 3990, low: 3970, close: 3985 }));
  const evC = evaluateTurtleC({ h1: avecGap, nowSec: BASE + 21 * B4, journal: [] });
  proche(evC.donchian.avgRange20, 25, 'P8 range moyenne 20 = moyenne des high-low, aucun true range');
  eq(evC.etat, 'SIGNAL', 'P9 cassure détectée malgré le gap');

  /* C : SL touché à l\'intérieur de la H4 prioritaire sur la sortie Donchian */
  const h1Priorite = [];
  h1Priorite.push(...bloc(0, { high: 3900, low: 3875 }), ...bloc(1, { high: 3825, low: 3800 }));
  for (let i = 2; i < 20; i += 1) h1Priorite.push(...bloc(i));
  h1Priorite.push(...bloc(20, { open: 3900, high: 3908, low: 3870, close: 3905 }));
  for (let i = 21; i <= 29; i += 1) h1Priorite.push(...bloc(i, { open: 3890, high: 3900, low: 3880, close: 3890 }));
  h1Priorite.push(...bloc(30, { open: 3870, high: 3886, low: 3840, close: 3860 }));
  const entree = {
    module: 'TURTLE_C', direction: 'BUY', entry: 3905, sl: 3855, riskDistance: 50,
    epochBougie: BASE + 20 * B4, cle: cleTurtle(BASE + 20 * B4, 'BUY'), statut: 'en cours', resultatR: null,
  };
  const rejeu = evaluateTurtleC({ h1: h1Priorite, nowSec: BASE + 31 * B4, journal: [entree] });
  eq(rejeu.etat, 'SORTIE_DONCHIAN', 'P10 sortie Donchian détectée à la clôture');
  const { rejouerTurtle } = await import('../js/turtle_c.js');
  const historique = rejouerTurtle(reconstruireH4(h1Priorite, BASE + 31 * B4));
  eq(historique.trades.length, 1, 'P11 un seul trade rejoué');
  eq(historique.trades[0].sortie, 'SL', 'P12 stop prioritaire quand il tombe dans la même H4');
  eq(historique.ouverte, null, 'P13 position refermée par le stop');

  /* A : un risque inférieur à 0,05 $ ne produit aucun signal */
  const serre = [];
  for (let i = 0; i < 24; i += 1) {
    serre.push(barre(i * 15, 10.01, i === 3 ? 10.02 : 10.015, i === 17 ? 10.00 : 10.005, 10.01));
  }
  serre.push(barre(360, 10.02, 10.04, 10.02, 10.03));
  const evPetit = evaluateAsianRange({ bougies: serre, h1: hausse, nowSec: JA + 375 * 60, journal: [] });
  eq(evPetit.etat, 'ATTENTE_CASSURE', 'P14 risque sous 0,05 $ : aucun signal');
  eq(evPetit.raison, 'Range invalide, risque trop petit', 'P15 raison exacte affichée');
}

/* ------------------------- AUDIT JOUR / MOIS A ET C (groupe statistiques) */

{
  const { rapportAudit, plusLongueSerieDePertes, drawdownMaxR, enrichir } = await import('../js/audit_stats.js');

  const epoques = {
    j5: Date.UTC(2026, 0, 5, 10, 0) / 1000,
    j10: Date.UTC(2026, 1, 10, 9, 0) / 1000,
    j11: Date.UTC(2026, 1, 11, 9, 0) / 1000,
    bascule: Date.UTC(2026, 0, 5, 21, 0) / 1000,
  };
  const entree = (direction, resultatR, riskDistance, closLe, statut = 'TP') => ({
    module: 'X', direction, resultatR, riskDistance, statut, closLe, epochBougie: closLe - 3600,
  });

  const journal = [
    entree('BUY', 1.5, 50, epoques.j5),
    entree('SELL', -1, 50, epoques.j5),
    entree('BUY', -0.9, 50, epoques.j10, 'DONCHIAN'),
    entree('SELL', 0.5, 20, epoques.j10),
    entree('BUY', 0, 50, epoques.j11),
    entree('BUY', 1.5, 50, epoques.j11, 'en cours'),
  ];

  const rapport = rapportAudit(journal);

  eq(rapport.trades.length, 5, 'S1 les positions en cours sont exclues');
  eq(rapport.total.n, 5, 'S2 cinq trades clôturés');
  eq(rapport.total.gagnants, 2, 'S3 deux gagnants');
  eq(rapport.total.perdants, 2, 'S4 deux perdants');
  eq(rapport.total.breakeven, 1, 'S5 breakeven compté séparément');
  proche(rapport.total.netR, 0.1, 'S6 net R total 0.1');
  proche(rapport.total.netDollar, -10, 'S7 net $ par once -10');
  proche(rapport.total.profitFactor, 85 / 95, 'S8 profit factor 85 / 95');
  proche(rapport.total.drawdownMaxR, 1.9, 'S9 drawdown max 1.9 R');
  eq(rapport.total.plusLongueSerieDePertes, 2, 'S10 plus longue série de pertes 2');
  eq(rapport.total.moisPositifs, 1, 'S11 un mois positif');
  eq(rapport.total.moisNegatifs, 1, 'S12 un mois négatif');
  eq(rapport.total.meilleurMois, '2026-01', 'S13 meilleur mois 2026-01');
  eq(rapport.total.pireMois, '2026-02', 'S14 pire mois 2026-02');

  eq(rapport.parJour.length, 3, 'S15 trois jours de clôture');
  const jour5 = rapport.parJour.find((j) => j.jour === '2026-01-05');
  eq(jour5.n, 2, 'S16 jour du 5 janvier : deux trades');
  eq(jour5.gagnants, 1, 'S17 jour du 5 janvier : un gagnant');
  proche(jour5.netDollar, 25, 'S18 jour du 5 janvier : net 25 $ par once');
  proche(jour5.netR, 0.5, 'S19 jour du 5 janvier : net 0.5 R');

  const fev = rapport.parMois.find((m) => m.mois === '2026-02');
  eq(fev.n, 3, 'S20 février : trois trades');
  eq(fev.gagnants, 1, 'S21 février : un gagnant');
  eq(fev.breakeven, 1, 'S22 février : un breakeven');
  proche(fev.netR, -0.4, 'S23 février : net -0.4 R');
  eq(fev.pireJour, '2026-02-10', 'S24 février : pire jour le 10');
  eq(fev.plusLongueSerie, 1, 'S25 février : série de pertes 1');

  eq(rapport.buy.n, 3, 'S26 BUY : trois trades');
  eq(rapport.buy.gagnants, 1, 'S27 BUY : un gagnant');
  proche(rapport.buy.netR, 0.6, 'S28 BUY : net 0.6 R');
  eq(rapport.sell.n, 2, 'S29 SELL : deux trades');
  proche(rapport.sell.netDollar, -40, 'S30 SELL : net -40 $ par once');

  /* frontière EAT : 21:00 UTC le 5 janvier = 00:00 EAT le 6 janvier */
  const bascule = enrichir([entree('BUY', 1, 10, epoques.bascule)])[0];
  eq(bascule.jourEat, '2026-01-06', 'S31 clôture au-delà de 21:00 UTC comptée le lendemain EAT');

  /* aucun mois inventé */
  eq(rapport.parMois.every((m) => /^\d{4}-\d{2}$/.test(m.mois)), true, 'S32 mois issus du journal uniquement');

  /* séries et drawdown sur une liste brute */
  eq(plusLongueSerieDePertes([{ resultatR: -1 }, { resultatR: -1 }, { resultatR: 1 }, { resultatR: -1 }]), 2, 'S33 série de pertes max 2');
  proche(drawdownMaxR([{ resultatR: 2 }, { resultatR: -1 }, { resultatR: -1 }, { resultatR: 3 }]), 2, 'S34 drawdown 2 R');
}

/* ---------------------- MODULE A : range complet et close précédent */

{
  const { evaluateAsianRange } = await import('../js/asian_range_a.js');
  const JA = Date.UTC(2026, 11, 30, 0, 0, 0) / 1000;
  const barre = (min, o, h, l, c) => bougie(JA + min * 60, o, h, l, c);
  const hausse = [];
  for (let i = 0; i < 120; i += 1) {
    const p = 3700 + i * 1.5;
    hausse.push(bougie(JA + 3000 - (120 - i) * 3600, p - 0.5, p + 1, p - 1, p + 0.8));
  }
  const plage = (nombre, clotureFin = 3872) => {
    const out = [];
    for (let i = 0; i < nombre; i += 1) {
      out.push(barre(i * 15, 3870, i === 3 ? 3900 : 3875, i === 17 ? 3847 : 3855, i === nombre - 1 ? clotureFin : 3872));
    }
    return out;
  };
  const baisse = [];
  for (let i = 0; i < 120; i += 1) {
    const p = 4100 - i * 1.5;
    baisse.push(bougie(JA + 3000 - (120 - i) * 3600, p + 0.5, p + 1, p - 1, p - 0.8));
  }
  const evalA = (bougies) => evaluateAsianRange({ bougies, h1: hausse, nowSec: JA + 375 * 60, journal: [] });
  const evalBaisse = (bougies) => evaluateAsianRange({ bougies, h1: baisse, nowSec: JA + 375 * 60, journal: [] });

  /* 23 bougies sur 24 : journée refusée */
  const vingtTrois = [...plage(23, 3898), barre(360, 3899, 3905, 3897, 3904)];
  const refus = evalA(vingtTrois);
  eq(refus.etat, 'DONNEES_INSUFFISANTES', 'R1 23 bougies sur 24 : journée refusée');
  eq(refus.signal, null, 'R2 aucune notification possible sans signal');
  eq(refus.conditions[0].ok, false, 'R3 condition range marquée NON');

  /* close précédent sous le Low, clôture au-dessus du High : pas une première cassure */
  const sortieParLeBas = [...plage(24, 3800), barre(360, 3800, 3905, 3799, 3904)];
  const refusBuy = evalA(sortieParLeBas);
  eq(refusBuy.signal, null, 'R4 BUY refusé : close précédent sous le Low');
  eq(refusBuy.etat, 'ATTENTE_CASSURE', 'R5 état ATTENTE, aucun signal');

  /* close précédent au-dessus du High, clôture sous le Low */
  const sortieParLeHaut = [...plage(24, 3950), barre(360, 3950, 3951, 3840, 3843)];
  const refusSell = evalBaisse(sortieParLeHaut);
  eq(refusSell.signal, null, 'R6 SELL refusé : close précédent au-dessus du High');

  /* bornes incluses : close précédent exactement sur le Low puis cassure haute */
  const surLeBas = [...plage(24, 3847), barre(360, 3847, 3905, 3846, 3904)];
  const okBuy = evalA(surLeBas);
  eq(okBuy.etat, 'SIGNAL', 'R7 BUY accepté quand le close précédent touche le Low');
  eq(okBuy.signal.direction, 'BUY', 'R8 direction BUY');

  /* bornes incluses : close précédent exactement sur le High puis cassure basse */
  const surLeHaut = [...plage(24, 3900), barre(360, 3900, 3901, 3840, 3843)];
  const okSell = evalBaisse(surLeHaut);
  eq(okSell.etat, 'SIGNAL', 'R9 SELL accepté quand le close précédent touche le High');
  eq(okSell.signal.direction, 'SELL', 'R10 direction SELL');
}

/* ---------------------- ALERTES SERVEUR APP FERMÉE (groupe push) */

{
  const alertes = await import('../../push/alertes.mjs');
  const notif = await import('../js/notifications.js');

  const T0 = 1_800_000_000;
  const bougie = (epochSeconds = T0 - 900) => ({ epochSeconds });

  const asanFrais = {
    etat: 'SIGNAL',
    signal: { direction: 'BUY', entry: 3582.9, sl: 3509.39, tp: 3693.15, epochBougie: T0 - 900 },
    bougie: bougie(),
  };
  const asanVieux = { ...asanFrais, signal: { ...asanFrais.signal, epochBougie: T0 - 900 - 1000 } };
  const turtleSignal = {
    etat: 'SIGNAL',
    signal: { direction: 'SELL', entry: 3563.24, sl: 3617.29, epochBougie: T0 - 4 * 3600 },
    bougie: bougie(T0 - 4 * 3600),
  };
  const turtlePosition = {
    etat: 'POSITION_EN_COURS',
    position: { direction: 'SELL', entry: 3563.24, sl: 3617.29 },
    signal: null,
    bougie: bougie(),
  };
  const turtleSortie = {
    etat: 'SORTIE_DONCHIAN',
    position: { direction: 'BUY', entry: 3905, sl: 3855 },
    sortie: { exitRef: 3860, resultatR: -0.9 },
    bougie: bougie(T0 - 4 * 3600),
  };

  const choisir = (charge) => alertes.choisirAlertes({ maintenant: T0, envoyees: [], ...charge });

  /* fraîcheur, identique à la page */
  eq(alertes.FRAICHEUR_SECONDES, notif.FRAICHEUR_SECONDES, 'X1 même fenêtre de quinze minutes que la page');
  eq(alertes.estFrais(T0, T0 + 900), true, 'X2 quinze minutes pile : encore frais');
  eq(alertes.estFrais(T0, T0 + 901), false, 'X3 au-delà : plus de push');

  /* module A */
  const uneA = choisir({ asan: asanFrais });
  eq(uneA.length, 1, 'X4 signal A frais : une alerte');
  eq(uneA[0].cle, `ASIAN_RANGE_A|SIGNAL|${T0}`, 'X5 clé A horodatée à la confirmation');
  eq(uneA[0].module, 'ASIAN_RANGE_A', 'X6 module A');
  eq(uneA[0].titre, 'Achat or XAUUSD · range asiatique', 'X7 titre A');
  eq(uneA[0].corps, 'Entrée 3582,90 · Stop 3509,39 · Objectif 3693,15', 'X8 corps A, virgule décimale');
  eq(choisir({ asan: asanVieux }).length, 0, 'X9 signal A de plus de quinze minutes : aucun push rétroactif');
  eq(alertes.choisirAlertes({ maintenant: T0, envoyees: [uneA[0].cle], asan: asanFrais }).length, 0, 'X10 alerte A déjà servie : aucun doublon');

  /* module C */
  const uneC = choisir({ turtle: turtleSignal });
  eq(uneC.length, 1, 'X11 signal C frais : une alerte');
  eq(uneC[0].cle, `TURTLE_C|SIGNAL|${T0}`, 'X12 clé C horodatée à la confirmation H4');
  eq(uneC[0].titre, 'Vente or XAUUSD · H4 Donchian', 'X13 titre C');
  eq(choisir({ turtle: turtlePosition }).length, 0, 'X14 position C en cours : aucun nouveau signal');

  const sortie = choisir({ turtle: turtleSortie });
  eq(sortie.length, 1, 'X15 sortie Donchian fraîche : une alerte');
  eq(sortie[0].type, 'SORTIE', 'X16 type SORTIE');
  eq(sortie[0].cle, `TURTLE_C|SORTIE|${T0}`, 'X17 clé de sortie sur la clôture H4');
  eq(sortie[0].titre, 'Sortie Donchian · Achat -0,90 R', 'X18 titre de sortie avec le R brut');
  const sortieVieille = { ...turtleSortie, bougie: bougie(T0 - 4 * 3600 - 1200) };
  eq(choisir({ turtle: sortieVieille }).length, 0, 'X19 sortie de plus de quinze minutes : aucun push rétroactif');

  /* rien à signaler */
  eq(choisir({ asan: { etat: 'ATTENTE', signal: null }, turtle: { etat: 'ATTENTE', signal: null } }).length, 0, 'X20 aucune alerte quand tout est en attente');
  eq(choisir({}).length, 0, 'X21 aucune évaluation : aucune alerte');

  /* A et C le même passage */
  eq(choisir({ asan: asanFrais, turtle: turtleSignal }).length, 2, 'X22 A et C peuvent alerter dans la même exécution');
}

/* ------------------------- DISPONIBILITÉ D'UNE ENTRÉE (groupe dispo) */

{
  const dispo = await import('../js/disponibilite.js');

  const T0 = 1_800_000_000;                       // confirmation : 11:00 EAT
  const A = {
    module: 'ASIAN_RANGE_A',
    direction: 'BUY',
    entry: 3600,
    sl: 3550,
    tp: 3675,
    riskDistance: 50,
    asianHigh: 3595,
    asianLow: 3550,
  };
  const C = {
    module: 'TURTLE_C',
    direction: 'SELL',
    entry: 3563.24,
    sl: 3617.29,
    riskDistance: 54.05,
  };
  const etat = (charge, maintenant, prixLive, prixEpoch = maintenant) => dispo.evaluerDisponibilite({
    confirmation: T0, maintenant, prixLive, prixEpoch, ...charge,
  });

  /* fenêtre de quinze minutes */
  eq(etat(A, T0 + 899, 3600).etat, 'DISPONIBLE', 'D1 âge 14:59 : disponible');
  eq(etat(A, T0 + 900, 3600).etat, 'DISPONIBLE', 'D2 âge 15:00 pile : encore disponible');
  eq(etat(A, T0 + 901, 3600).etat, 'EXPIRE', 'D3 âge 15:01 : expiré');
  eq(etat(A, T0 + 901, 3600).badge, 'BUY EXPIRÉ', 'D4 badge expiré');
  eq(etat(A, T0 + 901, 3600).disponible, false, 'D5 expiré : plus disponible');

  /* prix revenu dans le range, module A */
  eq(etat(A, T0 + 60, 3595).etat, 'FERME_RANGE', 'D6 BUY prix égal Asian High : entrée fermée');
  eq(etat(A, T0 + 60, 3590).etat, 'FERME_RANGE', 'D7 BUY prix sous Asian High : entrée fermée');
  eq(etat({ ...A, direction: 'SELL', entry: 3550, tp: 3475 }, T0 + 60, 3550).etat, 'FERME_RANGE', 'D8 SELL prix égal Asian Low : entrée fermée');
  eq(etat({ ...A, direction: 'SELL', entry: 3550, tp: 3475 }, T0 + 60, 3555).etat, 'FERME_RANGE', 'D9 SELL prix au-dessus Asian Low : entrée fermée');
  eq(etat(A, T0 + 60, 3595).badge, 'ENTRÉE FERMÉE · prix revenu dans le range', 'D10 badge range');
  eq(etat(A, T0 + 60, 3595).compteARebours, '', 'D10b entrée fermée : aucun compte à rebours');
  eq(etat(A, T0 + 60, 3595).echeanceTexte, 'Entrée fermée · échéance 11:15 EAT', 'D10c entrée fermée : échéance annoncée sans invitation');

  /* écart prix live / entrée */
  eq(etat(A, T0 + 60, 3605).etat, 'DISPONIBLE', 'D11 écart exactement 0,10 R : disponible');
  eq(etat(A, T0 + 60, 3605).ecartR, 0.1, 'D12 écart lu en R');
  eq(etat(A, T0 + 60, 3605.01).etat, 'FERME_ELOIGNE', 'D13 écart au-delà de 0,10 R : entrée fermée');
  eq(etat(A, T0 + 60, 3605.01).badge, "ENTRÉE FERMÉE · prix trop éloigné de l'entrée", 'D14 badge éloigné');
  eq(etat(A, T0 + 60, 3605.01).compteARebours, '', 'D14b prix trop loin : aucun compte à rebours');

  /* position théorique du module A, une fois l'entrée fermée */
  const bougies = [
    { epochSeconds: T0 + 900, high: 3610, low: 3590 },
    { epochSeconds: T0 + 1800, high: 3620, low: 3595 },
  ];
  eq(etat(A, T0 + 7200, 3600).theoriqueTexte, 'Position théorique encore ouverte · TP/SL non touchés', 'D15 expiré, TP/SL non touchés');
  eq(etat({ ...A, bougies: [{ epochSeconds: T0 + 900, high: 3680, low: 3590 }] }, T0 + 7200, 3600).theoriqueTexte, 'Trade théorique terminé · TP touché', 'D16 expiré, TP touché');
  eq(etat({ ...A, bougies: [{ epochSeconds: T0 + 900, high: 3610, low: 3540 }] }, T0 + 7200, 3600).theoriqueTexte, 'Trade théorique terminé · SL touché', 'D17 expiré, SL touché');
  eq(etat({ ...A, bougies }, T0 + 7200, 3600).theoriqueTexte, 'Position théorique encore ouverte · TP/SL non touchés', 'D18 bougies postérieures sans touche');

  /* module C : âge seul, pas de range, pas de TP */
  eq(etat(C, T0 + 900, 3563.24).etat, 'DISPONIBLE', 'D19 C dans les quinze minutes : disponible');
  const cExpire = etat(C, T0 + 901, 3563.24);
  eq(cExpire.etat, 'EXPIRE', 'D20 C après quinze minutes : expiré');
  eq(cExpire.badge, 'SELL EXPIRÉ', 'D21 badge C expiré');
  eq(cExpire.theoriqueTexte, 'Position théorique en cours · sortie Donchian 10 · aucun TP', 'D22 position théorique C');
  eq(etat({ ...C, entry: 3563.24 }, T0 + 60, 3569.5).etat, 'FERME_ELOIGNE', 'D23 C prix trop loin de l entrée : fermée');

  /* textes affichés */
  const frais = etat(A, T0 + 60, 3600);
  eq(frais.echeanceTexte, 'Entrée jusqu\'à 11:15 EAT', 'D24 échéance en EAT');
  eq(frais.compteARebours, 'Expire dans 14:00', 'D25 compte à rebours');
  eq(frais.ageTexte, 'Confirmé à 11:00 EAT · il y a 1 min', 'D26 âge lisible');
  eq(frais.ecartTexte, 'Écart prix live / entrée : 0,00 $ (0,00 R)', 'D27 écart affiché en dollars et en R');
  const vieux = etat(A, T0 + 6 * 3600 + 540, 3600);
  eq(vieux.ageTexte, 'Confirmé à 11:00 EAT · il y a 6 h 09', 'D28 âge long formaté');
  eq(vieux.echeanceTexte, 'ENTRÉE FERMÉE À 11:15 EAT', 'D29 échéance passée annoncée');

  /* sans prix live : ni disponible ni fermé, on le dit */
  eq(etat(A, T0 + 60, null).etat, 'SANS_PRIX', 'D30 prix live absent : état explicite');
  eq(etat(A, T0 + 60, null).disponible, false, 'D31 prix live absent : jamais disponible');

  /* la stratégie n'est pas touchée : le module ne fait que lire */
  eq(typeof dispo.evaluerDisponibilite, 'function', 'D32 module pur exporté');
  eq(dispo.FENETRE_ENTREE_SECONDES, 15 * 60, 'D33 fenêtre de quinze minutes');
  eq(dispo.ECART_MAX_R, 0.1, 'D34 seuil d écart 0,10 R');
  /* prix live absent ou périmé : jamais disponible */
  const perime = etat(A, T0 + 300, 3600, T0 + 239);
  eq(perime.etat, 'SANS_PRIX', 'D35 prix vieux de 61 s : entrée non confirmée');
  eq(perime.badge, 'PRIX LIVE INDISPONIBLE · entrée non confirmée', 'D36 libellé prix indisponible');
  eq(perime.disponible, false, 'D37 jamais disponible sans prix frais');
  eq(perime.compteARebours, 'Expire dans 10:00', 'D37b la fenêtre reste annoncée');
  eq(etat(A, T0 + 300, 3600, T0 + 270).etat, 'DISPONIBLE', 'D38 prix vieux de 30 s : disponible');
  eq(etat(A, T0 + 300, 3600, T0 + 240).etat, 'DISPONIBLE', 'D39 prix vieux de 60 s pile : disponible');
  eq(etat(A, T0 + 300, 3600, null).etat, 'SANS_PRIX', 'D40 prix sans horodatage : non confirmé');
  eq(etat(A, T0 + 300, 3600, T0 + 420).etat, 'SANS_PRIX', 'D41 horodatage futur : non confirmé');
  eq(etat(A, T0 + 4000, 3600, T0 + 3000).etat, 'EXPIRE', 'D42 signal expiré : l âge prime sur le prix');
  eq(dispo.FRAICHEUR_PRIX_SECONDES, 60, 'D43 seuil de fraîcheur du prix live');

  /* au-delà de 24 h, la date complète remplace l heure seule */
  eq(etat(A, T0 + 52 * 3600 + 35 * 60, 3600).ageTexte, 'Confirmé le 15 janv. à 11:00 EAT · il y a 52 h 35', 'D44 au-delà de 24 h : date complète EAT');
  eq(etat(A, T0 + 23 * 3600 + 59 * 60, 3600).ageTexte, 'Confirmé à 11:00 EAT · il y a 23 h 59', 'D45 sous 24 h : format court conservé');
}
  /* ------------- anti-doublon entre deux exécutions (deux processus) */

  {
    const { mkdtempSync, writeFileSync, readFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { execFileSync } = await import('node:child_process');

    const moduleAlertes = new URL('../../push/alertes.mjs', import.meta.url).href;
    const dossier = mkdtempSync(join(tmpdir(), 'or-momentum-etat-'));
    const fichier = join(dossier, 'state.json');
    const instant = 1_800_000_000;
    writeFileSync(fichier, JSON.stringify({ dernier: null, envoyes: [], at: instant }));

    /* Même fichier, même forme que ecrireEtat() dans push/send.mjs, mais lu par
       un processus neuf : c'est ce que fait un runner GitHub au run suivant. */
    const enfant = [
      `import { choisirAlertes } from ${JSON.stringify(moduleAlertes)};`,
      "import { readFileSync, writeFileSync, existsSync } from 'node:fs';",
      'const [fichier, phase, maintenant] = process.argv.slice(1);',
      'const instant = Number(maintenant);',
      "const lu = existsSync(fichier) ? JSON.parse(readFileSync(fichier, 'utf8')) : { envoyes: [] };",
      "const asan = { etat: 'SIGNAL', signal: { direction: 'BUY', epochBougie: instant - 1200, entry: 3600, sl: 3550, tp: 3675 } };",
      "const turtle = { etat: 'SIGNAL', signal: { direction: 'SELL', epochBougie: instant - 4 * 3600 - 300, entry: 3563, sl: 3617 } };",
      'const alertes = choisirAlertes({ asan, turtle, maintenant: instant, envoyees: lu.envoyes || [] });',
      "if (phase === 'envoyer') {",
      '  const envoyes = [...(lu.envoyes || []), ...alertes.map((a) => a.cle)];',
      '  writeFileSync(fichier, JSON.stringify({ dernier: null, envoyes, at: instant }));',
      '}',
      'console.log(JSON.stringify({ n: alertes.length, cles: alertes.map((a) => a.cle) }));',
    ].join('\n');

    const lancer = (phase) => JSON.parse(execFileSync(
      process.execPath,
      ['--input-type=module', '-e', enfant, fichier, phase, String(instant)],
      { encoding: 'utf8' },
    ).trim());

    const premier = lancer('envoyer');
    eq(premier.n, 2, 'S1 premier run : deux alertes, A et C');
    eq(premier.cles.includes('ASIAN_RANGE_A|SIGNAL|1799999700'), true, 'S2 clé A : module|type|confirmation');
    eq(premier.cles.includes('TURTLE_C|SIGNAL|1799999700'), true, 'S3 clé C : module|type|confirmation');

    const deuxieme = lancer('verifier');
    eq(deuxieme.n, 0, 'S4 second run, même signal : zéro alerte');
    eq(JSON.parse(readFileSync(fichier, 'utf8')).envoyes.length, 2, 'S5 état relu depuis le disque par un nouveau processus');
  }


/* ------------------------------------------------------------------ resultat */

console.log(`\n  ${pass} PASS / ${fail} FAIL`);
if (fail) {
  for (const echec of echecs) console.log(`   - ${echec}`);
  process.exit(1);
}
