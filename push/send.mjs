/**
 * Envoyeur d'alertes Or Momentum.
 *
 * Le téléphone ne peut pas se réveiller tout seul : une notification reçue app
 * fermée doit venir de l'extérieur. Ce script est cet extérieur, et rien de plus :
 * il lit les bougies Deriv, appelle le moteur de l'app (`js/or_momentum.js`, une
 * seule source de vérité), et envoie le push quand les cinq conditions sont
 * réunies. Il ne suit rien, ne calcule aucun résultat, ne décide de rien d'autre.
 */

import { WebSocket } from 'ws';
import webpush from 'web-push';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { evaluateOrMomentum, orMomentumKey } from '../GoldSniperPro_Web/js/or_momentum.js';

const ENDPOINT = 'wss://api.derivws.com/trading/v1/options/ws/public';
const SYMBOL = 'frxXAUUSD';
const STATE = new URL('./state.json', import.meta.url);
const ABONNEMENTS = new URL('./subscriptions.json', import.meta.url);

const now = Math.floor(Date.now() / 1000);
const log = (texte) => console.log(`${new Date(now * 1000).toISOString()} · ${texte}`);

/* ------------------------------------------------------------------ marché */

function demander(socket, granularity, tag) {
  socket.send(JSON.stringify({
    ticks_history: SYMBOL,
    granularity,
    style: 'candles',
    count: 1000,
    end: 'latest',
    passthrough: { tf: tag },
  }));
}

function fetchMarche(timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(ENDPOINT);
    const bougies = { M15: [], H1: [] };
    const cles = { M15: 'M15', H1: 'H1' };
    const minuteur = setTimeout(() => {
      socket.terminate();
      reject(new Error('Délai dépassé : le flux Deriv ne répond pas.'));
    }, timeoutMs);

    const terminer = () => {
      if (bougies.M15.length >= 30 && bougies.H1.length >= 210) {
        clearTimeout(minuteur);
        try { socket.close(); } catch { /* déjà fermé */ }
        resolve(bougies);
      }
    };

    socket.on('open', () => {
      demander(socket, 900, 'M15');
      demander(socket, 3600, 'H1');
    });

    socket.on('message', (raw) => {
      let frame;
      try { frame = JSON.parse(raw.toString()); } catch { return; }
      if (frame.error) {
        clearTimeout(minuteur);
        socket.terminate();
        reject(new Error(`Deriv : ${frame.error.code} ${frame.error.message || ''}`));
        return;
      }
      if (frame.msg_type !== 'candles') return;
      const tag = cles[frame.echo_req?.passthrough?.tf];
      if (!tag) return;
      bougies[tag] = (frame.candles || [])
        .map((c) => ({
          epochSeconds: Number(c.epoch),
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close),
        }))
        .filter((c) => c.epochSeconds > 0);
      terminer();
    });

    socket.on('error', (erreur) => {
      clearTimeout(minuteur);
      reject(new Error(`Réseau : ${erreur.message}`));
    });
  });
}

/* ------------------------------------------------------------------- envoi */

function chargerAbonnements() {
  if (!existsSync(ABONNEMENTS)) return [];
  try {
    const brut = JSON.parse(readFileSync(ABONNEMENTS, 'utf8'));
    return Array.isArray(brut) ? brut : [brut];
  } catch {
    return [];
  }
}

function configurerPush() {
  const clePublique = process.env.VAPID_PUBLIC_KEY;
  const clePrivee = process.env.VAPID_PRIVATE_KEY;
  if (!clePublique || !clePrivee) return false;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:alertes@or-momentum.app', clePublique, clePrivee);
  return true;
}

async function envoyer(abonnements, charge) {
  let servis = 0;
  for (const abonnement of abonnements) {
    try {
      await webpush.sendNotification(abonnement, charge, { TTL: 900, urgency: 'high' });
      servis += 1;
    } catch (erreur) {
      if (erreur.statusCode === 404 || erreur.statusCode === 410) {
        log(`abonnement expiré (${erreur.statusCode}) — à refaire depuis l'app`);
      } else {
        log(`envoi refusé : ${erreur.statusCode || ''} ${erreur.message}`);
      }
    }
  }
  return servis;
}

function texte(signal) {
  const plan = signal.plan;
  const prix = (v) => Number(v).toFixed(2);
  return {
    title: `${plan.direction} XAUUSD M15 — entre maintenant`,
    body: `Entrée ${prix(plan.entry)} · Stop ${prix(plan.stopLoss)} · Objectif ${prix(plan.tp)}`,
    tag: 'or-momentum',
    url: './',
  };
}

function etat() {
  if (!existsSync(STATE)) return { dernier: null };
  try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { return { dernier: null }; }
}

/* -------------------------------------------------------------------- main */

const abonnements = chargerAbonnements();
const pret = configurerPush();

if (process.env.SEND_TEST === 'true') {
  if (!abonnements.length || !pret) {
    log('test impossible : abonnement ou clés VAPID manquants');
    process.exit(0);
  }
  const servis = await envoyer(abonnements, JSON.stringify({
    title: 'Test Or Momentum',
    body: 'Les alertes fonctionnent, app fermée comprise.',
    tag: 'or-momentum-test',
    url: './',
  }));
  log(`test envoyé à ${servis} appareil(s)`);
  process.exit(0);
}

function ecrireEtat(dernier) {
  writeFileSync(STATE, JSON.stringify({ dernier: dernier || null, at: now }, null, 2));
}

/* À chaque exécution le fichier existe, même sans signal : le cache GitHub
   n'essaie jamais de sauvegarder un chemin absent. */
writeFileSync(STATE, JSON.stringify({ dernier: null, at: now }, null, 2));

const marché = await fetchMarche();
const signal = evaluateOrMomentum({ unite: 'M15', bougies: marché.M15, h1: marché.H1, nowSec: now });
log(`M15 ${marché.M15.length} · H1 ${marché.H1.length} · ${signal.state} · ${signal.score}/5`);

/* L'état conserve la dernière clé livrée ; une clé n'est écrite qu'après un
   envoi réellement servi, sinon la bougie reste disponible pour l'exécution
   suivante. */
const deja = etat().dernier;
ecrireEtat(deja);

if (!signal.conditionsOk) process.exit(0);

const cle = orMomentumKey(signal.unite, signal.direction, signal.trigger);
if (deja === cle) {
  log('déjà envoyé pour cette bougie');
  process.exit(0);
}
if (!abonnements.length || !pret) {
  log('signal validé mais aucun abonnement ou clés VAPID absents');
  process.exit(0);
}

const servis = await envoyer(abonnements, JSON.stringify(texte(signal)));
if (servis < 1) {
  log('aucun appareil servi : la bougie reste disponible pour la prochaine exécution');
  process.exit(0);
}
ecrireEtat(cle);
log(`push ${signal.direction} envoyé à ${servis} appareil(s) — ${cle}`);
