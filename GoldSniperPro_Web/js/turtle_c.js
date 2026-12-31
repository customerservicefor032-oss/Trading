/**
 * MODULE C · TURTLE DONCHIAN H4 — moteur pur.
 *
 * Donchian 20 + sortie Donchian 10, stop à 2 fois la range moyenne 20,
 * aucun objectif. Les H4 sont reconstruites depuis les H1 déjà chargées,
 * en blocs UTC fixes : 00, 04, 08, 12, 16, 20.
 */
import { closedSeries } from './or_momentum.js';

export const TURTLE_C = {
  id: 'TURTLE_C',
  timeframe: 'H4',
  entryLookback: 20,
  exitLookback: 10,
  avgRangeLookback: 20,
  slAvgRangeMultiplier: 2,
  takeProfitR: null,
  maxOpenPositions: 1,
  pyramiding: false,
  skipAfterWinner: false,
  displayTimezone: 'Africa/Antananarivo',
};

/** Constantes d'audit historique, jamais recalculées depuis le journal. */
export const EFFICACITE_C = {
  ligne: 'Efficacité audit : 2023* +1 169,77 $ · 2024 +312,83 $ · 2025 +1 448,73 $ · 2026* +1 039,97 $',
  base: 'Base : backtest MT5 H4, risque 1% composé, *2023 dès avril, *2026 au 18 décembre. Montants non comparables au Module A.',
  aria: 'Module C turtle Donchian H4, efficacité audit 2023 partielle plus 1 169,77 dollars, 2024 plus 312,83 dollars, 2025 plus 1 448,73 dollars, 2026 partielle plus 1 039,97 dollars',
};

const PAS_H1 = 3600;
const PAS_H4 = 4 * 3600;
const H4_MIN = 21; // 20 bougies précédentes + la bougie actuelle clôturée
const DECALAGE_EAT = 3 * 3600;

const arrondi = (valeur, decimales = 2) => {
  const facteur = 10 ** decimales;
  return Math.round(Number(valeur) * facteur) / facteur;
};

const deuxChiffres = (valeur) => String(valeur).padStart(2, '0');

/** Heure EAT (UTC+3 fixe, Madagascar n'a pas d'heure d'été). */
export function heureEat(epochSeconds) {
  const d = new Date((Number(epochSeconds) + DECALAGE_EAT) * 1000);
  return `${deuxChiffres(d.getUTCHours())}:${deuxChiffres(d.getUTCMinutes())}`;
}

export function cleTurtle(epochH4, direction) {
  return `${TURTLE_C.id}|${Number(epochH4)}|${direction}`;
}

/**
 * Reconstruit les H4 valides depuis les H1 : 4 bougies consécutives, triées,
 * dédoublonnées, toutes clôturées. Toute H4 incomplète est ignorée.
 */
export function reconstruireH4(h1 = [], nowSec = 0) {
  const heures = closedSeries(h1, PAS_H1, nowSec);
  const blocs = new Map();
  for (const c of heures) {
    const bloc = Math.floor(c.epochSeconds / PAS_H4) * PAS_H4;
    if (!blocs.has(bloc)) blocs.set(bloc, new Map());
    blocs.get(bloc).set(c.epochSeconds, c);
  }
  const sortie = [];
  for (const [bloc, contenu] of [...blocs.entries()].sort((a, b) => a[0] - b[0])) {
    const tri = [...contenu.values()].sort((a, b) => a.epochSeconds - b.epochSeconds);
    if (tri.length !== 4) continue;
    let consecutives = true;
    for (let i = 1; i < 4; i += 1) {
      if (tri[i].epochSeconds - tri[i - 1].epochSeconds !== PAS_H1) consecutives = false;
    }
    if (!consecutives) continue;
    if (bloc + PAS_H4 > nowSec) continue;
    sortie.push({
      epochSeconds: bloc,
      open: tri[0].open,
      high: Math.max(...tri.map((c) => c.high)),
      low: Math.min(...tri.map((c) => c.low)),
      close: tri[3].close,
      heures: tri.map((c) => c),
    });
  }
  return sortie;
}

const extremes = (bougies) => ({
  haut: Math.max(...bougies.map((c) => c.high)),
  bas: Math.min(...bougies.map((c) => c.low)),
  moyenne: bougies.reduce((somme, c) => somme + (c.high - c.low), 0) / bougies.length,
});

/** Niveau de sortie Donchian 10 calculé sur les 10 H4 précédant `index`. */
export function niveauSortie(h4, index, direction) {
  if (index < TURTLE_C.exitLookback) return null;
  const precedent = h4.slice(index - TURTLE_C.exitLookback, index);
  return direction === 'BUY'
    ? Math.min(...precedent.map((c) => c.low))
    : Math.max(...precedent.map((c) => c.high));
}

/** Le SL a-t-il été touché par une H1 à l'intérieur de cette H4 ? */
function slToucheDans(h4Bougie, direction, sl) {
  return (h4Bougie.heures || []).some((c) => (direction === 'BUY' ? c.low <= sl : c.high >= sl));
}

/**
 * Rejoue les H4 disponibles pour retrouver la position éventuellement ouverte.
 * Le SL est vérifié sur les H1 internes avant toute sortie Donchian de clôture.
 */
export function rejouerTurtle(h4) {
  const trades = [];
  let ouverte = null;
  for (let i = TURTLE_C.entryLookback; i < h4.length; i += 1) {
    const bougie = h4[i];
    if (!ouverte) {
      const precedent = h4.slice(i - TURTLE_C.entryLookback, i);
      const { haut, bas, moyenne } = extremes(precedent);
      const riskDistance = TURTLE_C.slAvgRangeMultiplier * moyenne;
      if (!(moyenne > 0) || !(riskDistance > 0)) continue;
      let direction = null;
      if (bougie.close > haut) direction = 'BUY';
      else if (bougie.close < bas) direction = 'SELL';
      if (!direction) continue;
      ouverte = {
        direction,
        index: i,
        epochBougie: bougie.epochSeconds,
        entry: bougie.close,
        riskDistance,
        sl: direction === 'BUY' ? bougie.close - riskDistance : bougie.close + riskDistance,
        cles: cleTurtle(bougie.epochSeconds, direction),
      };
      continue;
    }
    if (slToucheDans(bougie, ouverte.direction, ouverte.sl)) {
      trades.push({ ...ouverte, sortie: 'SL', exitRef: ouverte.sl, resultatR: -1, epochSortie: bougie.epochSeconds });
      ouverte = null;
      continue;
    }
    const niveau = niveauSortie(h4, i, ouverte.direction);
    if (niveau === null) continue;
    const declenche = ouverte.direction === 'BUY' ? bougie.close < niveau : bougie.close > niveau;
    if (declenche) {
      const resultatR = ouverte.direction === 'BUY'
        ? (bougie.close - ouverte.entry) / ouverte.riskDistance
        : (ouverte.entry - bougie.close) / ouverte.riskDistance;
      trades.push({ ...ouverte, sortie: 'DONCHIAN', exitRef: bougie.close, resultatR, epochSortie: bougie.epochSeconds });
      ouverte = null;
    }
  }
  return { trades, ouverte };
}

const vide = () => ({
  module: TURTLE_C.id,
  etat: 'DONNEES_INSUFFISANTES',
  raison: 'Données insuffisantes',
  conditions: [
    { label: 'Historique H4 suffisant', ok: false },
    { label: 'Cassure Donchian 20', ok: false },
    { label: 'Aucune position C en cours', ok: false },
    { label: 'SL valide', ok: false },
  ],
  bougie: null,
  donchian: null,
  position: null,
  signal: null,
  sortie: null,
});

/**
 * @param {object} options
 * @param {Array} options.h1      bougies H1 du flux
 * @param {number} options.nowSec horloge de référence
 * @param {Array} options.journal entrées TURTLE_C déjà enregistrées
 */
export function evaluateTurtleC({ h1 = [], nowSec = 0, journal = [] } = {}) {
  const base = vide();
  const h4 = reconstruireH4(h1, nowSec);

  if (h4.length < H4_MIN) {
    return {
      ...base,
      raison: `Données insuffisantes · ${h4.length} H4 valides sur ${H4_MIN} nécessaires`,
      conditions: [
        { label: 'Historique H4 suffisant', ok: false },
        { label: 'Cassure Donchian 20', ok: false },
        { label: 'Aucune position C en cours', ok: true },
        { label: 'SL valide', ok: false },
      ],
    };
  }

  const indexCourant = h4.length - 1;
  const courante = h4[indexCourant];
  const precedentes = h4.slice(indexCourant - TURTLE_C.entryLookback, indexCourant);
  const { haut, bas, moyenne } = extremes(precedentes);
  const donchian = {
    high20: arrondi(haut),
    low20: arrondi(bas),
    avgRange20: arrondi(moyenne),
    riskDistance: arrondi(TURTLE_C.slAvgRangeMultiplier * moyenne),
  };
  const bougie = {
    epochSeconds: courante.epochSeconds,
    heureEat: heureEat(courante.epochSeconds),
    confirmationEat: heureEat(courante.epochSeconds + PAS_H4),
    open: arrondi(courante.open),
    high: arrondi(courante.high),
    low: arrondi(courante.low),
    close: arrondi(courante.close),
  };

  const operations = (journal || []).filter((e) => e && e.module === TURTLE_C.id);
  const ouverteJournal = operations.find((e) => e.statut === 'en cours');

  /* --- position en cours : sortie Donchian ou rien --------------------------- */
  if (ouverteJournal) {
    const niveau = niveauSortie(h4, indexCourant, ouverteJournal.direction);
    const declenche = niveau === null ? false : (ouverteJournal.direction === 'BUY'
      ? courante.close < niveau
      : courante.close > niveau);
    const position = {
      direction: ouverteJournal.direction,
      entry: arrondi(ouverteJournal.entry),
      sl: arrondi(ouverteJournal.sl),
      riskDistance: arrondi(ouverteJournal.riskDistance),
      epochBougie: ouverteJournal.epochBougie,
      heureEat: heureEat(ouverteJournal.epochBougie + PAS_H4),
      exitLevel: niveau === null ? null : arrondi(niveau),
      cle: ouverteJournal.cle,
    };
    if (declenche) {
      const resultatR = ouverteJournal.direction === 'BUY'
        ? (courante.close - ouverteJournal.entry) / ouverteJournal.riskDistance
        : (ouverteJournal.entry - courante.close) / ouverteJournal.riskDistance;
      return {
        ...base,
        etat: 'SORTIE_DONCHIAN',
        raison: 'Sortie Donchian 10 sur la H4 clôturée',
        conditions: [
          { label: 'Historique H4 suffisant', ok: true },
          { label: 'Cassure Donchian 20', ok: false },
          { label: 'Aucune position C en cours', ok: false },
          { label: 'SL valide', ok: true },
        ],
        bougie,
        donchian,
        position,
        sortie: { exitRef: arrondi(courante.close), exitLevel: arrondi(niveau), resultatR: arrondi(resultatR, 2) },
      };
    }
    return {
      ...base,
      etat: 'POSITION_EN_COURS',
      raison: 'Position Module C en cours',
      conditions: [
        { label: 'Historique H4 suffisant', ok: true },
        { label: 'Cassure Donchian 20', ok: false },
        { label: 'Aucune position C en cours', ok: false },
        { label: 'SL valide', ok: true },
      ],
      bougie,
      donchian,
      position,
      conditionsAuSignal: 4,
    };
  }

  /* --- reconstruction : une position peut être ouverte hors journal --------- */
  /* Le rejeu s'arrête avant la bougie courante : sa cassure est le signal, pas une position. */
  const rejeu = rejouerTurtle(h4.slice(0, -1));
  if (rejeu.ouverte) {
    const ouverte = rejeu.ouverte;
    const niveau = niveauSortie(h4, indexCourant, ouverte.direction);
    return {
      ...base,
      etat: 'POSITION_EN_COURS',
      raison: 'Position Module C reconstruite depuis les H4',
      conditions: [
        { label: 'Historique H4 suffisant', ok: true },
        { label: 'Cassure Donchian 20', ok: false },
        { label: 'Aucune position C en cours', ok: false },
        { label: 'SL valide', ok: true },
      ],
      bougie,
      donchian,
      position: {
        direction: ouverte.direction,
        entry: arrondi(ouverte.entry),
        sl: arrondi(ouverte.sl),
        riskDistance: arrondi(ouverte.riskDistance),
        entreeBrute: ouverte.entry,
        slBrut: ouverte.sl,
        riskBrut: ouverte.riskDistance,
        epochBougie: ouverte.epochBougie,
        heureEat: heureEat(ouverte.epochBougie + PAS_H4),
        exitLevel: niveau === null ? null : arrondi(niveau),
        cle: ouverte.cles,
        reconstruite: true,
      },
      conditionsAuSignal: 4,
    };
  }

  /* --- cassure sur la dernière H4 clôturée ---------------------------------- */
  const slValide = donchian.avgRange20 > 0 && donchian.riskDistance > 0;
  let direction = null;
  if (courante.close > haut) direction = 'BUY';
  else if (courante.close < bas) direction = 'SELL';

  if (direction && slValide) {
    const entree = courante.close;
    return {
      ...base,
      etat: 'SIGNAL',
      raison: direction === 'BUY' ? 'Cassure du Donchian 20 à la hausse' : 'Cassure du Donchian 20 à la baisse',
      conditions: [
        { label: 'Historique H4 suffisant', ok: true },
        { label: 'Cassure Donchian 20', ok: true },
        { label: 'Aucune position C en cours', ok: true },
        { label: 'SL valide', ok: true },
      ],
      bougie,
      donchian,
      conditionsAuSignal: 4,
      signal: {
        direction,
        epochBougie: courante.epochSeconds,
        heureEat: heureEat(courante.epochSeconds + PAS_H4),
        cle: cleTurtle(courante.epochSeconds, direction),
        entry: arrondi(entree),
        sl: arrondi(direction === 'BUY' ? entree - donchian.riskDistance : entree + donchian.riskDistance),
        riskDistance: donchian.riskDistance,
        donchianHigh20: donchian.high20,
        donchianLow20: donchian.low20,
        avgRange20: donchian.avgRange20,
        exitLevel: niveauSortie(h4, indexCourant, direction) === null ? null : arrondi(niveauSortie(h4, indexCourant, direction)),
      },
    };
  }

  return {
    ...base,
    etat: 'ATTENTE',
    raison: direction && !slValide ? 'Range moyenne invalide' : 'En attente de cassure H4',
    conditions: [
      { label: 'Historique H4 suffisant', ok: true },
      { label: 'Cassure Donchian 20', ok: false },
      { label: 'Aucune position C en cours', ok: true },
      { label: 'SL valide', ok: slValide },
    ],
    bougie,
    donchian,
  };
}
