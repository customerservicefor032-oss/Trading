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

const $ = (id) => document.getElementById(id);
const CLE_SON = 'om-son';
const CLE_ALERTE = 'om-derniere-alerte';
const CLE_ABONNEMENT = 'om-abonnement';
const CLE_UNITE = 'om-unite';
const CLE_PLAN = 'om-plan';
const CLE_VOIX = 'om-voix';
/* Clé publique VAPID : elle identifie l'expéditeur, elle n'est pas secrète et
   doit être identique à celle du workflow (.github/workflows/signal.yml). */
const VAPID_PUBLIQUE = 'BDNJClzjYZqEPUhayoizTPIM0D9HHN8oRaat7HB0o1gCDZdFQIh1Bm1ShLj5dqDBEQK-mqU5z9PVthKx_45il3o';

const UNITES = ['M5', 'M15'];

const state = {
  conn: 'HORS LIGNE',
  quote: null,
  unite: UNITES.includes(localStorage.getItem(CLE_UNITE)) ? localStorage.getItem(CLE_UNITE) : 'M15',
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
  for (const unite of UNITES) {
    const bouton = $(`tab-${unite.toLowerCase()}`);
    if (bouton) bouton.classList.toggle('actif', unite === state.unite);
  }
}

function afficherCompteARebours() {
  const maintenant = Math.floor(Date.now() / 1000);
  const pas = OM_UNITES[state.unite].step;
  const restant = pas - (maintenant % pas);
  $('next-close').textContent = `prochaine bougie ${state.unite} dans ${String(Math.floor(restant / 60)).padStart(2, '0')}:${String(restant % 60).padStart(2, '0')}`;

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
    ? 'Alertes autorisées : bannière, son et notification à chaque signal M15. Le M5 reste en observation, sans alerte.'
    : 'Notifications non activées : la bannière et le son fonctionnent quand l’app est ouverte.';
  $('bell').classList.toggle('off', !autorise);
  $('sound').classList.toggle('off', !state.son);
  $('voix').classList.toggle('off', !state.voix);
}

function afficherTout() {
  afficherStatut();
  afficherPrix();
  afficherNav();
  afficherSignal();
  afficherConditions();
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

  afficherSignal();
  afficherConditions();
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
    afficherPrix();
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

for (const unite of UNITES) {
  const bouton = $(`tab-${unite.toLowerCase()}`);
  if (!bouton) continue;
  bouton.addEventListener('click', () => {
    state.unite = unite;
    localStorage.setItem(CLE_UNITE, unite);
    afficherNav();
    afficherSignal();
    afficherConditions();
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
afficherTout();
if (localStorage.getItem(CLE_ABONNEMENT)) afficherAbonnement(localStorage.getItem(CLE_ABONNEMENT));
