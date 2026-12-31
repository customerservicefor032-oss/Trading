/**
 * Choix des alertes à pousser app fermée, pour les modules A et C.
 *
 * Mêmes règles que dans la page : une seule alerte par signal, jamais
 * rétroactive, jamais au-delà de quinze minutes après la confirmation.
 * Le script d'envoi ne décide rien d'autre : il demande, ce module répond.
 */
export const FRAICHEUR_SECONDES = 15 * 60;
const TOLERANCE_AVANCE = 60;
const DUREE_M15 = 900;
const DUREE_H4 = 4 * 3600;

export function cleAlerte(module, type, confirmation) {
  return `${module}|${type}|${Number(confirmation)}`;
}

export function estFrais(confirmation, maintenant, tolerance = FRAICHEUR_SECONDES) {
  const instantConfirmation = Number(confirmation);
  const instant = Number(maintenant);
  if (!Number.isFinite(instantConfirmation) || !Number.isFinite(instant)) return false;
  const ecart = instant - instantConfirmation;
  return ecart >= -TOLERANCE_AVANCE && ecart <= tolerance;
}

/* Virgule décimale et mots français : iOS lit les notifications à voix haute. */
const prix = (valeur) => (Number.isFinite(Number(valeur)) ? Number(valeur).toFixed(2).replace('.', ',') : '—');
const sens = (direction) => (direction === 'BUY' ? 'Achat' : 'Vente');
const resultat = (r) => {
  const valeur = Number(r);
  if (!Number.isFinite(valeur)) return '—';
  return `${valeur >= 0 ? '+' : ''}${valeur.toFixed(2).replace('.', ',')} R`;
};

export function texteAsian(signal) {
  return {
    titre: `${sens(signal.direction)} or XAUUSD · range asiatique`,
    corps: `Entrée ${prix(signal.entry)} · Stop ${prix(signal.sl)} · Objectif ${prix(signal.tp)}`,
  };
}

export function texteTurtleSignal(signal) {
  return {
    titre: `${sens(signal.direction)} or XAUUSD · H4 Donchian`,
    corps: `Entrée ${prix(signal.entry)} · Stop ${prix(signal.sl)} · sortie Donchian 10`,
  };
}

export function texteTurtleSortie(position, sortie) {
  return {
    titre: `Sortie Donchian · ${sens(position.direction)} ${resultat(sortie.resultatR)}`,
    corps: `Clôture ${prix(sortie.exitRef)} · le trailing a coupé la position`,
  };
}

/**
 * Retourne les alertes à envoyer maintenant.
 * `envoyees` porte les clés déjà servies, persistées par le workflow.
 */
export function choisirAlertes({ asan, turtle, maintenant, envoyees = [] } = {}) {
  const deja = new Set(envoyees || []);
  const alertes = [];

  const ajouter = (module, type, confirmation, textes) => {
    const cle = cleAlerte(module, type, confirmation);
    if (deja.has(cle)) return;
    if (!estFrais(confirmation, maintenant)) return;
    alertes.push({ cle, module, type, confirmation: Number(confirmation), ...textes });
  };

  if (asan && asan.signal && (asan.etat === 'SIGNAL' || asan.etat === 'SIGNAL_DEJA_DONNE')) {
    ajouter('ASIAN_RANGE_A', 'SIGNAL', asan.signal.epochBougie + DUREE_M15, texteAsian(asan.signal));
  }

  if (turtle && turtle.signal && turtle.etat === 'SIGNAL') {
    ajouter('TURTLE_C', 'SIGNAL', turtle.signal.epochBougie + DUREE_H4, texteTurtleSignal(turtle.signal));
  }

  if (turtle && turtle.etat === 'SORTIE_DONCHIAN' && turtle.position && turtle.sortie && turtle.bougie) {
    ajouter('TURTLE_C', 'SORTIE', turtle.bougie.epochSeconds + DUREE_H4, texteTurtleSortie(turtle.position, turtle.sortie));
  }

  return alertes;
}
