/**
 * Or Momentum — un signal BUY/SELL XAUUSD, deux unités de temps.
 *
 * Onglet M15 : cassure des 3 dernières bougies, stop 1,5 ATR, objectif 3 ATR.
 * Onglet M5  : cassure des 5 dernières bougies, stop 2 ATR, objectif 4 ATR.
 * Les deux partagent la même tendance H1, la même séance et le même score.
 *
 * Aucun ordre n'est envoyé, aucune donnée ne quitte l'appareil : le flux Deriv
 * public est lu, le moteur `or_momentum.js` décide, l'app affiche.
 */

import { DerivClient, GOLD_SYMBOL } from './deriv.js';
import { OM_UNITES, evaluateOrMomentum, orMomentumKey } from './or_momentum.js';
import { rapportAudit } from './audit_stats.js';
import { EFFICACITE_A, evaluateAsianRange, formaterPrix, heureEat } from './asian_range_a.js';
import { EFFICACITE_C, evaluateTurtleC } from './turtle_c.js';
import { evaluerDisponibilite } from './disponibilite.js';
import {
  cleNotif,
  construireTexte,
  envoyer,
  estFrais,
} from './notifications.js';
import {
  cloturerDonchian,
  creerEntree as creerEntreeTurtle,
  lireJournal as lireJournalTurtle,
  statistiques as statistiquesC,
  suivrePrix as suivrePrixTurtle,
} from './turtle_journal.js';
import { creerEntree, lireJournal, statistiques, suivrePrix } from './asan_journal.js';

const $ = (id) => document.getElementById(id);
const CLE_SON = 'om-son';
const CLE_ALERTE = 'om-derniere-alerte';
const CLE_ABONNEMENT = 'om-abonnement';
const CLE_UNITE = 'om-unite';
const CLE_PLAN = 'om-plan';
const CLE_VOIX = 'om-voix';
const CLE_VUE = 'om-vue';
/* Clé publique VAPID : elle identifie l'expéditeur, elle n'est pas secrète et
   doit être identique à celle du workflow (.github/workflows/signal.yml). */
const VAPID_PUBLIQUE = 'BDNJClzjYZqEPUhayoizTPIM0D9HHN8oRaat7HB0o1gCDZdFQIh1Bm1ShLj5dqDBEQK-mqU5z9PVthKx_45il3o';

const UNITES = ['M5', 'M15'];
const VUES = ['M5', 'M15', 'ASAN', 'TURTLE'];

const state = {
  conn: 'HORS LIGNE',
  quote: null,
  unite: UNITES.includes(localStorage.getItem(CLE_UNITE)) ? localStorage.getItem(CLE_UNITE) : 'M15',
  vue: VUES.includes(localStorage.getItem(CLE_VUE)) ? localStorage.getItem(CLE_VUE) : 'M15',
  asan: null,
  turtle: null,
  evaluations: { M5: null, M15: null },
  confirmes: { M5: null, M15: null },
  son: localStorage.getItem(CLE_SON) !== 'non',
  voix: localStorage.getItem(CLE_VOIX) !== 'non',
  horloge: null,
};

/* --------------------------------------------------------------- affichage */

const fixe = (valeur) => (Number.isFinite(Number(valeur)) ? Number(valeur).toFixed(2) : '—');
const heure = (epochSeconds) => new Date(Number(epochSeconds) * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

function afficherStatut() {
  const badge = $('status');
  const enLigne = state.conn === 'CONNECTED';
  badge.textContent = enLigne ? 'en direct' : state.conn.toLowerCase();
  badge.className = `dot ${enLigne ? 'on' : 'off'}`;
}

function afficherPrix() {
  const q = state.quote;
  if (!q) return;
  $('price').textContent = fixe(q.price);
  $('spread').textContent = Number.isFinite(q.spread) ? `spread ${fixe(q.spread)}` : 'spread —';
  $('last-update').textContent = `dernier tick ${heure(q.epochSeconds)}`;
}

function afficherNav() {
  for (const vue of VUES) {
    const bouton = $(`tab-${vue.toLowerCase()}`);
    if (bouton) bouton.classList.toggle('actif', vue === state.vue);
  }
}

/* L'onglet NY a son propre moteur : sa carte remplace celle du signal M5/M15,
   jamais les deux en meme temps. */
function afficherVue() {
  const module = state.vue === 'ASAN' || state.vue === 'TURTLE';
  $('signal').hidden = module;
  $('card-conditions').hidden = module;
  $('asan').hidden = state.vue !== 'ASAN';
  $('turtle').hidden = state.vue !== 'TURTLE';
}

/** Dernière sortie du module C, tirée du journal, jamais des constantes d'audit. */
function mesureDerniereSortie() {
  const closes = lireJournalTurtle().filter((e) => e.statut !== 'en cours');
  if (!closes.length) return 'Dernière sortie : —';
  const derniere = closes[closes.length - 1];
  return `Dernière sortie : ${derniere.statut} · ${Number(derniere.resultatR).toFixed(2)} R`;
}

const heureUtc = (epochSeconds) => {
  const d = new Date(Number(epochSeconds) * 1000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};

const TITRES_A = {
  RANGE_EN_FORMATION: 'Range en formation',
  ATTENTE_CASSURE: 'En attente de cassure',
  CASSURE_CONTRE_H1: 'Cassure contre filtre H1',
  SIGNAL: 'Conditions réunies sur la dernière bougie',
  SIGNAL_DEJA_DONNE: 'Signal du jour déjà donné',
  POSITION_EN_COURS: 'Position Module A déjà en cours',
  DONNEES_INSUFFISANTES: 'Données insuffisantes',
};

const ETIQUETTES_A = {
  RANGE_EN_FORMATION: 'ATTENTE',
  ATTENTE_CASSURE: 'ATTENTE',
  CASSURE_CONTRE_H1: 'ATTENTE',
  SIGNAL: 'SIGNAL',
  SIGNAL_DEJA_DONNE: 'DÉJÀ DONNÉ',
  POSITION_EN_COURS: 'EN COURS',
  DONNEES_INSUFFISANTES: 'DONNÉES',
};

const TITRES_C = {
  DONNEES_INSUFFISANTES: 'Données insuffisantes',
  ATTENTE: 'En attente de cassure H4',
  SIGNAL: 'Cassure Donchian sur la dernière H4',
  POSITION_EN_COURS: 'Position Module C en cours',
  SORTIE_DONCHIAN: 'Sortie Donchian sur la H4 clôturée',
};

const ETIQUETTES_C = {
  DONNEES_INSUFFISANTES: 'DONNÉES',
  ATTENTE: 'ATTENTE',
  SIGNAL: 'SIGNAL',
  POSITION_EN_COURS: 'EN COURS',
  SORTIE_DONCHIAN: 'SORTIE',
};

function rendreAudit(cible, rapport) {
  const el = $(cible);
  const signeR = (valeur) => `${Number(valeur) >= 0 ? '+' : ''}${Number(valeur).toFixed(2)} R`;
  const facteur = (valeur) => (valeur === null || valeur === undefined ? '—' : valeur === Infinity ? '∞' : Number(valeur).toFixed(2));
  const pourcent = (valeur) => (valeur === null || valeur === undefined ? '—' : `${Number(valeur).toFixed(0)} %`);

  if (!rapport || !rapport.trades.length) {
    el.innerHTML = '<p class="muted small">Aucun trade clôturé à détailler.</p>';
    return;
  }

  const t = rapport.total;
  const entete = '<tr><th>Clôture EAT</th><th>Trades</th><th>Gag.</th><th>Perd.</th><th>BE</th><th>Net $</th><th>Net R</th></tr>';
  const jours = rapport.parJour
    .map((j) => `<tr><td>${j.jour}</td><td>${j.n}</td><td>${j.gagnants}</td><td>${j.perdants}</td><td>${j.breakeven}</td><td>${formaterPrix(j.netDollar)}</td><td>${signeR(j.netR)}</td></tr>`)
    .join('');

  const enteteMois = '<tr><th>Mois EAT</th><th>Trades</th><th>Gag.</th><th>Perd.</th><th>BE</th><th>Win</th><th>Net $</th><th>Net R</th><th>PF</th><th>Pire jour</th><th>Série</th></tr>';
  const mois = rapport.parMois
    .map((m) => `<tr><td>${m.mois}</td><td>${m.n}</td><td>${m.gagnants}</td><td>${m.perdants}</td><td>${m.breakeven}</td><td>${pourcent(m.winrate)}</td><td>${formaterPrix(m.netDollar)}</td><td>${signeR(m.netR)}</td><td>${facteur(m.profitFactor)}</td><td>${m.pireJour || '—'}</td><td>${m.plusLongueSerie}</td></tr>`)
    .join('');

  const enteteSens = '<tr><th>Sens</th><th>Trades</th><th>Gag.</th><th>Perd.</th><th>Net $</th><th>Net R</th></tr>';
  const sens = [['BUY', rapport.buy], ['SELL', rapport.sell]]
    .map(([nom, a]) => `<tr><td>${nom}</td><td>${a.n}</td><td>${a.gagnants}</td><td>${a.perdants}</td><td>${formaterPrix(a.netDollar)}</td><td>${signeR(a.netR)}</td></tr>`)
    .join('');

  el.innerHTML = `
    <h3>Total</h3>
    <p class="muted small">Trades ${t.n} · gagnants ${t.gagnants} · perdants ${t.perdants} · breakeven ${t.breakeven} · winrate ${pourcent(t.winrate)}<br />
    Net ${formaterPrix(t.netDollar)} par once · net ${signeR(t.netR)} · profit factor ${facteur(t.profitFactor)}<br />
    Drawdown max ${Number(t.drawdownMaxR).toFixed(2)} R · plus longue série de pertes ${t.plusLongueSerieDePertes}<br />
    Mois positifs ${t.moisPositifs} · mois négatifs ${t.moisNegatifs} · pire mois ${t.pireMois || '—'} ${t.pireMoisNetR === null || t.pireMoisNetR === undefined ? '' : signeR(t.pireMoisNetR)} · meilleur mois ${t.meilleurMois || '—'} ${t.meilleurMoisNetR === null || t.meilleurMoisNetR === undefined ? '' : signeR(t.meilleurMoisNetR)}</p>
    <h3>Par sens</h3>
    <table><thead>${enteteSens}</thead><tbody>${sens}</tbody></table>
    <h3>Par jour de clôture</h3>
    <table><thead>${entete}</thead><tbody>${jours}</tbody></table>
    <h3>Par mois de clôture</h3>
    <table><thead>${enteteMois}</thead><tbody>${mois}</tbody></table>
    <p class="muted small">Audit historique mensuel : non mesuré. Aucune liste mensuelle source dans le dépôt, donc aucun mois inventé.</p>
  `;
}

const CLASSE_DISPO = { DISPONIBLE: 'disponible', EXPIRE: 'expire', FERME_RANGE: 'ferme', FERME_ELOIGNE: 'ferme' };

/* Le signal garde ses niveaux, mais la carte dit s'il est encore prenable.
   Vert et rouge seulement quand l'entrée est ouverte ; orange quand le temps a
   fermé l'entrée, gris quand c'est le prix. */
function afficherDisponibilite({ prefixe, carte, dispo, direction, etatEl, etatActuelEl }) {
  const badge = $(`${prefixe}-badge`);
  const classe = CLASSE_DISPO[dispo.etat] || '';
  badge.hidden = !dispo.badge;
  badge.textContent = dispo.badge;
  badge.className = `badge-dispo${classe ? ` ${classe}` : ''}`;

  if (dispo.etat === 'DISPONIBLE') carte.className = `signal ${direction === 'BUY' ? 'buy' : 'sell'}`;
  else if (dispo.etat === 'EXPIRE') carte.className = 'signal expire';
  else if (dispo.etat === 'FERME_RANGE' || dispo.etat === 'FERME_ELOIGNE') carte.className = 'signal ferme';
  else carte.className = 'signal idle';

  $(`${prefixe}-dir`).textContent = dispo.etat === 'EXPIRE' ? `${direction} EXPIRÉ` : direction;

  $(`${prefixe}-echeance`).hidden = !dispo.echeanceTexte;
  $(`${prefixe}-echeance`).textContent = dispo.echeanceTexte;
  $(`${prefixe}-compte`).hidden = !dispo.compteARebours;
  $(`${prefixe}-compte`).textContent = dispo.compteARebours;
  $(`${prefixe}-ecart`).hidden = false;
  $(`${prefixe}-ecart`).textContent = dispo.ecartTexte;
  $(`${prefixe}-age`).hidden = false;
  $(`${prefixe}-age`).textContent = dispo.ageTexte;
  $(`${prefixe}-theorique`).hidden = !dispo.theoriqueTexte;
  $(`${prefixe}-theorique`).textContent = dispo.theoriqueTexte;

  if (etatEl) {
    etatEl.textContent = dispo.etat === 'DISPONIBLE' ? 'Signal disponible · entrée ouverte'
      : dispo.etat === 'EXPIRE' ? 'Signal expiré · entrée fermée'
        : dispo.etat === 'FERME_RANGE' ? 'Entrée fermée · prix revenu dans le range'
          : dispo.etat === 'FERME_ELOIGNE' ? "Entrée fermée · prix trop éloigné de l'entrée"
            : etatEl.textContent;
  }
  if (etatActuelEl) {
    etatActuelEl.hidden = false;
    etatActuelEl.textContent = `État actuel : ${dispo.etat === 'DISPONIBLE' ? 'entrée encore disponible'
      : dispo.etat === 'EXPIRE' ? 'entrée fermée, signal périmé'
        : dispo.etat === 'SANS_PRIX' ? 'prix live indisponible, entrée non confirmée'
          : 'entrée fermée par le prix'}`;
  }
}

function masquerDisponibilite(prefixe) {
  $(`${prefixe}-badge`).hidden = true;
  for (const ligne of ['echeance', 'compte', 'ecart', 'age', 'theorique']) $(`${prefixe}-${ligne}`).hidden = true;
}

function afficherAsan() {
  const evaluation = state.asan;
  const carte = $('asan-carte');
  const actuelles = evaluation ? evaluation.conditions.filter((c) => c.ok).length : 0;
  const auSignal = evaluation && evaluation.conditionsAuSignal ? evaluation.conditionsAuSignal : null;

  carte.className = 'signal idle';
  $('asan-dir').textContent = (evaluation && ETIQUETTES_A[evaluation.etat]) || 'ATTENTE';
  $('asan-score').textContent = auSignal === null ? `${actuelles}/4` : `${auSignal}/4 au signal`;
  $('asan-etat').textContent = evaluation ? TITRES_A[evaluation.etat] || 'Attente' : 'Connexion au flux…';
  $('asan-raison').textContent = evaluation ? evaluation.raison : 'en attente du flux';
  $('asan-mention').hidden = !evaluation || !['SIGNAL', 'SIGNAL_DEJA_DONNE'].includes(evaluation.etat);
  $('asan-conditions-signal').hidden = auSignal === null;
  $('asan-conditions-signal').textContent = `Conditions au signal : ${auSignal}/4`;
  $('asan-etat-actuel').hidden = auSignal === null;
  $('asan-etat-actuel').textContent = evaluation ? `État actuel : ${TITRES_A[evaluation.etat] || 'Attente'}` : '';

  const plage = evaluation && evaluation.range;
  $('asan-haut').textContent = plage && plage.haut !== null ? formaterPrix(plage.haut) : '—';
  $('asan-bas').textContent = plage && plage.bas !== null ? formaterPrix(plage.bas) : '—';
  $('asan-largeur').textContent = plage && plage.haut !== null && plage.bas !== null ? formaterPrix(plage.haut - plage.bas) : '—';
  if (plage && plage.provisoire) {
    $('asan-etat').textContent = `Range en formation · PROVISOIRE · ${plage.bougies}/24 bougies`;
  }

  const niveaux = evaluation && evaluation.niveaux;
  $('asan-entry').textContent = niveaux ? formaterPrix(niveaux.entry) : '—';
  $('asan-sl').textContent = niveaux ? formaterPrix(niveaux.sl) : '—';
  $('asan-tp').textContent = niveaux ? formaterPrix(niveaux.tp) : '—';
  $('asan-risque').textContent = niveaux ? formaterPrix(niveaux.riskDistance) : '—';
  $('asan-rr').textContent = '1.5';

  $('asan-biais').textContent = `Biais H1 : ${evaluation ? evaluation.biaisH1 : 'AUCUN'}`;
  const prixLive = state.quote && state.quote.price;
  $('asan-live').textContent = prixLive ? `Prix live : ${formaterPrix(prixLive)} · information seule` : 'Prix live : —';

  const conditions = evaluation && evaluation.conditions;
  $('asan-conditions').innerHTML = conditions && conditions.length
    ? conditions.map((c) => `<li><span>${c.label}</span><span class="${c.ok ? 'ok' : 'non'}">${c.ok ? '✓' : '✗'}</span></li>`).join('')
    : '<li class="muted">en attente du flux</li>';

  const mesures = statistiques();
  $('asan-stats').textContent = mesures.n
    ? `${mesures.n} / ${mesures.plafond} trades clôturés · Total : ${mesures.totalR >= 0 ? '+' : ''}${mesures.totalR.toFixed(1)}R · Winrate : ${mesures.winrate.toFixed(0)} %`
    : 'Aucun trade mesuré';
  rendreAudit('asan-stats-audit', rapportAudit(lireJournal()));

  const signal = evaluation && evaluation.signal;
  if (signal) {
    const dispo = evaluerDisponibilite({
      module: 'ASIAN_RANGE_A',
      direction: signal.direction,
      entry: signal.entry,
      sl: signal.sl,
      tp: signal.tp,
      riskDistance: signal.riskDistance,
      asianHigh: signal.asianHigh,
      asianLow: signal.asianLow,
      confirmation: signal.epochBougie + 900,
      maintenant: Math.floor(Date.now() / 1000),
      prixLive,
      prixEpoch: state.quote && state.quote.epochSeconds,
      bougies: state.bougiesM15,
    });
    afficherDisponibilite({
      prefixe: 'asan', carte, dispo, direction: signal.direction,
      etatEl: $('asan-etat'), etatActuelEl: $('asan-etat-actuel'),
    });
    $('asan-heure').textContent = `Bougie M15 ${signal.ouvertureUtc || heureUtc(signal.epochBougie)}-${signal.clotureUtc || heureUtc(signal.epochBougie + 900)} UTC · Signal confirmé ${signal.heureEat} EAT`;
    return;
  }
  masquerDisponibilite('asan');
  $('asan-heure').textContent = plage && plage.provisoire ? 'Range figé à 09h00 EAT' : 'Prochain contrôle à la clôture M15';
}

function afficherTurtle() {
  const evaluation = state.turtle;
  const carte = $('turtle-carte');
  carte.className = 'signal idle';

  const actuelles = evaluation ? evaluation.conditions.filter((c) => c.ok).length : 0;
  const auSignal = evaluation && evaluation.conditionsAuSignal ? evaluation.conditionsAuSignal : null;
  $('turtle-dir').textContent = (evaluation && ETIQUETTES_C[evaluation.etat]) || 'ATTENTE';
  $('turtle-score').textContent = auSignal === null ? `${actuelles}/4` : `${auSignal}/4 au signal`;
  $('turtle-etat').textContent = evaluation ? TITRES_C[evaluation.etat] || 'Attente' : 'Connexion au flux…';
  $('turtle-raison').textContent = evaluation ? evaluation.raison : 'en attente du flux';
  $('turtle-mention').hidden = !evaluation || !['SIGNAL'].includes(evaluation.etat);
  $('turtle-conditions-signal').hidden = auSignal === null;
  $('turtle-conditions-signal').textContent = `Conditions au signal : ${auSignal}/4`;
  $('turtle-etat-actuel').hidden = auSignal === null;
  $('turtle-etat-actuel').textContent = evaluation ? `État actuel : ${TITRES_C[evaluation.etat] || 'Attente'}` : '';

  const d = evaluation && evaluation.donchian;
  const position = evaluation && (evaluation.position || evaluation.signal);
  $('turtle-haut').textContent = d ? formaterPrix(d.high20) : '—';
  $('turtle-bas').textContent = d ? formaterPrix(d.low20) : '—';
  $('turtle-range').textContent = d ? formaterPrix(d.avgRange20) : '—';
  /* Une position garde le risque figé à son entrée, pas celui du marché du jour. */
  const risque = position && Number.isFinite(Number(position.riskDistance))
    ? position.riskDistance
    : (d ? d.riskDistance : null);
  $('turtle-risque').textContent = risque === null ? '—' : formaterPrix(risque);
  /* Le risque d'une position reste celui figé à son entrée. */
  $('turtle-risque-dt').textContent = position ? "Risque à l'entrée" : 'Risque (2 × range moyenne)';
  $('turtle-entry').textContent = position ? formaterPrix(position.entry) : '—';
  $('turtle-sl').textContent = position ? formaterPrix(position.sl) : '—';
  const sortie = position && position.exitLevel !== undefined && position.exitLevel !== null
    ? formaterPrix(position.exitLevel)
    : '—';
  $('turtle-sortie').textContent = sortie;
  $('turtle-tp').textContent = 'aucun';

  const bougie = evaluation && evaluation.bougie;
  $('turtle-bougie').textContent = bougie
    ? `Bougie H4 ${heureUtc(bougie.epochSeconds)}-${heureUtc(bougie.epochSeconds + 4 * 3600)} UTC · confirmation ${bougie.confirmationEat} EAT`
    : '—';

  const prixLive = state.quote && state.quote.price;
  $('turtle-live').textContent = prixLive ? `Prix live : ${formaterPrix(prixLive)} · information seule` : 'Prix live : —';

  const conditions = evaluation && evaluation.conditions;
  $('turtle-conditions').innerHTML = conditions && conditions.length
    ? conditions.map((c) => `<li><span>${c.label}</span><span class="${c.ok ? 'ok' : 'non'}">${c.ok ? '✓' : '✗'}</span></li>`).join('')
    : '<li class="muted">en attente du flux</li>';

  const mesures = statistiquesC();
  const derniere = mesureDerniereSortie();
  $('turtle-stats').textContent = mesures.n
    ? `${mesures.n} / ${mesures.plafond} trades clôturés · Total : ${mesures.totalR >= 0 ? '+' : ''}${mesures.totalR.toFixed(2)}R brut · Winrate : ${mesures.winrate.toFixed(0)} %`
    : 'Aucun trade mesuré';
  $('turtle-derniere').textContent = derniere;
  rendreAudit('turtle-stats-audit', rapportAudit(lireJournalTurtle()));

  const ouverte = evaluation && (evaluation.position || evaluation.signal);
  if (ouverte) {
    const dispo = evaluerDisponibilite({
      module: 'TURTLE_C',
      direction: ouverte.direction,
      entry: ouverte.entry,
      sl: ouverte.sl,
      riskDistance: ouverte.riskDistance,
      confirmation: ouverte.epochBougie + 4 * 3600,
      maintenant: Math.floor(Date.now() / 1000),
      prixLive,
      prixEpoch: state.quote && state.quote.epochSeconds,
      bougies: state.bougiesM15,
    });
    afficherDisponibilite({
      prefixe: 'turtle', carte, dispo, direction: ouverte.direction,
      etatEl: $('turtle-etat'), etatActuelEl: $('turtle-etat-actuel'),
    });
  } else {
    masquerDisponibilite('turtle');
  }
}

function afficherTitresModules() {
  $('asan-audit').textContent = EFFICACITE_A.ligne;
  $('asan-base').textContent = EFFICACITE_A.base;
  $('turtle-audit').textContent = EFFICACITE_C.ligne;
  $('turtle-base').textContent = EFFICACITE_C.base;
  $('tab-asan').setAttribute('aria-label', `Onglet A · ASIAN · ${EFFICACITE_A.aria}`);
  $('tab-turtle').setAttribute('aria-label', `Onglet C · TURTLE · ${EFFICACITE_C.aria}`);
}

function afficherCompteARebours() {
  const maintenant = Math.floor(Date.now() / 1000);
  const pas = state.vue === 'ASAN' ? 900 : state.vue === 'TURTLE' ? 14400 : OM_UNITES[state.unite].step;
  const restant = pas - (maintenant % pas);
  $('next-close').textContent = `prochaine bougie ${state.vue === 'ASAN' ? 'M15' : state.vue === 'TURTLE' ? 'H4' : state.unite} dans ${String(Math.floor(restant / 60)).padStart(2, '0')}:${String(restant % 60).padStart(2, '0')}`;

  const plan = state.confirmes[state.unite] && state.confirmes[state.unite].plan;
  if (!plan) { $('signal-expire').textContent = '—'; return; }
  afficherFraicheur();
  const reste = plan.expireAt - maintenant;
  $('signal-expire').textContent = reste > 0
    ? `Signal valable encore ${Math.floor(reste / 3600)} h ${String(Math.floor((reste % 3600) / 60)).padStart(2, '0')} min`
    : 'Signal expiré — attends le prochain';
}

/* Le plan est calculé à la clôture de la bougie. Si le prix a déjà filé vers
   l'objectif, ou si le stop ou l'objectif ont été touchés depuis, le signal n'a
   plus la même valeur : on le dit au lieu de laisser courir après. */
function afficherFraicheur() {
  const ligne = $('signal-fraicheur');
  const cible = state.confirmes[state.unite];
  const prix = state.quote && state.quote.price;
  if (!ligne) return;
  if (!cible || !cible.plan || !Number.isFinite(prix)) {
    ligne.textContent = '';
    ligne.className = 'signal-fraicheur';
    return;
  }
  const p = cible.plan;
  const achete = p.direction === 'BUY';
  const gain = Math.abs(p.tp - p.entry);
  const ecart = achete ? prix - p.entry : p.entry - prix;
  if (achete ? prix >= p.tp : prix <= p.tp) {
    ligne.textContent = 'Objectif atteint — ce signal est terminé';
    ligne.className = 'signal-fraicheur fini';
    return;
  }
  if (achete ? prix <= p.stopLoss : prix >= p.stopLoss) {
    ligne.textContent = 'Stop touché — ce signal est terminé';
    ligne.className = 'signal-fraicheur fini';
    return;
  }
  const versObjectif = achete ? p.tp - prix : prix - p.tp;
  const versStop = achete ? prix - p.stopLoss : p.stopLoss - prix;
  const rr = versStop > 0 ? versObjectif / versStop : 0;
  if (ecart > gain * 0.5) {
    ligne.textContent = `Prix déjà à ${fixe(ecart)} $ de l'entrée — trop tard, ne cours pas après`;
    ligne.className = 'signal-fraicheur tard';
    return;
  }
  ligne.textContent = `Prix à ${fixe(Math.abs(ecart))} $ de l'entrée · R:R restant ${rr.toFixed(1)} : 1`;
  ligne.className = 'signal-fraicheur';
}

function afficherSignal() {
  const carte = $('signal');
  const unite = state.unite;
  const cible = state.confirmes[unite];
  const courant = state.evaluations[unite];
  const plan = cible && cible.plan;

  carte.className = 'signal idle';
  $('signal-dir').textContent = 'ATTENTE';
  $('signal-score').textContent = courant ? `${courant.score}/5` : '0/5';
  $('signal-state').textContent = courant ? courant.state : 'Connexion au flux…';
  $('signal-unite').textContent = unite === 'M5'
    ? 'M5 · observation · aucun signal envoyé · stop 2 ATR · objectif 4 ATR'
    : 'M15 · signal tradé · stop 1,5 ATR · objectif 3 ATR';
  $('lvl-entry').textContent = '—';
  $('lvl-stop').textContent = '—';
  $('lvl-tp').textContent = '—';
  $('lvl-rr').textContent = '—';

  if (!plan) return;

  carte.className = `signal ${plan.direction === 'BUY' ? 'buy' : 'sell'}`;
  $('signal-dir').textContent = plan.direction;
  $('signal-score').textContent = '5/5';
  $('signal-state').textContent = `Confirmé ${unite} sur la bougie de ${heure(cible.trigger)} · tendance H1 alignée`;
  $('lvl-entry').textContent = fixe(plan.entry);
  $('lvl-stop').textContent = fixe(plan.stopLoss);
  $('lvl-tp').textContent = fixe(plan.tp);
  $('lvl-rr').textContent = `${Number(plan.tpR).toFixed(1)} : 1`;
}

function afficherConditions() {
  const liste = $('conditions');
  const evaluation = state.evaluations[state.unite];
  const conditions = evaluation && evaluation.conditions;
  if (!conditions || !conditions.length) {
    liste.innerHTML = '<li class="muted">en attente du flux</li>';
    return;
  }
  liste.innerHTML = conditions
    .map((c) => `<li><span>${c.label}</span><span class="${c.ok ? 'ok' : 'non'}">${c.ok ? '✓' : '✗'}</span></li>`)
    .join('');
}

/* Une alerte peut être reçue app fermée : le service worker en garde la trace,
   sinon rien ne distingue « pas de signal » de « notification perdue ». */
async function afficherPushRecu() {
  const ligne = $('push-recue');
  if (!ligne) return;
  try {
    const cache = await caches.open('or-momentum-recues');
    const reponse = await cache.match('./push-recue');
    if (!reponse) {
      ligne.textContent = 'Aucune alerte reçue app fermée pour le moment.';
      return;
    }
    const trace = await reponse.json();
    /* Une alerte déjà reçue par le téléphone ne doit pas être répétée en
       ouvrant l'app : on inscrit sa clé comme si l'app l'avait annoncée. */
    if (trace.cle && trace.unite) localStorage.setItem(`${CLE_ALERTE}-${trace.unite}`, trace.cle);
    const quand = new Date(trace.at).toLocaleString('fr-FR', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
    ligne.textContent = `Dernière alerte reçue app fermée : ${quand} — « ${trace.titre} »`;
  } catch {
    ligne.textContent = '';
  }
}

function afficherAlerte() {
  const autorise = typeof Notification !== 'undefined' && Notification.permission === 'granted';
  $('alert-state').textContent = autorise
    ? 'Alertes autorisées : bannière, son et notification à chaque signal M15, ainsi qu’aux signaux A et C. Le M5 reste en observation, sans alerte.'
    : 'Notifications non activées : la bannière et le son fonctionnent quand l’app est ouverte.';
  $('bell').classList.toggle('off', !autorise);
  $('sound').classList.toggle('off', !state.son);
  $('voix').classList.toggle('off', !state.voix);
}

function afficherTout() {
  afficherStatut();
  afficherPrix();
  afficherNav();
  afficherVue();
  afficherSignal();
  afficherConditions();
  afficherAsan();
  afficherTurtle();
  afficherCompteARebours();
}

/* ------------------------------------------------------------------- alerte */

let contexteAudio = null;

/* La synthèse vocale du navigateur ne parle que l'app ouverte : une
   notification reçue app fermée reste une notification système, iOS
   n'autorise pas une page web à parler dans ce cas. */
function parler(signal) {
  if (!state.voix || !('speechSynthesis' in window) || !signal || !signal.plan) return;
  const plan = signal.plan;
  const dire = (v) => Number(v).toFixed(2).replace('.', ',');
  const sens = plan.direction === 'BUY' ? 'Achat' : 'Vente';
  const phrase = new SpeechSynthesisUtterance(
    `${sens} or dollar. Entrée ${dire(plan.entry)}. Stop ${dire(plan.stopLoss)}. Objectif ${dire(plan.tp)}.`,
  );
  phrase.lang = 'fr-FR';
  phrase.rate = 0.95;
  const francaise = speechSynthesis.getVoices().find((v) => /^fr[-_]/i.test(v.lang));
  if (francaise) phrase.voice = francaise;
  speechSynthesis.cancel();
  speechSynthesis.speak(phrase);
}

function bip() {
  if (!state.son) return;
  try {
    contexteAudio = contexteAudio || new (window.AudioContext || window.webkitAudioContext)();
    if (contexteAudio.state === 'suspended') contexteAudio.resume();
    const debut = contexteAudio.currentTime;
    [880, 1180, 880].forEach((frequence, index) => {
      const oscillateur = contexteAudio.createOscillator();
      const gain = contexteAudio.createGain();
      oscillateur.type = 'sine';
      oscillateur.frequency.value = frequence;
      gain.gain.setValueAtTime(0.0001, debut + index * 0.28);
      gain.gain.exponentialRampToValueAtTime(0.35, debut + index * 0.28 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, debut + index * 0.28 + 0.24);
      oscillateur.connect(gain).connect(contexteAudio.destination);
      oscillateur.start(debut + index * 0.28);
      oscillateur.stop(debut + index * 0.28 + 0.26);
    });
  } catch {
    /* audio indisponible : la bannière reste */
  }
}

function texteSignal(signal) {
  const plan = signal.plan;
  return {
    titre: `${plan.direction} XAUUSD ${signal.unite} — entre maintenant`,
    corps: `Entrée ${fixe(plan.entry)} · Stop ${fixe(plan.stopLoss)} · Objectif ${fixe(plan.tp)}`,
  };
}

function fermerBanniere() {
  clearTimeout(state.horloge);
  $('flash').hidden = true;
}

function banniere(signal) {
  const { titre, corps } = texteSignal(signal);
  $('flash-title').textContent = titre;
  $('flash-body').textContent = corps;
  const flash = $('flash');
  flash.hidden = false;
  flash.className = `flash${signal.plan.direction === 'SELL' ? ' vente' : ''}`;
  clearTimeout(state.horloge);
  state.horloge = setTimeout(() => { flash.hidden = true; }, 12000);
}

async function notification(signal) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const { titre, corps } = texteSignal(signal);
  try {
    const registration = await navigator.serviceWorker.ready;
    await registration.showNotification(titre, {
      body: corps,
      tag: `or-momentum-${signal.unite}`,
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      vibrate: [180, 90, 180],
      requireInteraction: true,
      data: { url: './' },
    });
  } catch {
    /* notification refusée par le système : bannière et son suffisent */
  }
}

function memoriserPlan(signal) {
  try {
    localStorage.setItem(`${CLE_PLAN}-${signal.unite}`, JSON.stringify(signal));
  } catch {
    /* stockage plein : le signal reste affiché tant que la page vit */
  }
}

function oublierPlan(unite) {
  localStorage.removeItem(`${CLE_PLAN}-${unite}`);
}

/* Un signal émis reste valable plusieurs heures : le garder permet de le
   retrouver tel quel après un rechargement ou une fermeture de l'app. */
function restaurerPlans() {
  const maintenant = Math.floor(Date.now() / 1000);
  for (const unite of UNITES) {
    try {
      const brut = localStorage.getItem(`${CLE_PLAN}-${unite}`);
      if (!brut) continue;
      const plan = JSON.parse(brut);
      if (plan && plan.plan && plan.plan.expireAt > maintenant) state.confirmes[unite] = plan;
      else oublierPlan(unite);
    } catch {
      oublierPlan(unite);
    }
  }
}

function alerter(signal) {
  const cle = orMomentumKey(signal.unite, signal.plan.direction, signal.trigger);
  if (localStorage.getItem(`${CLE_ALERTE}-${signal.unite}`) === cle) return;
  localStorage.setItem(`${CLE_ALERTE}-${signal.unite}`, cle);
  banniere(signal);
  bip();
    parler(signal);
  notification(signal);
}

/* ------------------------------------------------------------------ moteur */

function convertir(bougies) {
  return (bougies || []).map((c) => ({
    epochSeconds: c.epochSeconds,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
  }));
}

function recalculer(client) {
  const maintenant = Math.floor(Date.now() / 1000);
  const heures = convertir(client.candles.H1);
  state.bougiesM15 = convertir(client.candles.M15);

  for (const unite of UNITES) {
    const serie = convertir(unite === 'M5' ? client.candles.M5 : client.candles.M15);
    const evaluation = evaluateOrMomentum({ unite, bougies: serie, h1: heures, nowSec: maintenant });
    state.evaluations[unite] = evaluation;

    if (evaluation.conditionsOk && evaluation.plan) {
      state.confirmes[unite] = evaluation;
      memoriserPlan(evaluation);
      /* Seul le M15 alerte : le M5 est une fenêtre d'observation. */
      if (unite === 'M15') alerter(evaluation);
    } else if (state.confirmes[unite] && state.confirmes[unite].plan.expireAt <= maintenant) {
      state.confirmes[unite] = null;
      oublierPlan(unite);
    }
  }

  const journalAvant = lireJournal();
  const premiere = evaluateAsianRange({ bougies: convertir(client.candles.M15), h1: heures, nowSec: maintenant, journal: journalAvant });
  if ((premiere.etat === 'SIGNAL' || premiere.etat === 'SIGNAL_DEJA_DONNE') && premiere.signal) {
    creerEntree(premiere.signal);
    const confirmation = premiere.signal.epochBougie + 900;
    if (estFrais(confirmation, maintenant)) {
      const texte = construireTexte({
        module: 'ASIAN_RANGE_A',
        type: 'SIGNAL',
        direction: premiere.signal.direction,
        entry: premiere.signal.entry,
        sl: premiere.signal.sl,
        tp: premiere.signal.tp,
      });
      envoyer(texte.titre, texte.corps, cleNotif('ASIAN_RANGE_A', 'SIGNAL', confirmation));
    }
  }
  const journalApres = lireJournal();
  state.asan = journalApres.length === journalAvant.length
    ? premiere
    : evaluateAsianRange({ bougies: convertir(client.candles.M15), h1: heures, nowSec: maintenant, journal: journalApres });

  const h1Serie = convertir(client.candles.H1);
  const turtleAvant = lireJournalTurtle();
  const evalC = evaluateTurtleC({ h1: h1Serie, nowSec: maintenant, journal: turtleAvant });
  if (evalC.etat === 'SORTIE_DONCHIAN' && evalC.position && evalC.sortie) {
    cloturerDonchian(evalC.position.cle, evalC.sortie);
    const confirmation = evalC.bougie.epochSeconds + 4 * 3600;
    if (estFrais(confirmation, maintenant)) {
      const texte = construireTexte({
        module: 'TURTLE_C',
        type: 'SORTIE',
        direction: evalC.position.direction,
        exitRef: evalC.sortie.exitRef,
        resultatR: evalC.sortie.resultatR,
      });
      envoyer(texte.titre, texte.corps, cleNotif('TURTLE_C', 'SORTIE', confirmation));
    }
  } else if (evalC.etat === 'SIGNAL' && evalC.signal) {
    creerEntreeTurtle(evalC.signal);
    const confirmation = evalC.signal.epochBougie + 4 * 3600;
    if (estFrais(confirmation, maintenant)) {
      const texte = construireTexte({
        module: 'TURTLE_C',
        type: 'SIGNAL',
        direction: evalC.signal.direction,
        entry: evalC.signal.entry,
        sl: evalC.signal.sl,
      });
      envoyer(texte.titre, texte.corps, cleNotif('TURTLE_C', 'SIGNAL', confirmation));
    }
  } else if (evalC.etat === 'POSITION_EN_COURS' && evalC.position && evalC.position.reconstruite) {
    creerEntreeTurtle({
      direction: evalC.position.direction,
      entry: evalC.position.entreeBrute,
      sl: evalC.position.slBrut,
      riskDistance: evalC.position.riskBrut,
      avgRange20: evalC.donchian.avgRange20,
      donchianHigh20: evalC.donchian.high20,
      donchianLow20: evalC.donchian.low20,
      epochBougie: evalC.position.epochBougie,
      heureEat: evalC.position.heureEat,
      cle: evalC.position.cle,
    });
  }
  const turtleApres = lireJournalTurtle();
  state.turtle = turtleApres.length === turtleAvant.length && evalC.etat !== 'SORTIE_DONCHIAN'
    ? evalC
    : evaluateTurtleC({ h1: h1Serie, nowSec: maintenant, journal: turtleApres });

  afficherSignal();
  afficherConditions();
  afficherAsan();
  afficherTurtle();
  afficherCompteARebours();
}

/* -------------------------------------------------------------------- flux */

const client = new DerivClient({
  symbol: GOLD_SYMBOL,
  onStatus: (statut, detail) => {
    state.conn = statut;
    $('net-banner').hidden = statut === 'CONNECTED' || statut === 'CONNECTING';
    if (statut !== 'CONNECTED' && statut !== 'CONNECTING') {
      $('net-banner').textContent = `Flux ${statut.toLowerCase()}${detail ? ` — ${detail}` : ''}`;
    }
    afficherStatut();
  },
  onQuote: (quote) => {
    state.quote = quote;
    suivrePrix(quote && quote.price);
    suivrePrixTurtle(quote && quote.price);
    afficherPrix();
    afficherAsan();
    afficherTurtle();
    afficherCompteARebours();
  },
  onCandles: (tag) => {
    if (tag === 'M5' || tag === 'M15' || tag === 'H1') recalculer(client);
  },
  onError: () => {},
});

client.start();

setInterval(() => {
  $('clock').textContent = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  afficherCompteARebours();
  if (client.candles.M15.length) recalculer(client);
}, 5000);

/* ------------------------------------------------------------------ boutons */

for (const vue of VUES) {
  const bouton = $(`tab-${vue.toLowerCase()}`);
  if (!bouton) continue;
  bouton.addEventListener('click', () => {
    state.vue = vue;
    if (vue === 'M5' || vue === 'M15') state.unite = vue;
    /* Permission demandée au premier clic sur un onglet de module, jamais au chargement. */
    if ((vue === 'ASAN' || vue === 'TURTLE')
      && typeof Notification !== 'undefined'
      && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
    localStorage.setItem(CLE_VUE, vue);
    localStorage.setItem(CLE_UNITE, state.unite);
    afficherNav();
    afficherVue();
    afficherSignal();
    afficherConditions();
    afficherAsan();
    afficherTurtle();
    afficherCompteARebours();
  });
}

$('enable').addEventListener('click', async () => {
  if (typeof Notification === 'undefined') {
    $('alert-state').textContent = 'Ce navigateur ne gère pas les notifications : la bannière et le son restent actifs.';
    return;
  }
  const permission = await Notification.requestPermission();
  afficherAlerte();
  if (permission === 'granted') {
    bip();
    $('alert-state').textContent = 'Alertes activées. Un signal déclenche bannière, son et notification.';
  }
});

$('bell').addEventListener('click', async () => {
  if (typeof Notification === 'undefined' || Notification.permission === 'denied') {
    $('alert-state').textContent = 'Notifications bloquées dans le navigateur : autorise-les dans les réglages du site.';
    return;
  }
  await Notification.requestPermission().catch(() => {});
  afficherAlerte();
});

$('flash').addEventListener('click', fermerBanniere);

$('voix').addEventListener('click', () => {
  state.voix = !state.voix;
  localStorage.setItem(CLE_VOIX, state.voix ? 'oui' : 'non');
  if (state.voix) {
    parler({ plan: { direction: 'BUY', entry: 0, stopLoss: 0, tp: 0 } });
  } else {
    speechSynthesis.cancel();
  }
  afficherAlerte();
});

$('sound').addEventListener('click', () => {
  state.son = !state.son;
  localStorage.setItem(CLE_SON, state.son ? 'oui' : 'non');
  if (state.son) bip();
  afficherAlerte();
});

$('test').addEventListener('click', () => {
  const essai = {
    unite: 'M15',
    plan: { direction: 'BUY', entry: 3565.2, stopLoss: 3562.8, tp: 3570, expireAt: Date.now() / 1000 + 3600 },
    trigger: Math.floor(Date.now() / 1000),
  };
  localStorage.removeItem(`${CLE_ALERTE}-M15`);
  banniere({ ...essai, plan: { ...essai.plan } });
  bip();
    parler(essai);
  notification(essai);
});

/* ------------------------------------------------------------ mise a jour */

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.getRegistration().then((registration) => {
    if (!registration) return;
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) $('update-banner').hidden = false;
      });
    });
    if (registration.waiting && navigator.serviceWorker.controller) $('update-banner').hidden = false;
  }).catch(() => {});
  $('update-btn').addEventListener('click', () => location.reload());
}

window.addEventListener('online', () => { $('net-banner').hidden = true; });
window.addEventListener('offline', () => {
  $('net-banner').textContent = 'Hors ligne — dernières données en cache';
  $('net-banner').hidden = false;
});

/* ------------------------------------------------- alerte app fermée (push) */

function base64VersOctets(texte) {
  const rembourrage = '='.repeat((4 - (texte.length % 4)) % 4);
  const base64 = (texte + rembourrage).replace(/-/g, '+').replace(/_/g, '/');
  const brut = atob(base64);
  const octets = new Uint8Array(brut.length);
  for (let i = 0; i < brut.length; i += 1) octets[i] = brut.charCodeAt(i);
  return octets;
}

function afficherAbonnement(json) {
  if (!json) {
    $('closed-json').hidden = true;
    $('closed-help').hidden = true;
    return;
  }
  $('closed-json').textContent = json;
  $('closed-json').hidden = false;
  $('closed-help').hidden = false;
}

async function abonnerAppFermee() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    $('closed-state').textContent = "Ce navigateur ne gère pas les alertes app fermée. Sur iPhone, installe d'abord l'app depuis l'écran d'accueil.";
    return;
  }
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      $('closed-state').textContent = 'Autorisation refusée : impossible de recevoir une alerte, même app ouverte.';
      return;
    }
  }
  $('closed-state').textContent = 'Abonnement en cours…';
  try {
    const registration = await navigator.serviceWorker.ready;
    const existant = await registration.pushManager.getSubscription();
    const abonnement = existant
      || await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64VersOctets(VAPID_PUBLIQUE),
      });
    const json = JSON.stringify(abonnement.toJSON());
    localStorage.setItem(CLE_ABONNEMENT, json);
    afficherAbonnement(json);
    $('closed-state').textContent = 'Abonnement prêt : colle-le dans le secret GitHub, puis le workflow enverra chaque signal.';
  } catch (erreur) {
    $('closed-state').textContent = `Abonnement impossible : ${erreur.message}`;
  }
}

$('closed-enable').addEventListener('click', abonnerAppFermee);

$('closed-copy').addEventListener('click', async () => {
  const json = localStorage.getItem(CLE_ABONNEMENT);
  if (!json) {
    $('closed-state').textContent = "Aucun abonnement : appuie d'abord sur « Activer app fermée ».";
    return;
  }
  afficherAbonnement(json);
  try {
    await navigator.clipboard.writeText(json);
    $('closed-state').textContent = 'Abonnement copié. Colle-le dans le secret GitHub PUSH_SUBSCRIPTION.';
  } catch {
    $('closed-state').textContent = 'Copie automatique refusée : sélectionne le texte affiché et copie-le à la main.';
  }
});

restaurerPlans();
afficherAlerte();
afficherPushRecu();
afficherTitresModules();
afficherTout();
if (localStorage.getItem(CLE_ABONNEMENT)) afficherAbonnement(localStorage.getItem(CLE_ABONNEMENT));
