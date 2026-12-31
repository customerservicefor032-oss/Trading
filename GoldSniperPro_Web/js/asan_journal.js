/**
 * Journal local du MODULE A · ASIAN RANGE.
 *
 * La PWA n'avait aucun journal : ce stockage est créé pour ce module seul et
 * ne touche à rien d'existant. Une entrée par signal, clôturée par le prix live.
 */
import { ASIAN_RANGE_A, heureEat } from './asian_range_a.js';

const CLE_JOURNAL = 'om-journal-asan';
const CLE_DERNIERE = 'om-asan-derniere-cle';
const PLAFOND_MESURE = 50;

export function lireJournal() {
  try {
    const brut = JSON.parse(localStorage.getItem(CLE_JOURNAL) || '[]');
    return Array.isArray(brut) ? brut.filter((e) => e && e.module === ASIAN_RANGE_A.id) : [];
  } catch {
    return [];
  }
}

function ecrireJournal(liste) {
  localStorage.setItem(CLE_JOURNAL, JSON.stringify(liste));
}

/** Anti-doublon : la clé doit être absente du journal ET du marqueur persistant. */
export function entreeExiste(cle) {
  if (!cle) return false;
  if (localStorage.getItem(CLE_DERNIERE) === cle) return true;
  return lireJournal().some((e) => e.cle === cle);
}

export function creerEntree(signal) {
  if (!signal || !signal.cle) return { creee: false, entree: null };
  if (entreeExiste(signal.cle)) {
    return { creee: false, entree: lireJournal().find((e) => e.cle === signal.cle) || null };
  }
  const entree = {
    module: ASIAN_RANGE_A.id,
    direction: signal.direction,
    entry: signal.entry,
    sl: signal.sl,
    tp: signal.tp,
    riskDistance: signal.riskDistance,
    asianHigh: signal.asianHigh,
    asianLow: signal.asianLow,
    rangeWidth: signal.rangeWidth,
    heureEat: heureEat(signal.epochBougie),
    epochBougie: signal.epochBougie,
    dateUtc: new Date(signal.epochBougie * 1000).toISOString().slice(0, 10),
    cle: signal.cle,
    statut: 'en cours',
    resultatR: null,
    creeLe: Math.floor(Date.now() / 1000),
    closLe: null,
    prixCloture: null,
  };
  const journal = lireJournal();
  journal.push(entree);
  ecrireJournal(journal);
  localStorage.setItem(CLE_DERNIERE, signal.cle);
  return { creee: true, entree };
}

/**
 * Suivi sur prix live. Le stop est testé avant l'objectif : sur un tick unique
 * les deux ne peuvent pas être touchés ensemble, et en cas d'égalité on préfère
 * compter la perte. Aucun breakeven, aucun passage à 0R.
 */
export function suivrePrix(prix) {
  if (!Number.isFinite(Number(prix)) || Number(prix) <= 0) return [];
  const journal = lireJournal();
  const closes = [];
  let modifie = false;
  for (const e of journal) {
    if (e.statut !== 'en cours') continue;
    const p = Number(prix);
    const stop = e.direction === 'BUY' ? p <= e.sl : p >= e.sl;
    const cible = e.direction === 'BUY' ? p >= e.tp : p <= e.tp;
    if (stop) {
      e.statut = 'SL';
      e.resultatR = -1;
    } else if (cible) {
      e.statut = 'TP';
      e.resultatR = ASIAN_RANGE_A.tpR;
    } else {
      continue;
    }
    e.closLe = Math.floor(Date.now() / 1000);
    e.prixCloture = p;
    closes.push(e);
    modifie = true;
  }
  if (modifie) ecrireJournal(journal);
  return closes;
}

export function statistiques() {
  const closes = lireJournal().filter((e) => e.statut !== 'en cours');
  const n = closes.length;
  const totalR = closes.reduce((somme, e) => somme + (Number(e.resultatR) || 0), 0);
  const gagnants = closes.filter((e) => Number(e.resultatR) > 0).length;
  if (!n) return { n: 0, totalR: 0, winrate: null, plafond: PLAFOND_MESURE, texte: 'Aucun trade mesuré' };
  return {
    n,
    totalR,
    winrate: (gagnants / n) * 100,
    plafond: PLAFOND_MESURE,
    texte: '',
  };
}

export function positionOuverte() {
  return lireJournal().find((e) => e.statut === 'en cours') || null;
}

export function oublierJournal() {
  localStorage.removeItem(CLE_JOURNAL);
  localStorage.removeItem(CLE_DERNIERE);
}
