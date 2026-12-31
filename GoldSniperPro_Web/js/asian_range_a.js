/**
 * MODULE A · ASIAN RANGE — moteur pur, indépendant du M15 et du M5.
 *
 * Range 00:00–06:00 UTC (03:00–09:00 EAT), cassure M15 après 06:00 UTC,
 * filtre EMA50 H1, un seul signal par jour UTC. Aucun filtre supplémentaire.
 *
 * Le moteur ne lit ni n'écrit rien : il reçoit les bougies et le journal,
 * il rend un état. La persistance vit dans asan_journal.js.
 */
import { closedSeries, emaSeries } from './or_momentum.js';

export const ASIAN_RANGE_A = {
  id: 'ASIAN_RANGE_A',
  sessionMode: 'ALL_HOURS',
  rangeStartUtc: '00:00',
  rangeEndUtc: '06:00',
  signalBarOpenStartUtc: '06:00',
  signalBarOpenEndUtcExclusive: '00:00',
  expectedRangeBars: 24,
  emaH1Period: 50,
  tpR: 1.5,
  slTickUsd: 0.01,
  minRiskDistanceUsd: 0.05,
  maxRiskDistanceUsd: null,
  maxSignalsPerUtcDay: 1,
  maxOpenPositions: 1,
  breakevenR: null,
  trailingStop: false,
  partialTp: false,
  forceCloseEndOfDay: false,
  rangeWidthCap: null,
  displayTimezone: 'Africa/Antananarivo',
};

/** Constantes d'audit historique, indépendantes du journal de la PWA. */
export const EFFICACITE_A = {
  ligne: 'Efficacité audit : 2023-2024 +120,83 $ · 2025 +783,98 $ · 2026 exact non mesuré',
  base: 'Base : backtest ticks réels, 0,01 lot fixe, toutes heures, filtre H1. Pas un résultat de la PWA.',
  aria: 'Module A asian range, efficacité audit 2023-2024 plus 120,83 dollars, 2025 plus 783,98 dollars, 2026 exact non mesuré',
};

const PAS_M15 = 900;
const PAS_H1 = 3600;
const JOUR = 86400;

const jourUtc = (epochSeconds) => Math.floor(epochSeconds / JOUR) * JOUR;
const dateUtc = (epochSeconds) => new Date(epochSeconds * 1000).toISOString().slice(0, 10);
const arrondi = (valeur, decimales = 2) => {
  const facteur = 10 ** decimales;
  return Math.round(Number(valeur) * facteur) / facteur;
};

/* Madagascar vit à UTC+3 toute l'année, sans heure d'été : un décalage fixe
   donne le même résultat que le fuseau Africa/Antananarivo, sans dépendre de la
   base de fuseaux du moteur JS ni du réglage du téléphone. */
const DECALAGE_EAT = 3 * 3600;
const deuxChiffres = (valeur) => String(valeur).padStart(2, '0');

/** Heure d'affichage à Madagascar (EAT), indépendante du fuseau du téléphone. */
export function heureEat(epochSeconds) {
  const d = new Date((Number(epochSeconds) + DECALAGE_EAT) * 1000);
  return `${deuxChiffres(d.getUTCHours())}:${deuxChiffres(d.getUTCMinutes())}`;
}

export function dateEat(epochSeconds) {
  const d = new Date((Number(epochSeconds) + DECALAGE_EAT) * 1000);
  return `${deuxChiffres(d.getUTCDate())}/${deuxChiffres(d.getUTCMonth() + 1)}`;
}

/** Prix à la française : 3572.77 devient « 3 572,77 $ ». */
export function formaterPrix(valeur) {
  const nombre = Number(valeur);
  if (valeur === null || valeur === undefined || !Number.isFinite(nombre)) return '—';
  const negatif = nombre < 0;
  const [entier, decimales] = Math.abs(nombre).toFixed(2).split('.');
  const groupes = entier.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
  return `${negatif ? '-' : ''}${groupes},${decimales} $`;
}

/** Clé unique : module + date UTC du range + direction + ouverture de la bougie de cassure. */
const heureUtc = (epochSeconds) => {
  const d = new Date(Number(epochSeconds) * 1000);
  return `${deuxChiffres(d.getUTCHours())}:${deuxChiffres(d.getUTCMinutes())}`;
};

/** Libellé exact : ouverture et clôture de la bougie, confirmation en EAT. */
export function bornesBougie(epochBougie) {
  return {
    ouvertureUtc: heureUtc(epochBougie),
    clotureUtc: heureUtc(epochBougie + 900),
    confirmationEat: heureEat(epochBougie + 900),
  };
}

export function cleSignal(epochBougie, direction) {
  return `${ASIAN_RANGE_A.id}|${dateUtc(epochBougie)}|${direction}|${Number(epochBougie)}`;
}

const vide = () => ({
  module: ASIAN_RANGE_A.id,
  etat: 'DONNEES_INSUFFISANTES',
  raison: 'Données insuffisantes',
  conditions: [
    { label: 'Range asiatique formé', ok: false },
    { label: 'Cassure M15', ok: false },
    { label: 'Filtre H1 EMA50', ok: false },
    { label: 'Quota du jour et position libre', ok: false },
  ],
  biaisH1: 'AUCUN',
  range: null,
  niveaux: null,
  signal: null,
  direction: null,
  statutJournal: null,
});

/**
 * @param {object} options
 * @param {Array} options.bougies  bougies M15 (clôturées et en cours mélangées)
 * @param {Array} options.h1       bougies H1
 * @param {number} options.nowSec  horloge de référence
 * @param {Array} options.journal  entrées du module déjà enregistrées
 */
export function evaluateAsianRange({ bougies = [], h1 = [], nowSec = 0, journal = [] } = {}) {
  const base = vide();

  const parCle = new Map();
  for (const c of bougies || []) {
    if (!c || !Number.isFinite(Number(c.epochSeconds))) continue;
    parCle.set(Number(c.epochSeconds), c);
  }
  const m15 = [...parCle.values()].sort((a, b) => a.epochSeconds - b.epochSeconds);
  const serie = closedSeries(m15, PAS_M15, nowSec);
  const heures = closedSeries(h1, PAS_H1, nowSec);

  if (serie.length < 2) {
    return { ...base, raison: 'Données insuffisantes · aucune bougie M15 clôturée' };
  }
  if (heures.length < ASIAN_RANGE_A.emaH1Period) {
    return { ...base, raison: 'Données insuffisantes · EMA50 H1 incalculable' };
  }

  const jour = jourUtc(nowSec);
  const debutRange = jour;
  const finRange = jour + 6 * 3600;
  const debutSignaux = jour + 6 * 3600;
  const finSignaux = jour + JOUR;

  const dansRange = serie.filter((c) => c.epochSeconds >= debutRange && c.epochSeconds < finRange);
  const apresRange = serie.filter((c) => c.epochSeconds >= debutSignaux && c.epochSeconds < finSignaux);
  const enFormation = nowSec < finRange;

  const hautProv = dansRange.length ? Math.max(...dansRange.map((c) => c.high)) : null;
  const basProv = dansRange.length ? Math.min(...dansRange.map((c) => c.low)) : null;

  /* --- EMA50 H1 recalculée à l'heure de chaque bougie évaluée --------------- */
  const closesH1 = heures.map((c) => c.close);
  const emaH1 = emaSeries(closesH1, ASIAN_RANGE_A.emaH1Period);
  const biaisALinstant = (instantClotureM15) => {
    let index = -1;
    for (let i = 0; i < heures.length; i += 1) {
      if (heures[i].epochSeconds + PAS_H1 <= instantClotureM15) index = i;
    }
    if (index < 0 || emaH1[index] === null) return null;
    if (closesH1[index] > emaH1[index]) return 'BUY';
    if (closesH1[index] < emaH1[index]) return 'SELL';
    return null;
  };

  /* --- journal : quota du jour, position en cours ---------------------------- */
  const operations = (journal || []).filter((e) => e && e.module === ASIAN_RANGE_A.id);
  const entreeDuJour = operations.find((e) => e.dateUtc === dateUtc(jour));
  const positionOuverte = operations.find((e) => e.statut === 'en cours');
  const quotaDisponible = !entreeDuJour;
  const positionLibre = !positionOuverte;

  const conditions = (cassure, h1) => [
    { label: 'Range asiatique formé', ok: !enFormation && dansRange.length === ASIAN_RANGE_A.expectedRangeBars },
    { label: 'Cassure M15', ok: Boolean(cassure) },
    { label: 'Filtre H1 EMA50', ok: Boolean(h1) },
    { label: 'Quota du jour et position libre', ok: quotaDisponible && positionLibre },
  ];

  const range = {
    haut: enFormation ? hautProv : (dansRange.length ? hautProv : null),
    bas: enFormation ? basProv : (dansRange.length ? basProv : null),
    bougies: dansRange.length,
    provisoire: enFormation,
  };

  /* --- avant 06:00 UTC : rien ne peut être évalué --------------------------- */
  if (enFormation) {
    return {
      ...base,
      etat: 'RANGE_EN_FORMATION',
      raison: 'Range en formation jusqu\u2019à 09:00',
      conditions: conditions(false, false),
      range,
      biaisH1: biaisALinstant(nowSec) || 'AUCUN',
    };
  }

  /* --- range figé ----------------------------------------------------------- */
  /* Le range doit être complet : 23 bougies sur 24 suffisent à invalider la journée. */
  if (dansRange.length !== ASIAN_RANGE_A.expectedRangeBars) {
    return {
      ...base,
      etat: 'DONNEES_INSUFFISANTES',
      raison: `Données insuffisantes · ${dansRange.length} bougies sur ${ASIAN_RANGE_A.expectedRangeBars} dans le range`,
      range,
      conditions: conditions(false, false),
      biaisH1: biaisALinstant(nowSec) || 'AUCUN',
    };
  }

  const asianHigh = Math.max(...dansRange.map((c) => c.high));
  const asianLow = Math.min(...dansRange.map((c) => c.low));
  const rangeWidth = arrondi(asianHigh - asianLow);

  const biaisActuel = biaisALinstant(nowSec) || 'AUCUN';
  const rangeFige = { haut: asianHigh, bas: asianLow, bougies: dansRange.length, provisoire: false };

  /* --- reconstruction : premier signal valide du jour ----------------------- */
  let trouve = null;
  let contre = null;
  let risqueTropPetit = false;
  let discontinu = false;
  let conflit = false;

  const indexParEpoch = new Map(serie.map((c, i) => [c.epochSeconds, i]));
  if (quotaDisponible && positionLibre) {
    for (const bougie of apresRange) {
      const index = indexParEpoch.get(bougie.epochSeconds);
      const precedente = index > 0 ? serie[index - 1] : null;
      if (!precedente) continue;
      if (bougie.epochSeconds - precedente.epochSeconds !== PAS_M15) {
        discontinu = true;
        continue;
      }
      const biais = biaisALinstant(bougie.epochSeconds + PAS_M15);
      const dansLeRange = precedente.close >= asianLow && precedente.close <= asianHigh;
      const cassureHaut = dansLeRange && bougie.close > asianHigh;
      const cassureBas = dansLeRange && bougie.close < asianLow;
      if (cassureHaut && cassureBas) { conflit = true; break; }
      if (!cassureHaut && !cassureBas) continue;
      const direction = cassureHaut ? 'BUY' : 'SELL';
      if (biais !== direction) { contre = { direction, bougie }; continue; }
      const entry = bougie.close;
      const riskDistance = arrondi(direction === 'BUY' ? entry - asianLow : asianHigh - entry);
      if (riskDistance < ASIAN_RANGE_A.minRiskDistanceUsd) { risqueTropPetit = true; continue; }
      const sl = direction === 'BUY'
        ? arrondi(asianLow - ASIAN_RANGE_A.slTickUsd)
        : arrondi(asianHigh + ASIAN_RANGE_A.slTickUsd);
      const tp = direction === 'BUY'
        ? arrondi(entry + ASIAN_RANGE_A.tpR * riskDistance)
        : arrondi(entry - ASIAN_RANGE_A.tpR * riskDistance);
      trouve = {
        direction,
        epochBougie: bougie.epochSeconds,
        cle: cleSignal(bougie.epochSeconds, direction),
        entry: arrondi(entry),
        sl,
        tp,
        riskDistance,
        rangeWidth,
        asianHigh: arrondi(asianHigh),
        asianLow: arrondi(asianLow),
        biais,
      };
      break;
    }
  }

  /* --- état : le signal du jour existe déjà dans le journal ----------------- */
  if (entreeDuJour) {
    const dernier = serie[serie.length - 1];
    const frais = entreeDuJour.epochBougie === dernier.epochSeconds;
    return {
      ...base,
      etat: frais ? 'SIGNAL' : 'SIGNAL_DEJA_DONNE',
      raison: 'Signal du jour déjà donné',
      conditions: [
        { label: 'Range asiatique formé', ok: true },
        { label: 'Cassure M15', ok: true },
        { label: 'Filtre H1 EMA50', ok: true },
        { label: 'Quota du jour et position libre', ok: quotaDisponible && positionLibre },
      ],
      range: rangeFige,
      biaisH1: biaisActuel,
      direction: entreeDuJour.direction,
      statutJournal: entreeDuJour.statut,
      niveaux: {
        asianHigh: arrondi(entreeDuJour.asianHigh),
        asianLow: arrondi(entreeDuJour.asianLow),
        rangeWidth: arrondi(entreeDuJour.rangeWidth),
        entry: arrondi(entreeDuJour.entry),
        sl: arrondi(entreeDuJour.sl),
        tp: arrondi(entreeDuJour.tp),
        riskDistance: arrondi(entreeDuJour.riskDistance),
        rr: ASIAN_RANGE_A.tpR,
      },
      conditionsAuSignal: 4,
      signal: {
        direction: entreeDuJour.direction,
        epochBougie: entreeDuJour.epochBougie,
        heureEat: heureEat(entreeDuJour.epochBougie + 900),
        ...bornesBougie(entreeDuJour.epochBougie),
        cle: entreeDuJour.cle,
        entry: entreeDuJour.entry,
        sl: entreeDuJour.sl,
        tp: entreeDuJour.tp,
        riskDistance: entreeDuJour.riskDistance,
        rangeWidth: entreeDuJour.rangeWidth,
        asianHigh: entreeDuJour.asianHigh,
        asianLow: entreeDuJour.asianLow,
      },
    };
  }

  if (trouve) {
    const dernier = serie[serie.length - 1];
    const frais = trouve.epochBougie === dernier.epochSeconds;
    return {
      ...base,
      etat: frais ? 'SIGNAL' : 'SIGNAL_DEJA_DONNE',
      raison: frais ? 'Conditions réunies' : 'Signal du jour déjà donné',
      conditions: conditions(trouve, trouve.biais),
      range: rangeFige,
      biaisH1: biaisActuel,
      direction: trouve.direction,
      statutJournal: null,
      niveaux: {
        asianHigh: trouve.asianHigh,
        asianLow: trouve.asianLow,
        rangeWidth: trouve.rangeWidth,
        entry: trouve.entry,
        sl: trouve.sl,
        tp: trouve.tp,
        riskDistance: trouve.riskDistance,
        rr: ASIAN_RANGE_A.tpR,
      },
      conditionsAuSignal: 4,
      signal: {
        direction: trouve.direction,
        epochBougie: trouve.epochBougie,
        heureEat: heureEat(trouve.epochBougie + 900),
        ...bornesBougie(trouve.epochBougie),
        cle: trouve.cle,
        entry: trouve.entry,
        sl: trouve.sl,
        tp: trouve.tp,
        riskDistance: trouve.riskDistance,
        rangeWidth: trouve.rangeWidth,
        asianHigh: trouve.asianHigh,
        asianLow: trouve.asianLow,
      },
    };
  }

  const socle = {
    ...base,
    range: rangeFige,
    biaisH1: biaisActuel,
    conditions: conditions(false, false),
  };

  if (!positionLibre) {
    return { ...socle, etat: 'POSITION_EN_COURS', raison: 'Position Module A déjà en cours', statutJournal: positionOuverte.statut };
  }
  if (conflit) {
    return { ...socle, etat: 'ATTENTE_CASSURE', raison: 'Conflit BUY/SELL' };
  }
  if (contre) {
    return {
      ...socle,
      etat: 'CASSURE_CONTRE_H1',
      raison: 'Cassure contre filtre H1',
      conditions: [
        { label: 'Range asiatique formé', ok: true },
        { label: 'Cassure M15', ok: true },
        { label: 'Filtre H1 EMA50', ok: false },
        { label: 'Quota du jour et position libre', ok: quotaDisponible && positionLibre },
      ],
    };
  }
  if (risqueTropPetit) {
    return { ...socle, etat: 'ATTENTE_CASSURE', raison: 'Range invalide, risque trop petit' };
  }
  if (discontinu) {
    return { ...socle, etat: 'ATTENTE_CASSURE', raison: 'Données M15 discontinues' };
  }
  return { ...socle, etat: 'ATTENTE_CASSURE', raison: 'En attente de cassure M15' };
}
