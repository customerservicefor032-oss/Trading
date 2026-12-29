/**
 * Surveillance XAUUSD 24/7, exécutée gratuitement par GitHub Actions.
 *
 * Elle fait exactement ce que fait l'app : même moteur (trend_pullback.js),
 * mêmes seuils, mêmes minimums par bloc, mêmes vetos, mêmes sessions DST.
 * Seule différence : elle tourne sur un serveur, donc elle alerte même
 * téléphone verrouillé et app fermée.
 */

import { WebSocket } from 'ws';
import webpush from 'web-push';
import { nyDayKey } from '../GoldSniperPro_Web/js/session.js';
import { decidePush, dayState, marketReady, pushKey, pushPayload, registerPush, robotLimit, trackedTrade } from './decide.mjs';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SYMBOL = 'frxXAUUSD';
const ENDPOINT = 'wss://api.derivws.com/trading/v1/options/ws/public';
const STATE_FILE = new URL('./state.json', import.meta.url);
const SUBSCRIPTIONS_FILE = new URL('./subscriptions.json', import.meta.url);

const MAX_OPEN = 1;
const MAX_DAILY_LOSSES = 2;
const MAX_DAILY_SIGNALS = 2;

/* ------------------------------------------------------------------ Deriv */

const TIMEFRAMES = [
  { tag: 'M5', granularity: 300 },
  { tag: 'M15', granularity: 900 },
  { tag: 'H1', granularity: 3600 },
  { tag: 'H4', granularity: 14400 },
];
const MAX_HISTORY_PAGES = 6;

function mergeCandles(previous, batch) {
  const byEpoch = new Map();
  for (const c of previous) byEpoch.set(c.epochSeconds, c);
  for (const c of batch) byEpoch.set(c.epochSeconds, c);
  return [...byEpoch.values()].sort((a, b) => a.epochSeconds - b.epochSeconds);
}

function fetchMarket(timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(ENDPOINT);
    const market = { m5: [], m15: [], h1: [], h4: [], quote: null };
    const cles = { M5: 'm5', M15: 'm15', H1: 'h1', H4: 'h4' };
    const pages = { M5: 0, M15: 0, H1: 0, H4: 0 };
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error('Délai dépassé : le flux Deriv ne répond pas.'));
    }, timeoutMs);

    const finish = () => {
      if (marketReady(market)) {
        clearTimeout(timer);
        try {
          socket.close();
        } catch {
          /* déjà fermé */
        }
        resolve(market);
      }
    };

    socket.on('open', () => {
      for (const { tag, granularity } of TIMEFRAMES) {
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
        const key = cles[tag];
        if (!key) return;
        const batch = (frame.candles || []).map((c) => ({
          epochSeconds: Number(c.epoch),
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close),
        }));
        const previous = market[key] || [];
        const merged = mergeCandles(previous, batch);
        market[key] = merged;

        const besoin = TIMEFRAMES.find((t) => t.tag === tag);
        const older = batch.length > 0
          && merged[0].epochSeconds < (previous[0]?.epochSeconds ?? Infinity);
        if (besoin && merged.length < 1000 && older && (pages[tag] || 0) < MAX_HISTORY_PAGES) {
          pages[tag] = (pages[tag] || 0) + 1;
          socket.send(
            JSON.stringify({
              ticks_history: SYMBOL,
              granularity: besoin.granularity,
              style: 'candles',
              count: 1000,
              end: merged[0].epochSeconds - 1,
              passthrough: { tf: tag },
            }),
          );
        }
      }
      if (frame.msg_type === 'tick' && frame.tick?.quote) {
        const t = frame.tick;
        market.quote = {
          price: Number(t.quote),
          bid: t.bid !== undefined ? Number(t.bid) : null,
          ask: t.ask !== undefined ? Number(t.ask) : null,
          epochSeconds: Number(t.epoch),
          spread: t.bid !== undefined && t.ask !== undefined ? Number(t.ask) - Number(t.bid) : null,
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
  const empty = { alerted: {}, open: {}, closed: [], day: null };
  if (!existsSync(STATE_FILE)) return empty;
  try {
    const parsed = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
    return {
      ...empty,
      ...parsed,
      open: parsed.open || {},
      closed: parsed.closed || [],
    };
  } catch {
    return empty;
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

async function sendPayload(subscriptions, payload, options = { TTL: 900, urgency: 'high' }) {
  let sent = 0;
  for (const subscription of subscriptions) {
    try {
      await webpush.sendNotification(subscription, payload, options);
      sent += 1;
    } catch (error) {
      console.error(`Envoi refusé (${error.statusCode || '?'}) : ${error.body || error.message}`);
    }
  }
  return sent;
}

/* --------------------------------------------------- suivi des signaux ouverts */

/**
 * Avance chaque signal ouvert sur les bougies clôturées, avec les règles de la
 * carte : clôture au-delà du SL = perte, TP1 touché = gain, expiration après
 * le nombre de bougies du plan.
 */
export function trackOpen(state, m5, nowSeconds, expiryCandles = 6) {
  const events = [];
  for (const [key, trade] of Object.entries(state.open)) {
    for (const candle of m5) {
      if (candle.epochSeconds <= trade.cursor || candle.epochSeconds + 300 > nowSeconds) continue;
      trade.cursor = candle.epochSeconds;
      trade.candles = (trade.candles || 0) + 1;
      const buy = trade.direction === 'BUY';
      if (buy ? candle.close < trade.stop : candle.close > trade.stop) {
        trade.status = 'loss';
        trade.closedAt = candle.epochSeconds;
        break;
      }
      if (buy ? candle.high >= trade.tp1 : candle.low <= trade.tp1) {
        trade.status = 'win';
        trade.closedAt = candle.epochSeconds;
        break;
      }
      if (trade.candles >= expiryCandles) {
        trade.status = 'timeout';
        trade.closedAt = candle.epochSeconds;
        break;
      }
    }
    if (!trade.status || trade.status === 'open') continue;
    events.push(trade);
    delete state.open[key];
    state.closed = [
      {
        engine: 'TREND_PULLBACK',
        status: trade.status,
        at: trade.closedAt,
        mode: trade.mode,
        direction: trade.direction,
      },
      ...state.closed,
    ].slice(0, 100);
  }
  return events;
}

async function sendEventPush(subscriptions, trade) {
  const win = trade.status === 'win';
  const loss = trade.status === 'loss';
  const label = win ? 'TP1 touché' : loss ? 'Stop touché' : 'Expiré sans suite';
  const result = win ? '+1,0 R' : loss ? '−1,0 R' : '0 R';
  const payload = JSON.stringify({
    title: `${label} · XAUUSD ${trade.direction} · ${result}`,
    body: `Entrée ${formatNumber(trade.entry)} · SL ${formatNumber(trade.stop)} · TP1 ${formatNumber(trade.tp1)}`,
    tag: `gsp-follow-${trade.direction}`,
    url: './',
  });
  return sendPayload(subscriptions, payload, { TTL: 3600, urgency: 'high' });
}

/* ------------------------------------------------------------------ main */

async function sendTestPush(subscriptions) {
  const payload = JSON.stringify({
    title: 'GoldSniperPro · test',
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

function settingsFromEnv() {
  return {
    capital: process.env.CAPITAL_USD ? Number(process.env.CAPITAL_USD) : 200,
    accountType: process.env.ACCOUNT_TYPE || 'cent',
    lot: 0.01,
  };
}

/** Un passage complet : données, suivi, décision du moteur unique, alerte. */
async function runCycle() {
  const now = Math.floor(Date.now() / 1000);
  console.log(`Analyse du ${new Date(now * 1000).toISOString()}`);

  const market = await fetchMarket();
  const quoteAge = now - market.quote.epochSeconds;
  console.log(
    `Bougies : ${market.m5.length} M5, ${market.m15.length} M15, ${market.h1.length} H1, ${market.h4.length} H4 · ` +
      `prix ${market.quote.price} · cotation vieille de ${quoteAge} s`,
  );

  const newsWindow = await fetchHighImpactEvents(now);
  if (newsWindow.length) {
    console.log(`Annonce USD à fort impact : ${newsWindow.map((e) => e.title).join(', ')} — alertes suspendues.`);
  }

  const state = loadState();
  const subscriptions = loadSubscriptions();
  const pushReady = subscriptions.length > 0 && configurePush();

  const events = trackOpen(state, market.m5, now);
  if (events.length) {
    saveState(state);
    for (const trade of events) {
      console.log(`Suivi : ${trade.direction} → ${trade.status}.`);
      if (pushReady) await sendEventPush(subscriptions, trade);
    }
  }

  /* Compteur R du robot sur ses propres push résolus : il ne lit pas le journal
     du téléphone, ses limites et celles de l'app peuvent donc différer. */
  const limite = robotLimit(state, now);
  console.log(`Compteur R du robot : jour ${limite.dayR} R · semaine ${limite.weekR} R.`);
  if (limite.veto) {
    console.log(`${limite.text} : aucun push.`);
    saveState(state);
    return;
  }

  const today = nyDayKey(now);
  const lossesToday = state.closed.filter((c) => c.status === 'loss' && nyDayKey(c.at) === today).length;
  const openCount = Object.keys(state.open).length;
  if (lossesToday >= MAX_DAILY_LOSSES) {
    console.log(`${lossesToday} pertes aujourd'hui : alertes coupées jusqu'à demain.`);
    saveState(state);
    return;
  }
  if (openCount >= MAX_OPEN) {
    console.log(`${openCount} position(s) en cours : pas de nouvelle alerte.`);
    saveState(state);
    return;
  }

  /* Compteur persistant : les push réellement envoyés aujourd'hui. Remis à zéro à
     minuit New York, pas au nombre de signaux détectés ni aux trades suivis. */
  const jour = dayState(state, now);
  const signauxJour = jour.sent.length;
  const { tp, ok, reason } = decidePush({
    market,
    now,
    settings: settingsFromEnv(),
    signalsToday: signauxJour,
    dailyLossReached: lossesToday >= MAX_DAILY_LOSSES,
    news: {
      known: newsWindow.length === 0,
      blackout: newsWindow.length > 0,
      text: newsWindow.length ? newsWindow.map((e) => e.title).join(', ') : '',
    },
  });

  console.log(
    `Moteur TREND_PULLBACK : ${tp.state} · score ${tp.scoreTotal}/100` +
      (tp.direction ? ` · ${tp.direction}` : '') +
      (reason ? ` · refus ${reason}` : ''),
  );

  if (!ok) {
    console.log('Aucune alerte : le moteur ne valide pas de signal.');
    saveState(state);
    return;
  }

  const key = pushKey(tp, market);
  const enregistre = registerPush(state, key, now);
  if (!enregistre.ok) {
    const motif = enregistre.reason === 'DOUBLON'
      ? 'même signal déjà envoyé (sens + zone + heure identiques)'
      : `${enregistre.day.sent.length} signaux déjà envoyés aujourd'hui (plafond ${MAX_DAILY_SIGNALS})`;
    console.log(`Alerte retenue : ${motif}.`);
    saveState(state);
    return;
  }
  state.day = enregistre.day;
  state.alerted[key] = new Date().toISOString();
  state.open[key] = trackedTrade(tp, market);
  const keys = Object.keys(state.alerted);
  if (keys.length > 200) {
    for (const old of keys.slice(0, keys.length - 200)) delete state.alerted[old];
  }
  saveState(state);

  if (!pushReady) {
    console.log('Signal validé mais aucun abonnement ou clés VAPID absentes.');
    return;
  }

  const sent = await sendPayload(subscriptions, pushPayload(tp));
  console.log(`Push envoyé à ${sent} appareil(s) pour ${key}.`);
}

async function sendTest() {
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
}

/** Attente jusqu'à la prochaine frontière de bougie, pour analyser juste après la clôture. */
function waitUntilNextBoundary(cycleSeconds) {
  const step = cycleSeconds * 1000;
  const target = Math.ceil((Date.now() + 3000) / step) * step;
  return Math.max(2000, target - Date.now());
}

/**
 * Le cron GitHub n'est pas ponctuel : un passage isolé peut être espacé de plusieurs heures.
 * En mode boucle, un seul démarrage couvre une longue plage en réanalysant à chaque bougie.
 */
async function main() {
  if (process.env.SEND_TEST === 'true') {
    await sendTest();
    return;
  }

  const loopMinutes = Number(process.env.LOOP_MINUTES || 0);
  const cycleSeconds = Number(process.env.CYCLE_SECONDS || 300);

  if (!loopMinutes) {
    await runCycle();
    return;
  }

  const deadline = Date.now() + loopMinutes * 60000;
  let cycle = 0;
  while (Date.now() < deadline) {
    cycle += 1;
    console.log(`--- cycle ${cycle} ---`);
    try {
      await runCycle();
    } catch (error) {
      if (/MarketIsClosed|presently closed/i.test(error.message)) {
        console.log(`Marché fermé : ${error.message} — arrêt de la boucle, rien à surveiller.`);
        break;
      }
      console.error(`Cycle ${cycle} en échec : ${error.message}`);
    }
    const wait = waitUntilNextBoundary(cycleSeconds);
    if (Date.now() + wait > deadline) break;
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  console.log(`Boucle terminée après ${cycle} cycle(s).`);
}

export { loadState };

const launchedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (launchedDirectly) {
  main().catch((error) => {
    if (/MarketIsClosed|presently closed/i.test(error.message)) {
      console.log(`Marché fermé : ${error.message} — passage terminé sans erreur.`);
      return;
    }
    console.error(`Échec : ${error.message}`);
    process.exitCode = 1;
  });
}
