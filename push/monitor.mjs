/**
 * Surveillance XAUUSD 24/7, exécutée gratuitement par GitHub Actions.
 *
 * Elle fait exactement ce que fait l'app : même moteur, mêmes seuils, mêmes refus.
 * Seule différence : elle tourne sur un serveur, donc elle alerte même téléphone verrouillé.
 */

import { WebSocket } from 'ws';
import webpush from 'web-push';
import { analyze, prepareInputs } from '../GoldSniperPro_Web/js/analysis.js';
import { evaluate, DEFAULT_SETTINGS } from '../GoldSniperPro_Web/js/engine.js';
import { isNewYorkSession, nyDayKey } from '../GoldSniperPro_Web/js/session.js';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SYMBOL = 'frxXAUUSD';
const ENDPOINT = 'wss://api.derivws.com/trading/v1/options/ws/public';
const STATE_FILE = new URL('./state.json', import.meta.url);
const SUBSCRIPTIONS_FILE = new URL('./subscriptions.json', import.meta.url);

const MODES = ['M5_SCALPING', 'M15_SCALPING'];
const HORIZON_CANDLES = 12;
const MAX_OPEN = 1;
const MAX_DAILY_LOSSES = 2;
/* Potentiels « entrée possible avec risque » : notifiés par défaut, une fois
   par quart d'heure et par sens. NOTIFY_RISKY=false coupe la fonction. */
const NOTIFY_RISKY = (process.env.NOTIFY_RISKY ?? 'true') !== 'false';
const SESSION_MODE = process.env.SESSION_MODE || 'ALL';
/* La doctrine MT5 confirme a chaque bougie d'une tendance : sans delai, le
   robot enverrait un signal toutes les 5 minutes. Un envoi par sens et par
   demi-heure suffit a prevenir d'une entree. */
const CONFIRM_COOLDOWN_SECONDS = Number(process.env.CONFIRM_COOLDOWN_SECONDS || 1800);
const RISKY_COOLDOWN_SECONDS = Number(process.env.RISKY_COOLDOWN_SECONDS || 900);
/* Le moteur exige 201 bougies M5 (EMA200 + 1) : une seule page Deriv ne rend
   que les bougies de la session en cours, il faut remonter le temps. */
const REQUIRED_CANDLES = { M5: 260, M15: 120 };
const MAX_HISTORY_PAGES = 4;

/* ------------------------------------------------------------------ Deriv */

function mergeCandles(previous, batch) {
  const byEpoch = new Map();
  for (const c of previous) byEpoch.set(c.epochSeconds, c);
  for (const c of batch) byEpoch.set(c.epochSeconds, c);
  return [...byEpoch.values()].sort((a, b) => a.epochSeconds - b.epochSeconds);
}

function fetchMarket(timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(ENDPOINT);
    const market = { m5: null, m15: null, quote: null };
    const pages = { M5: 0, M15: 0 };
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error('Délai dépassé : le flux Deriv ne répond pas.'));
    }, timeoutMs);

    const finish = () => {
      if (!market.m5 || !market.m15 || !market.quote) return;
      if (market.m5.length < REQUIRED_CANDLES.M5 || market.m15.length < REQUIRED_CANDLES.M15) return;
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
        const batch = (frame.candles || []).map((c) => ({
          epochSeconds: Number(c.epoch),
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close),
        }));
        const previous = (tag === 'M5' ? market.m5 : market.m15) || [];
        const merged = mergeCandles(previous, batch);
        if (tag === 'M5') market.m5 = merged;
        if (tag === 'M15') market.m15 = merged;

        const needed = REQUIRED_CANDLES[tag] || 0;
        const older = batch.length > 0
          && merged[0].epochSeconds < (previous[0]?.epochSeconds ?? Infinity);
        if (needed && merged.length < needed && older && (pages[tag] || 0) < MAX_HISTORY_PAGES) {
          pages[tag] = (pages[tag] || 0) + 1;
          socket.send(
            JSON.stringify({
              ticks_history: SYMBOL,
              granularity: frame.echo_req.granularity,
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
  const empty = { alerted: {}, risky: {}, open: {}, closed: [] };
  if (!existsSync(STATE_FILE)) return empty;
  try {
    const parsed = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
    return {
      ...empty,
      ...parsed,
      open: parsed.open || {},
      risky: parsed.risky || {},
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

/** Clé de déduplication : un envoi par mode, par sens et par quart d'heure. */
export function riskyKeyFor(snapshot, cooldownSeconds = RISKY_COOLDOWN_SECONDS) {
  const mode = snapshot.mode && snapshot.mode.key ? snapshot.mode.key : '?';
  return `${mode}-${snapshot.direction}-${Math.floor(snapshot.triggerCandleEpoch / cooldownSeconds)}`;
}

/** Message du potentiel : niveaux complets, mention explicite « non confirmé ». */
export function riskyPayload(snapshot) {
  const levels = snapshot.potentialLevels || {};
  return JSON.stringify({
    title: `XAUUSD ${snapshot.direction} potentiel · entrée possible avec risque`,
    body:
      `Entrée ${formatNumber(levels.entry)} · SL ${formatNumber(levels.stopLoss)} · ` +
      `TP1 ${formatNumber(levels.tp1)} · TP2 ${formatNumber(levels.tp2)} · TP3 ${formatNumber(levels.tp3)} · ` +
      `score ${snapshot.score} · non confirmé`,
    tag: `gsp-risky-${snapshot.mode.key}-${snapshot.direction}`,
    url: './',
  });
}

/** Envoie le potentiel à chaque abonnement. Aucun lot, aucun suivi. */
async function sendRiskyPush(subscriptions, snapshot) {
  const payload = riskyPayload(snapshot);
  let sent = 0;
  for (const subscription of subscriptions) {
    try {
      await webpush.sendNotification(subscription, payload, { TTL: 900, urgency: 'default' });
      sent += 1;
    } catch (error) {
      console.error(`Envoi potentiel refusé (${error.statusCode || '?'}) : ${error.body || error.message}`);
    }
  }
  return sent;
}

/* --------------------------------------------------- suivi des signaux ouverts */

/** Avance chaque signal ouvert sur les bougies clôturées : TP1, stop ou expiration. */
function trackOpen(state, m5, nowSeconds) {
  const events = [];
  for (const [key, trade] of Object.entries(state.open)) {
    for (const candle of m5) {
      if (candle.epochSeconds <= trade.cursor || candle.epochSeconds + 300 > nowSeconds) continue;
      trade.cursor = candle.epochSeconds;
      trade.candles = (trade.candles || 0) + 1;
      const buy = trade.direction === 'BUY';
      if (buy ? candle.low <= trade.stop : candle.high >= trade.stop) {
        trade.status = 'loss';
        trade.closedAt = candle.epochSeconds;
        break;
      }
      if (buy ? candle.high >= trade.tp1 : candle.low <= trade.tp1) {
        trade.status = 'win';
        trade.closedAt = candle.epochSeconds;
        break;
      }
      if (trade.candles >= HORIZON_CANDLES) {
        trade.status = 'timeout';
        trade.closedAt = candle.epochSeconds;
        break;
      }
    }
    if (!trade.status || trade.status === 'open') continue;
    events.push(trade);
    delete state.open[key];
    state.closed = [
      { status: trade.status, at: trade.closedAt, mode: trade.mode, direction: trade.direction },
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
    title: `${label} · XAUUSD ${trade.mode} · ${result}`,
    body: `Entrée ${formatNumber(trade.entry)} · SL ${formatNumber(trade.stop)} · TP1 ${formatNumber(trade.tp1)}`,
    tag: `gsp-follow-${trade.mode}-${trade.direction}`,
    url: './',
  });
  let sent = 0;
  for (const subscription of subscriptions) {
    try {
      await webpush.sendNotification(subscription, payload, { TTL: 3600, urgency: 'high' });
      sent += 1;
    } catch (error) {
      console.error(`Suivi refusé (${error.statusCode || '?'}) : ${error.body || error.message}`);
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

/** Un passage complet : données, suivi, filtres, alertes. */
async function runCycle() {
  const now = Math.floor(Date.now() / 1000);
  console.log(`Analyse du ${new Date(now * 1000).toISOString()}`);

  const market = await fetchMarket();
  const quoteAge = now - market.quote.epochSeconds;
  /* Sans cette decision, analyze() ne voit ni signal ni potentiel :
     il renvoyait ATTENDRE en silence depuis le refactor du moteur. */
  const decision = evaluate({
    symbol: SYMBOL,
    m5: market.m5,
    m15: market.m15,
    quote: market.quote,
    now,
    settings: {
      ...DEFAULT_SETTINGS,
      capital: process.env.CAPITAL_USD ? Number(process.env.CAPITAL_USD) : DEFAULT_SETTINGS.capital,
      riskPercent: process.env.RISK_PERCENT ? Number(process.env.RISK_PERCENT) : DEFAULT_SETTINGS.riskPercent,
      accountType: process.env.ACCOUNT_TYPE || DEFAULT_SETTINGS.accountType,
    },
  });
  console.log(
    `Bougies : ${market.m5.length} M5, ${market.m15.length} M15 · ` +
      `prix ${market.quote.price} · spread ${formatNumber((market.quote.ask ?? 0) - (market.quote.bid ?? 0))} · ` +
      `cotation vieille de ${quoteAge} s · moteur ${decision.type === 'signal' ? 'SIGNAL' : 'refus ' + decision.code}`,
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
      console.log(`Suivi : ${trade.mode} ${trade.direction} → ${trade.status}.`);
      if (pushReady) await sendEventPush(subscriptions, trade);
    }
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

  const alerts = [];
  const riskyAlerts = [];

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
      capitalUsd: process.env.CAPITAL_USD ? Number(process.env.CAPITAL_USD) : DEFAULT_SETTINGS.capital,
      riskPercent: process.env.RISK_PERCENT ? Number(process.env.RISK_PERCENT) : DEFAULT_SETTINGS.riskPercent,
      decision,
    });

    console.log(
      `${modeKey} : ${snapshot.direction} / ${snapshot.state} / score ${snapshot.score}` +
        (snapshot.reasons.length ? ` — ${snapshot.reasons[0]}` : ''),
    );

    /* Potentiel : rien n'est ouvert, rien n'est suivi, mais l'entrée risquée peut
       être annoncée avec ses niveaux. Les « ne pas entrer » restent muets. */
    if (snapshot.state === 'POTENTIEL' && snapshot.potentialTier === 'risky' && snapshot.potentialLevels) {
      if (!NOTIFY_RISKY) continue;
      if (newsWindow.length) {
        console.log(`${modeKey} : potentiel risqué mais annonce USD en cours, alerte retenue.`);
        continue;
      }
      const riskyKey = riskyKeyFor(snapshot);
      if (state.risky[riskyKey]) {
        console.log(`${modeKey} : potentiel risqué déjà notifié sur ce quart d'heure.`);
        continue;
      }
      state.risky[riskyKey] = new Date().toISOString();
      riskyAlerts.push({ snapshot, key: riskyKey });
      continue;
    }

    // Un signal confirmé sans plan complet n'est pas actionnable : on n'alerte pas.
    if (snapshot.state !== 'CONFIRMÉ' || !snapshot.levels) continue;

    /* Session pilotee par SESSION_MODE, meme reglage que le moteur : ALL par
       defaut, comme l'indicateur MT5 (InpNyOnly=false). */
    if (SESSION_MODE === 'NY_ONLY' && !isNewYorkSession(snapshot.triggerCandleEpoch)) {
      console.log(`${modeKey} : confirmé hors session de New York, alerte ignorée.`);
      continue;
    }

    if (newsWindow.length) {
      console.log(`${modeKey} : confirmé mais annonce USD en cours, alerte retenue.`);
      continue;
    }

    const cooldownKey = `${modeKey}-${snapshot.direction}`;
    const lastSameSide = (state.confirmedAt && state.confirmedAt[cooldownKey]) || 0;
    if (now - lastSameSide < CONFIRM_COOLDOWN_SECONDS) {
      console.log(
        `${modeKey} : ${snapshot.direction} deja alerte il y a moins de ` +
          `${Math.round(CONFIRM_COOLDOWN_SECONDS / 60)} min, envoi retenu.`,
      );
      continue;
    }
    state.confirmedAt = { ...(state.confirmedAt || {}), [cooldownKey]: now };

    const key = `${modeKey}-${snapshot.triggerCandleEpoch}`;
    if (state.alerted[key]) {
      console.log(`${modeKey} : déjà alerté pour cette bougie.`);
      continue;
    }
    state.alerted[key] = new Date().toISOString();
    const levels = snapshot.levels;
    state.open[key] = {
      mode: snapshot.mode.label,
      direction: snapshot.direction,
      entry: (levels.entryLow + levels.entryHigh) / 2,
      stop: levels.stopLoss,
      tp1: levels.tp1,
      cursor: snapshot.triggerCandleEpoch,
      candles: 0,
      status: 'open',
    };
    alerts.push({ snapshot, key });
  }

  // On ne garde que les 200 dernières clés pour ne pas gonfler le fichier.
  const keys = Object.keys(state.alerted);
  if (keys.length > 200) {
    for (const key of keys.slice(0, keys.length - 200)) delete state.alerted[key];
  }
  const riskyKeys = Object.keys(state.risky);
  if (riskyKeys.length > 200) {
    for (const key of riskyKeys.slice(0, riskyKeys.length - 200)) delete state.risky[key];
  }
  saveState(state);

  if (!alerts.length && !riskyAlerts.length) {
    console.log('Aucun signal confirmé ni potentiel risqué : rien à envoyer.');
    return;
  }

  if (!pushReady) {
    console.log('Aucun abonnement ou clés VAPID absentes : signal détecté mais personne à prévenir.');
    return;
  }

  for (const alert of alerts) {
    const sent = await sendPush(subscriptions, alert.snapshot);
    console.log(`Push envoyé à ${sent} appareil(s) pour ${alert.key}.`);
  }

  for (const alert of riskyAlerts) {
    const sent = await sendRiskyPush(subscriptions, alert.snapshot);
    console.log(`Potentiel risqué notifié à ${sent} appareil(s) pour ${alert.key}.`);
  }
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

export { trackOpen, loadState };
