/**
 * Journal local du MODULE C · TURTLE DONCHIAN H4.
 *
 * Séparé du journal A : clé `om-journal-turtle-c`, aucune entrée partagée.
 * Résultats en R brut, hors spread et swap.
 */
import { TURTLE_C } from './turtle_c.js';

const CLE_JOURNAL = 'om-journal-turtle-c';
const CLE_DERNIERE = 'om-turtle-derniere-cle';
const PLAFOND_MESURE = 30;

export function lireJournal() {
  try {
    const brut = JSON.parse(localStorage.getItem(CLE_JOURNAL) || '[]');
    return Array.isArray(brut) ? brut.filter((e) => e && e.module === TURTLE_C.id) : [];
  } catch {
    return [];
  }
}

function ecrireJournal(liste) {
  localStorage.setItem(CLE_JOURNAL, JSON.stringify(liste));
}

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
    module: TURTLE_C.id,
    direction: signal.direction,
    entry: signal.entry,
    sl: signal.sl,
    riskDistance: signal.riskDistance,
    avgRange20: signal.avgRange20,
    donchianHigh20: signal.donchianHigh20,
    donchianLow20: signal.donchianLow20,
    tp: null,
    epochBougie: signal.epochBougie,
    heureEat: signal.heureEat,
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

/** Suivi sur prix live : le stop uniquement, aucun objectif. */
export function suivrePrix(prix) {
  if (!Number.isFinite(Number(prix)) || Number(prix) <= 0) return [];
  const journal = lireJournal();
  const closes = [];
  let modifie = false;
  for (const e of journal) {
    if (e.statut !== 'en cours') continue;
    const p = Number(prix);
    const stop = e.direction === 'BUY' ? p <= e.sl : p >= e.sl;
    if (!stop) continue;
    e.statut = 'SL';
    e.resultatR = -1;
    e.closLe = Math.floor(Date.now() / 1000);
    e.prixCloture = p;
    closes.push(e);
    modifie = true;
  }
  if (modifie) ecrireJournal(journal);
  return closes;
}

/** Sortie Donchian 10 : clôture au-delà du niveau, en R brut. */
export function cloturerDonchian(cle, { exitRef, exitLevel, resultatR }) {
  const journal = lireJournal();
  const entree = journal.find((e) => e.cle === cle && e.statut === 'en cours');
  if (!entree) return null;
  entree.statut = 'DONCHIAN';
  entree.resultatR = resultatR;
  entree.exitRef = exitRef;
  entree.exitLevel = exitLevel;
  entree.closLe = Math.floor(Date.now() / 1000);
  ecrireJournal(journal);
  return entree;
}

export function positionOuverte() {
  return lireJournal().find((e) => e.statut === 'en cours') || null;
}

export function statistiques() {
  const closes = lireJournal().filter((e) => e.statut !== 'en cours');
  const n = closes.length;
  const totalR = closes.reduce((somme, e) => somme + (Number(e.resultatR) || 0), 0);
  const gagnants = closes.filter((e) => Number(e.resultatR) > 0).length;
  if (!n) return { n: 0, totalR: 0, winrate: null, plafond: PLAFOND_MESURE };
  return { n, totalR, winrate: (gagnants / n) * 100, plafond: PLAFOND_MESURE };
}

export function oublierJournal() {
  localStorage.removeItem(CLE_JOURNAL);
  localStorage.removeItem(CLE_DERNIERE);
}
