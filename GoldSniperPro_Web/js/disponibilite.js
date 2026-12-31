/**
 * Disponibilité d'une entrée : le signal existe-t-il encore, ou est-il périmé ?
 *
 * Un signal confirmé n'est pas une invitation permanente. L'entrée reste ouverte
 * quinze minutes, et seulement si le prix n'a pas quitté la zone d'entrée. Passé
 * ce délai, le signal s'affiche comme expiré : il garde sa valeur d'information,
 * il ne vaut plus comme consigne d'entrée. Sans prix live frais, rien n'est
 * confirmé : le signal reste affiché, l'entrée n'est pas déclarée prenable.
 *
 * Module pur : aucun accès au DOM, au réseau ou au stockage, donc testable seul.
 */

export const FENETRE_ENTREE_SECONDES = 15 * 60;
export const ECART_MAX_R = 0.1;
export const FRAICHEUR_PRIX_SECONDES = 60;
const DECALAGE_EAT = 3 * 3600;
const MOIS_EAT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

const arrondi = (valeur) => Math.round(Number(valeur) * 100) / 100;

export function heureEat(epochSeconds) {
  const instant = new Date((Number(epochSeconds) + DECALAGE_EAT) * 1000);
  return `${String(instant.getUTCHours()).padStart(2, '0')}:${String(instant.getUTCMinutes()).padStart(2, '0')}`;
}

export function dateEat(epochSeconds) {
  const instant = new Date((Number(epochSeconds) + DECALAGE_EAT) * 1000);
  return `${instant.getUTCDate()} ${MOIS_EAT[instant.getUTCMonth()]}`;
}

/* Un prix vieux de plus d'une minute ne prouve plus rien : le flux a décroché.
   Sans prix frais, aucun signal ne peut être déclaré prenable. */
export function prixFrais(prixLive, prixEpoch, maintenant) {
  const prix = Number(prixLive);
  if (prixLive === null || prixLive === undefined || !Number.isFinite(prix)) return false;
  const epoch = Number(prixEpoch);
  if (prixEpoch === null || prixEpoch === undefined || !Number.isFinite(epoch)) return false;
  const age = Number(maintenant) - epoch;
  return age >= -FRAICHEUR_PRIX_SECONDES && age <= FRAICHEUR_PRIX_SECONDES;
}

export function formaterDuree(secondes) {
  const total = Math.max(0, Math.floor(Number(secondes) || 0));
  const heures = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (heures > 0) return `${heures} h ${String(minutes).padStart(2, '0')}`;
  if (minutes > 0) return `${minutes} min`;
  return `${total} s`;
}

export function formaterCompteARebours(secondes) {
  const total = Math.max(0, Math.floor(Number(secondes) || 0));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function texteEcart(ecartDollar, ecartR) {
  if (!Number.isFinite(Number(ecartDollar))) return 'Écart prix live / entrée : —';
  const dollar = Number(ecartDollar);
  const r = Number(ecartR);
  const signe = dollar > 0 ? '+' : dollar < 0 ? '-' : '';
  const montant = `${signe}${Math.abs(dollar).toFixed(2).replace('.', ',')} $`;
  const enR = Number.isFinite(r) ? ` (${r.toFixed(2).replace('.', ',')} R)` : '';
  return `Écart prix live / entrée : ${montant}${enR}`;
}

/* Statut de la position que la stratégie aurait prise, une fois l'entrée fermée.
   SL d'abord dans une même bougie : on ne s'attribue jamais le meilleur des deux. */
export function positionTheorique({ direction, sl, tp, confirmation, bougies = [] }) {
  if (direction === 'TURTLE_C' || tp === null || tp === undefined) return 'EN_COURS';
  const apres = (bougies || []).filter((c) => Number(c.epochSeconds) >= Number(confirmation));
  for (const bougie of apres) {
    const high = Number(bougie.high);
    const low = Number(bougie.low);
    if (direction === 'BUY') {
      if (Number.isFinite(low) && low <= Number(sl)) return 'SL';
      if (Number.isFinite(high) && high >= Number(tp)) return 'TP';
    } else {
      if (Number.isFinite(high) && high >= Number(sl)) return 'SL';
      if (Number.isFinite(low) && low <= Number(tp)) return 'TP';
    }
  }
  return 'OUVERTE';
}

const TEXTES_THEORIQUE = {
  OUVERTE: 'Position théorique encore ouverte · TP/SL non touchés',
  TP: 'Trade théorique terminé · TP touché',
  SL: 'Trade théorique terminé · SL touché',
  EN_COURS: 'Position théorique en cours · sortie Donchian 10 · aucun TP',
  INCONNU: 'Position théorique · TP/SL non vérifiés, historique indisponible',
};

/**
 * @returns {{
 *   etat: 'AUCUN'|'DISPONIBLE'|'EXPIRE'|'FERME_RANGE'|'FERME_ELOIGNE'|'SANS_PRIX',
 *   disponible: boolean, badge: string, echeance: number, secondesRestantes: number,
 *   ageSecondes: number, ecartDollar: number|null, ecartR: number|null,
 *   compteARebours: string, echeanceTexte: string, ageTexte: string,
 *   ecartTexte: string, theoriqueTexte: string
 * }}
 */
export function evaluerDisponibilite({
  module = 'ASIAN_RANGE_A',
  direction = null,
  entry = null,
  sl = null,
  tp = null,
  riskDistance = null,
  asianHigh = null,
  asianLow = null,
  confirmation = null,
  maintenant = null,
  prixLive = null,
  prixEpoch = null,
  bougies = [],
} = {}) {
  const base = {
    etat: 'AUCUN',
    disponible: false,
    badge: '',
    echeance: null,
    secondesRestantes: 0,
    ageSecondes: 0,
    ecartDollar: null,
    ecartR: null,
    compteARebours: '',
    echeanceTexte: '',
    ageTexte: '',
    ecartTexte: '',
    theoriqueTexte: '',
  };

  if (!direction || confirmation === null || maintenant === null) return base;

  const echeance = Number(confirmation) + FENETRE_ENTREE_SECONDES;
  const ageSecondes = Number(maintenant) - Number(confirmation);
  const secondesRestantes = Math.max(0, echeance - Number(maintenant));
  const prix = Number(prixLive);
  const prixConnu = prixFrais(prixLive, prixEpoch, maintenant);

  const ecartDollar = prixConnu && Number.isFinite(Number(entry)) ? arrondi(prix - Number(entry)) : null;
  const risque = Number(riskDistance);
  const ecartR = ecartDollar !== null && Number.isFinite(risque) && risque > 0
    ? arrondi(ecartDollar / risque)
    : null;

  const commun = {
    ...base,
    echeance,
    secondesRestantes,
    ageSecondes,
    ecartDollar,
    ecartR,
    compteARebours: secondesRestantes > 0 ? `Expire dans ${formaterCompteARebours(secondesRestantes)}` : '',
    ageTexte: ageSecondes > 24 * 3600
      ? `Confirmé le ${dateEat(confirmation)} à ${heureEat(confirmation)} EAT · il y a ${formaterDuree(ageSecondes)}`
      : `Confirmé à ${heureEat(confirmation)} EAT · il y a ${formaterDuree(ageSecondes)}`,
    ecartTexte: texteEcart(ecartDollar, ecartR),
  };

  if (ageSecondes > FENETRE_ENTREE_SECONDES) {
    const statut = positionTheorique({
      direction: module === 'TURTLE_C' ? 'TURTLE_C' : direction,
      sl,
      tp,
      confirmation,
      bougies,
    });
    return {
      ...commun,
      etat: 'EXPIRE',
      disponible: false,
      badge: `${direction} EXPIRÉ`,
      echeanceTexte: `ENTRÉE FERMÉE À ${heureEat(echeance)} EAT`,
      theoriqueTexte: TEXTES_THEORIQUE[statut] || TEXTES_THEORIQUE.INCONNU,
    };
  }

  if (!prixConnu) {
    return {
      ...commun,
      etat: 'SANS_PRIX',
      badge: 'PRIX LIVE INDISPONIBLE · entrée non confirmée',
      echeanceTexte: `Entrée jusqu'à ${heureEat(echeance)} EAT`,
    };
  }

  if (module === 'ASIAN_RANGE_A') {
    const haut = Number(asianHigh);
    const bas = Number(asianLow);
    const revenu = direction === 'BUY'
      ? Number.isFinite(haut) && prix <= haut
      : Number.isFinite(bas) && prix >= bas;
    if (revenu) {
      return {
        ...commun,
        etat: 'FERME_RANGE',
        badge: 'ENTRÉE FERMÉE · prix revenu dans le range',
        compteARebours: '',
        echeanceTexte: `Entrée fermée · échéance ${heureEat(echeance)} EAT`,
      };
    }
  }

  const seuil = Number.isFinite(risque) && risque > 0 ? ECART_MAX_R * risque : null;
  if (ecartDollar !== null && seuil !== null && Math.abs(ecartDollar) > seuil) {
    return {
      ...commun,
      etat: 'FERME_ELOIGNE',
      badge: "ENTRÉE FERMÉE · prix trop éloigné de l'entrée",
      compteARebours: '',
      echeanceTexte: `Entrée fermée · échéance ${heureEat(echeance)} EAT`,
    };
  }

  return {
    ...commun,
    etat: 'DISPONIBLE',
    disponible: true,
    badge: 'SIGNAL DISPONIBLE',
    echeanceTexte: `Entrée jusqu'à ${heureEat(echeance)} EAT`,
  };
}
