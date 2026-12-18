/**
 * Surveillance XAUUSD 24/7, exécutée gratuitement par GitHub Actions.
 *
 * Elle fait exactement ce que fait l'app : même moteur, mêmes seuils, mêmes refus.
 * Seule différence : elle tourne sur un serveur, donc elle alerte même téléphone verrouillé.
 */

import { WebSocket } from 'ws';
import webpush from 'web-push';
import { analyze, prepareInputs } from '../GoldSniperPro_Web/js/analysis.js';
import { SESSIONS, sessionOf } from '../GoldSniperPro_Web/js/stats.js';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const SYMBOL = 'frxXAUUSD';
const ENDPOINT = 'wss://api.derivws.com/trading/v1/options/ws/public';
const STATE_FILE = new URL('./state.json', import.meta.url);
const SUBSCRIPTIONS_FILE = new URL('./subscriptions.json', import.meta.url);

const MODES = ['M5_SCALPING', 'M15_SCALPING'];

/* ------------------------------------------------------------------ Deriv */

function fetchMarket(timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(ENDPOINT);
    const market = { m5: null, m15: null, quote: null };
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error('Délai dépassé : le flux Deriv ne répond pas.'));
    }, timeoutMs);

    const finish = () => {
      if (!market.m5 || !market.m15 || !market.quote) return;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        /* déjà fermé */
      }
      resolve(market);
    };

    socket.on('open', () => {
      for (const [granularity, tag] of [[300, 'M5'], [900, 'M15']]) {
        socket.send(
          JSON.stringify({
            ticks_history: SYMBOL,
            granularity,
            style: 'candles',
            count: 1000,
            end: 'latest',
            passthrough: { tf: tag },
          }),
        );
      }
      socket.send(JSON.stringify({ ticks: SYMBOL, subscribe: 1 }));
    });

    socket.on('message', (raw) => {
      let frame;
      try {
        frame = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (frame.error) {
        clearTimeout(timer);
        socket.terminate();
        reject(new Error(`Deriv : ${frame.error.code} ${frame.error.message || ''}`));
        return;
      }
      if (frame.msg_type === 'candles') {
        const tag = frame.echo_req?.passthrough?.tf;
        const candles = (frame.candles || []).map((c) => ({
          epochSeconds: Number(c.epoch),
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close),
        }));
        if (tag === 'M5') market.m5 = candles;
        if (tag === 'M15') market.m15 = candles;
      }
      if (frame.msg_type === 'tick' && frame.tick?.quote) {
        const t = frame.tick;
        market.quote = {
          price: Number(t.quote),
          bid: t.bid !== undefined ? Number(t.bid) : null,
          ask: t.ask !== undefined ? Number(t.ask) : null,
          epochSeconds: Number(t.epoch),
        };
      }
      finish();
    });

    socket.on('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`Réseau : ${error.message}`));
    });
  });
}

/* ------------------------------------------------------------------ état */

function loadState() {
  if (!existsSync(STATE_FILE)) return { alerted: {} };
  try {
    return JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return { alerted: {} };
  }
}

function saveState(state) {
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function loadSubscriptions() {
  if (!existsSync(SUBSCRIPTIONS_FILE)) return [];
  try {
    const parsed = JSON.parse(readFileSync(SUBSCRIPTIONS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (error) {
    console.error(`Abonnements illisibles : ${error.message}`);
    return [];
  }
}

/* ------------------------------------------------------------------ push */

function configurePush() {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || 'mailto:alertes@goldsniperpro.local';
  if (!publicKey || !privateKey) return false;
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return true;
}

function formatNumber(value) {
  return value == null ? '—' : value.toFixed(2).replace('.', ',');
}

async function sendPush(subscriptions, signal) {
  const levels = signal.levels;
  const payload = JSON.stringify({
    title: `XAUUSD ${signal.direction} · ${signal.mode.label}`,
    body: levels
      ? `Entrée ${formatNumber(levels.entryLow)}–${formatNumber(levels.entryHigh)} · SL ${formatNumber(levels.stopLoss)} · TP1 ${formatNumber(levels.tp1)} · score ${signal.score}/100`
      : `Score ${signal.score}/100`,
    tag: `gsp-${signal.mode.key}-${signal.direction}`,
    url: './',
  });

  let sent = 0;
  for (const subscription of subscriptions) {
    try {
      await webpush.sendNotification(subscription, payload, { TTL: 900, urgency: 'high' });
      sent += 1;
    } catch (error) {
      console.error(`Envoi refusé (${error.statusCode || '?'}) : ${error.body || error.message}`);
    }
  }
  return sent;
}

/* ------------------------------------------------------------------ main */

async function sendTestPush(subscriptions) {
  const payload = JSON.stringify({
    title: 'XAUUSD SELL · test',
    body: 'Si tu lis ceci, les alertes 24/7 fonctionnent, même écran verrouillé.',
    tag: 'gsp-test',
    url: './',
  });
  let sent = 0;
  for (const subscription of subscriptions) {
    try {
      const response = await webpush.sendNotification(subscription, payload, { TTL: 900, urgency: 'high' });
      console.log(`Test accepté par le service push (HTTP ${response.statusCode}).`);
      sent += 1;
    } catch (error) {
      console.error(`Test refusé (${error.statusCode || '?'}) : ${error.body || error.message}`);
    }
  }
  return sent;
}

/** Calendrier économique : les annonces USD à fort impact bloquent les alertes. */
async function fetchHighImpactEvents(nowSeconds, windowMinutes = 30) {
  const url = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { 'User-Agent': 'GoldSniperPro/1.0' } });
    if (!response.ok) return [];
    const events = await response.json();
    const window = windowMinutes * 60;
    return events
      .filter((event) => event.country === 'USD' && event.impact === 'High')
      .map((event) => ({ title: event.title, at: Math.floor(new Date(event.date).getTime() / 1000) }))
      .filter((event) => Number.isFinite(event.at) && Math.abs(event.at - nowSeconds) <= window);
  } catch (error) {
    console.log(`Calendrier indisponible (${error.message}) : on continue sans filtre.`);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const now = Math.floor(Date.now() / 1000);
  console.log(`Analyse du ${new Date(now * 1000).toISOString()}`);

  if (process.env.SEND_TEST === 'true') {
    const subscriptions = loadSubscriptions();
    console.log(`${subscriptions.length} abonnement(s) trouvé(s).`);
    if (!subscriptions.length) {
      console.log('Aucun abonnement : le secret PUSH_SUBSCRIPTION est absent ou vide.');
      return;
    }
    if (!configurePush()) {
      console.log('Clé privée VAPID absente : le secret VAPID_PRIVATE_KEY est manquant.');
      return;
    }
    const sent = await sendTestPush(subscriptions);
    console.log(sent ? `Test envoyé à ${sent} appareil(s).` : 'Aucun envoi réussi.');
    return;
  }

  const market = await fetchMarket();
  const quoteAge = now - market.quote.epochSeconds;
  console.log(
    `Bougies : ${market.m5.length} M5, ${market.m15.length} M15 · ` +
      `prix ${market.quote.price} · spread ${formatNumber((market.quote.ask ?? 0) - (market.quote.bid ?? 0))} · ` +
      `cotation vieille de ${quoteAge} s`,
  );

  const newsWindow = await fetchHighImpactEvents(now);
  if (newsWindow.length) {
    console.log(`Annonce USD à fort impact : ${newsWindow.map((e) => e.title).join(', ')} — alertes suspendues.`);
  }

  const state = loadState();
  const alerts = [];

  for (const modeKey of MODES) {
    const prepared = prepareInputs(modeKey, market.m5, market.m15, now);
    const snapshot = analyze({
      modeKey,
      entryCandles: prepared.entry,
      confirmCandles: prepared.confirm,
      contextCandles: prepared.context,
      bid: market.quote.bid,
      ask: market.quote.ask,
      nowEpochSeconds: now,
      quoteAgeSeconds: quoteAge,
      capitalUsd: Number(process.env.CAPITAL_USD || 50),
      riskPercent: Number(process.env.RISK_PERCENT || 0.5),
    });

    console.log(
      `${modeKey} : ${snapshot.direction} / ${snapshot.state} / score ${snapshot.score}` +
        (snapshot.reasons.length ? ` — ${snapshot.reasons[0]}` : ''),
    );

    // Un signal confirmé sans plan complet n'est pas actionnable : on n'alerte pas.
    if (snapshot.state !== 'CONFIRMÉ' || !snapshot.levels) continue;

    // Même règle que l'app : la session asiatique concentre les fausses cassures sur XAUUSD.
    if (sessionOf(snapshot.triggerCandleEpoch) === SESSIONS.ASIE) {
      console.log(`${modeKey} : confirmé mais session asiatique ignorée.`);
      continue;
    }

    if (newsWindow.length) {
      console.log(`${modeKey} : confirmé mais annonce USD en cours, alerte retenue.`);
      continue;
    }

    const key = `${modeKey}-${snapshot.triggerCandleEpoch}`;
    if (state.alerted[key]) {
      console.log(`${modeKey} : déjà alerté pour cette bougie.`);
      continue;
    }
    state.alerted[key] = new Date().toISOString();
    alerts.push({ snapshot, key });
  }

  // On ne garde que les 200 dernières clés pour ne pas gonfler le fichier.
  const keys = Object.keys(state.alerted);
  if (keys.length > 200) {
    for (const key of keys.slice(0, keys.length - 200)) delete state.alerted[key];
  }
  saveState(state);

  if (!alerts.length) {
    console.log('Aucun signal confirmé : rien à envoyer.');
    return;
  }

  const subscriptions = loadSubscriptions();
  if (!subscriptions.length) {
    console.log('Aucun abonnement enregistré : signal détecté mais personne à prévenir.');
    return;
  }
  if (!configurePush()) {
    console.log('Clés VAPID absentes : envoi impossible.');
    return;
  }

  for (const alert of alerts) {
    const sent = await sendPush(subscriptions, alert.snapshot);
    console.log(`Push envoyé à ${sent} appareil(s) pour ${alert.key}.`);
  }
}

main().catch((error) => {
  console.error(`Échec : ${error.message}`);
  process.exitCode = 1;
});
