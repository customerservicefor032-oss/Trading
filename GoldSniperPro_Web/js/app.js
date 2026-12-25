import { trailingStop } from './trailing.js';
import { DerivClient, GOLD_SYMBOL } from './deriv.js';
import { DEFAULT_SETTINGS, REFUSAL_LABELS, ema, evaluate, fmt } from './engine.js';
import { blackoutAt, formatCountdown, stampMada, upcomingEvents } from './news.js';
import { divergenceFor, manageSignal, replay } from './stats.js';
import { SESSIONS, nyDayKey, nyLabel, sessionOf } from './session.js';
import { buildAlert, shouldAlert } from './alerts.js';
import {
  currentSubscription,
  subscribeToPush,
  SUBSCRIPTION_SECRET_URL,
} from './push.js';
import {
  DEFAULT_ANALYSIS_SETTINGS,
  analyze,
  aggregate,
  formatNumber,
  MODES,
  prepareInputs,
  stamp,
} from './analysis.js';

const VERSION = '3.0.4 (web)';
const STORAGE = { settings: 'gsp.settings.v2', journal: 'gsp.journal.v2', tracking: 'gsp.tracking.v2' };

const state = {
  tab: 'accueil',
  watch: false,
  conn: 'IDLE',
  connDetail: '',
  quote: null,
  quoteAt: 0,
  m5: [],
  m15: [],
  symbols: [],
  decision: null,
  analysis: {},
  mode: 'M15_SCALPING',
  chartTf: 300,
  chartView: { offset: 0, count: 90 },
  logs: [],
  journal: [],
  tracking: [],
  lastAlertKey: {},
  robotMutedDay: null,
  settings: {
    capital: 200,
    risk: 10,
    accountType: 'cent',
    contractSize: 1,
    notif: false,
    alertConfirmed: true,
    alertPotential: false,
    voice: false,
    sessionFilter: true,
    sessionMode: 'ALL',
    minScore: 0,
    newsWindow: 30,
    slippageUsd: 0.2,
    dailyStop: true,
    dailyMaxLosses: 2,
    maxOpenTrades: 1,
    alertFollowUp: true,
  },
  stats: { mode: 'M15_SCALPING', result: null, running: false, at: null },
};

const el = (id) => document.getElementById(id);
const now = () => Math.floor(Date.now() / 1000);
const nf = (value, digits = 2) => (value == null || Number.isNaN(value) ? '—' : Number(value).toFixed(digits).replace('.', ','));

let toastTimer = null;
function toast(message, kind = 'info') {
  const box = el('toast');
  if (!box) return;
  box.textContent = message;
  box.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    box.className = 'toast';
  }, 4200);
}

let audioContext = null;
function beep(kind = 'signal') {
  try {
    audioContext = audioContext || new (window.AudioContext || window.webkitAudioContext)();
    if (audioContext.state === 'suspended') audioContext.resume();
    const tones = kind === 'signal' ? [880, 1180] : [660];
    tones.forEach((frequency, index) => {
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, audioContext.currentTime + index * 0.18);
      gain.gain.exponentialRampToValueAtTime(0.25, audioContext.currentTime + index * 0.18 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + index * 0.18 + 0.16);
      oscillator.connect(gain).connect(audioContext.destination);
      oscillator.start(audioContext.currentTime + index * 0.18);
      oscillator.stop(audioContext.currentTime + index * 0.18 + 0.18);
    });
  } catch {
    /* audio indisponible */
  }
  // Sans interaction préalable, le navigateur bloque la vibration et log une erreur.
  if (navigator.vibrate && navigator.userActivation?.hasBeenActive) navigator.vibrate([120, 60, 120]);
}

function log(message) {
  state.logs.unshift(`${new Date().toLocaleTimeString('fr-FR')} · ${message}`);
  state.logs = state.logs.slice(0, 120);
  if (state.tab === 'diagno') render();
}

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE.settings) || 'null');
    if (saved) state.settings = { ...state.settings, ...saved };
    state.journal = JSON.parse(localStorage.getItem(STORAGE.journal) || '[]');
    state.tracking = JSON.parse(localStorage.getItem(STORAGE.tracking) || '[]');
    state.robotMutedDay = JSON.parse(localStorage.getItem('gsp.robot.muted') || 'null');
  } catch {
    /* stockage indisponible */
  }
}

function persist(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* quota ou navigation privée */
  }
}

/* ------------------------------------------------------------------ notifications */

function notifContext() {
  const ua = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  const hasApi = 'Notification' in window;
  const hasSw = 'serviceWorker' in navigator;
  const permission = hasApi ? Notification.permission : 'unsupported';
  return { isIOS, standalone, hasApi, hasSw, permission };
}

/** Pourquoi les notifications ne peuvent pas fonctionner, en clair. */
function notifBlocker(ctx) {
  if (!ctx.hasApi) {
    if (ctx.isIOS && !ctx.standalone) {
      return "Sur iPhone, Safari n'expose les notifications que si l'app est ajoutée à l'écran d'accueil (Partager → Sur l'écran d'accueil), iOS 16.4 minimum.";
    }
    return "Ce navigateur n'expose pas les notifications.";
  }
  if (ctx.permission === 'denied') {
    return 'Autorisation refusée. Réglages du navigateur (ou iOS : Réglages → Notifications → GoldSniper) puis recharge la page.';
  }
  return null;
}

async function showNotification(title, body, tag = 'gsp') {
  const ctx = notifContext();
  const blocker = notifBlocker(ctx);
  if (blocker) throw new Error(blocker);
  if (ctx.permission !== 'granted') throw new Error('Autorisation non accordée : appuie sur ACTIVER.');

  const options = {
    body,
    tag,
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    vibrate: [140, 70, 140],
    data: { url: './' },
  };

  if (ctx.hasSw) {
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((resolve) => setTimeout(() => resolve(null), 3000)),
    ]);
    if (registration) {
      await registration.showNotification(title, options);
      return;
    }
    log('Service worker inactif : repli sur le constructeur Notification.');
  }
  try {
    new Notification(title, options);
  } catch (error) {
    throw new Error(
      "Aucun canal de notification disponible. Recharge la page, puis réessaie depuis l'icône de l'écran d'accueil.",
    );
  }
}

async function ensurePermission() {
  const ctx = notifContext();
  const blocker = notifBlocker(ctx);
  if (blocker) throw new Error(blocker);
  if (ctx.permission === 'granted') return 'granted';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Autorisation refusée par l’utilisateur.');
  return permission;
}

async function enableNotifications() {
  try {
    await ensurePermission();
    state.settings.notif = true;
    persist(STORAGE.settings, state.settings);
    state.notifError = '';
    await showNotification('GoldSniperPro', 'Notifications activées.', 'gsp-on');
    toast('Notifications activées.', 'ok');
    log('Notifications activées.');
  } catch (error) {
    state.settings.notif = false;
    persist(STORAGE.settings, state.settings);
    state.notifError = error.message;
    toast(error.message, 'bad');
    log(`Notifications indisponibles : ${error.message}`);
  }
  render();
}

async function testNotification() {
  try {
    await ensurePermission();
    state.settings.notif = true;
    persist(STORAGE.settings, state.settings);
    await showNotification(
      'GoldSniperPro — test',
      `Alerte de test ${new Date().toLocaleTimeString('fr-FR')} : si tu vois ce message, les notifications fonctionnent.`,
      'gsp-test',
    );
    state.notifError = '';
    beep('test');
    toast('Notification de test envoyée. Si rien ne s’affiche, regarde la ligne « Raison » ci-dessous.', 'ok');
    log('Notification de test envoyée.');
  } catch (error) {
    state.notifError = error.message;
    beep('test');
    toast(error.message, 'bad');
    log(`Test de notification échoué : ${error.message}`);
  }
  render();
}

let speechUnlocked = false;

/** iOS n'autorise la parole qu'après un geste : on débloque au premier contact. */
function unlockSpeech() {
  if (speechUnlocked || !('speechSynthesis' in window)) return;
  speechUnlocked = true;
  try {
    const warmup = new SpeechSynthesisUtterance(' ');
    warmup.volume = 0;
    speechSynthesis.speak(warmup);
    speechSynthesis.resume();
  } catch {
    /* voix indisponible */
  }
}

function announce(text) {
  if (!('speechSynthesis' in window)) return;
  if (!state.settings.voice) return;
  try {
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'fr-FR';
    utterance.rate = 1;
    utterance.volume = 1;
    const french = speechSynthesis.getVoices().find((voice) => (voice.lang || '').toLowerCase().startsWith('fr'));
    if (french) utterance.voice = french;
    speechSynthesis.speak(utterance);
    setTimeout(() => speechSynthesis.resume(), 120);
  } catch (error) {
    log(`Voix : ${error.message}`);
  }
}

async function testAlert() {
  const demo = {
    direction: 'BUY',
    state: 'CONFIRMÉ',
    score: 78,
    mode: { key: 'demo', label: 'M5 SCALP (test)' },
    triggerCandleEpoch: now(),
    levels: { entryLow: 3648.1, entryHigh: 3648.9, stopLoss: 3642.1, tp1: 3655.1 },
  };
  const alert = buildAlert(demo);
  try {
    await showNotification(`TEST · ${alert.title}`, alert.body, 'gsp-test');
    toast('Notification de test envoyée.', 'ok');
  } catch (error) {
    toast(`Test impossible : ${error.message}`, 'bad');
  }
  announce(alert.voice);
}

function testVoice() {
  if (!('speechSynthesis' in window)) {
    toast('Ce navigateur ne fait pas de synthèse vocale.', 'bad');
    return;
  }
  state.settings.voice = true;
  persist(STORAGE.settings, state.settings);
  el('alert-voice').checked = true;
  el('voice').classList.add('on');
  unlockSpeech();
  announce('Test de voix GoldSniperPro. Achat confirmé. XAUUSD, M5. Entrée 3648. Stop 3642. Objectif 3655.');
  toast('Test vocal envoyé. Vérifie que le mode silencieux du téléphone est désactivé.', 'ok');
}

/* ---------------------------------------------------------------------- journal */

function addJournal(entry) {
  state.journal.unshift(entry);
  state.journal = state.journal.slice(0, 200);
  persist(STORAGE.journal, state.journal);
}

/* --------------------------------------------------------------------- alertes */

/* --------------------------------------------------- suivi du résultat des alertes */

const TRACK_HORIZON = 12;

/** Enregistre une alerte pour mesurer ce qu'elle devient : TP1, stop ou expiration. */
function trackStart(snapshot, alert) {
  const levels = snapshot.levels;
  const id = `${snapshot.mode.key}-${snapshot.triggerCandleEpoch}-${alert.direction}`;
  if (state.tracking.some((t) => t.id === id)) return;
  state.tracking.unshift({
    id,
    mode: snapshot.mode.label,
    direction: alert.direction,
    entry: (levels.entryLow + levels.entryHigh) / 2,
    stop: levels.stopLoss,
    tp1: levels.tp1,
    at: now(),
    trigger: snapshot.triggerCandleEpoch,
    cursor: snapshot.triggerCandleEpoch,
    candles: 0,
    status: 'open',
  });
  state.tracking = state.tracking.slice(0, 60);
  persist(STORAGE.tracking, state.tracking);
}

/** Avance le suivi sur les bougies clôturées depuis la dernière passe. */
function trackUpdate() {
  if (!state.tracking.length || !state.m5.length) return;
  const closedBefore = now() - 300;
  let changed = false;

  for (const trade of state.tracking) {
    if (trade.status !== 'open') continue;
    for (const candle of state.m5) {
      if (candle.epochSeconds <= trade.cursor || candle.epochSeconds > closedBefore) continue;
      trade.cursor = candle.epochSeconds;
      trade.candles += 1;
      const buy = trade.direction === 'BUY';
      // Stop prioritaire : si la bougie touche les deux, on retient la perte.
      if (buy ? candle.low <= trade.stop : candle.high >= trade.stop) {
        trade.status = 'loss';
        trade.closedAt = candle.epochSeconds;
        changed = true;
        notifyOutcome(trade);
        break;
      }
      if (buy ? candle.high >= trade.tp1 : candle.low <= trade.tp1) {
        trade.status = 'win';
        trade.closedAt = candle.epochSeconds;
        changed = true;
        notifyOutcome(trade);
        break;
      }
      if (trade.candles >= TRACK_HORIZON) {
        trade.status = 'timeout';
        trade.closedAt = candle.epochSeconds;
        changed = true;
        notifyOutcome(trade);
        break;
      }
    }
  }
  if (changed) persist(STORAGE.tracking, state.tracking);
}

/** Pertes du jour de trading courant, en heure de New York. */
function dailyLosses() {
  const today = nyDayKey(now());
  return state.tracking.filter((t) => t.status === 'loss' && t.closedAt && nyDayKey(t.closedAt) === today).length;
}

function openTrades() {
  return state.tracking.filter((t) => t.status === 'open').length;
}

function dailyBlocked() {
  if (!state.settings.dailyStop) return false;
  return dailyLosses() >= (state.settings.dailyMaxLosses ?? 2);
}

/** Prévient quand le signal se termine : objectif, stop ou expiration. */
function notifyOutcome(trade) {
  if (!state.settings.alertFollowUp) return;
  const win = trade.status === 'win';
  const loss = trade.status === 'loss';
  const label = win ? 'TP1 touché' : loss ? 'Stop touché' : 'Expiré sans suite';
  const result = win ? '+1,0 R' : loss ? '−1,0 R' : '0 R';
  const title = `${label} · XAUUSD ${trade.mode} · ${result}`;
  const body = `Entrée ${nf(trade.entry)} · SL ${nf(trade.stop)} · TP1 ${nf(trade.tp1)} · ${nyLabel(trade.closedAt)}`;
  toast(title, loss ? 'bad' : win ? 'ok' : 'info');
  if (state.settings.notif) {
    showNotification(title, body, `gsp-follow-${trade.id}`).catch(() => {});
  }
  if (state.settings.voice) {
    announce(win ? 'Objectif un atteint.' : loss ? 'Stop touché.' : 'Signal expiré.');
  }
  if (loss) beep('alert');
  else if (win) beep('signal');
}

function alertOn(snapshot) {
  if (!snapshot || snapshot.direction === 'NEUTRE') return;
  const key = `${snapshot.mode.key}|${snapshot.state}|${snapshot.direction}|${snapshot.triggerCandleEpoch}`;
  if (state.lastAlertKey[snapshot.mode.key] === key) return;
  state.lastAlertKey[snapshot.mode.key] = key;

  const news = blackoutAt(now(), state.settings.newsWindow ?? 30);
  const blocked = dailyBlocked();
  const maxOpen = state.settings.maxOpenTrades ?? 1;
  const slotsBlocked = openTrades() >= maxOpen;
  if (
    !shouldAlert(snapshot, state.settings, {
      newsBlocked: Boolean(news),
      dailyBlocked: blocked,
      slotsBlocked,
    })
  ) {
    const session = sessionOf(snapshot.triggerCandleEpoch);
    state.lastSkipped = {
      at: now(),
      reason: blocked
        ? `Coupure : ${dailyLosses()} pertes aujourd'hui (limite ${state.settings.dailyMaxLosses})`
        : slotsBlocked
        ? `Position déjà en cours (${openTrades()}/${maxOpen})`
        : news
        ? `Annonce ${news.label} : alerte retenue`
        : snapshot.state !== 'CONFIRMÉ'
          ? `${snapshot.state === 'ATTENDRE' ? 'Attente' : 'Potentiel non confirmé'} : ${snapshot.reasons[0] || 'configuration incomplète'}`
          : state.settings.sessionMode === 'NY_ONLY' && session !== SESSIONS.NEWYORK
            ? `Hors session New York (${session})`
            : state.settings.sessionFilter && session === SESSIONS.ASIE
              ? 'Session asiatique'
              : `Score ${snapshot.score} < ${state.settings.minScore}`,
      title: `${snapshot.mode.label} · ${snapshot.direction}`,
    };
    if (snapshot.state === 'POTENTIEL' && state.settings.alertPotential) {
      toast(`${snapshot.direction} potentiel — non confirmé, aucune notification envoyée.`, 'info');
    }
    render();
    return;
  }

  const alert = buildAlert(snapshot);
  addJournal({
    at: now(),
    mode: snapshot.mode.label,
    direction: snapshot.direction,
    state: snapshot.state,
    score: snapshot.score,
    entry: snapshot.levels ? (snapshot.levels.entryLow + snapshot.levels.entryHigh) / 2 : null,
    stop: snapshot.levels?.stopLoss ?? null,
    tp1: snapshot.levels?.tp1 ?? null,
    trigger: snapshot.triggerCandleEpoch,
  });

  state.lastAlert = { title: alert.title, body: alert.body, at: now(), direction: alert.direction };
  trackStart(snapshot, alert);
  beep('signal');
  toast(`${alert.title} — ${alert.body}`, alert.direction === 'BUY' ? 'ok' : 'bad');
  if (state.settings.notif) {
    showNotification(alert.title, alert.body, `gsp-${snapshot.mode.key}-${alert.direction}`).catch((error) => {
      state.notifError = error.message;
    });
  }
  announce(alert.voice);
  render();
}

/* ------------------------------------------------------- bougie en direct */

/** Met à jour la bougie en formation (ou en ouvre une) à partir d'un tick. */
function applyTick(price, epochSeconds) {
  if (!Number.isFinite(price) || !Number.isFinite(epochSeconds)) return false;
  let opened = false;

  for (const [list, seconds] of [[state.m5, 300], [state.m15, 900]]) {
    const start = epochSeconds - (epochSeconds % seconds);
    const last = list[list.length - 1];
    if (last && last.epochSeconds === start) {
      last.high = Math.max(last.high, price);
      last.low = Math.min(last.low, price);
      last.close = price;
    } else if (!last || start > last.epochSeconds) {
      list.push({ epochSeconds: start, open: price, high: price, low: price, close: price });
      opened = true;
    }
  }
  state.lastTickAt = Date.now();
  return opened;
}

let chartTimer = null;
function scheduleLiveRender() {
  if (chartTimer) return;
  chartTimer = setTimeout(() => {
    chartTimer = null;
    renderHeader();
    if (state.tab === 'graphique') renderChart();
  }, 350);
}

/* ------------------------------------------------------------------- calculs */

/** Réglages d'analyse effectifs : un seul endroit qui relie l'écran au moteur. */
function analysisSettings() {
  return {
    ...DEFAULT_ANALYSIS_SETTINGS,
    sessionMode: state.settings.sessionMode,
    slippageUsd: state.settings.slippageUsd,
    smcGuard: state.settings.smcGuard,
  };
}

function recompute() {
  const nowSeconds = now();
  const quoteAge = state.quote ? nowSeconds - state.quote.epochSeconds : null;

  state.decision = evaluate({
    symbol: GOLD_SYMBOL,
    m5: state.m5,
    m15: state.m15,
    quote: state.quote,
    now: nowSeconds,
    settings: {
      ...DEFAULT_SETTINGS,
      sessionMode: state.settings.sessionMode,
      capital: state.settings.capital,
      riskPercent: state.settings.risk,
      accountType: state.settings.accountType,
      contractSize: state.settings.contractSize,
    },
  });

  for (const modeKey of Object.keys(MODES)) {
    const prepared = prepareInputs(modeKey, state.m5, state.m15, nowSeconds);
    const snapshot = analyze({
      modeKey,
      entryCandles: prepared.entry,
      confirmCandles: prepared.confirm,
      contextCandles: prepared.context,
      bid: state.quote?.bid ?? null,
      ask: state.quote?.ask ?? null,
      nowEpochSeconds: nowSeconds,
      quoteAgeSeconds: quoteAge,
      capitalUsd: state.settings.capital,
      riskPercent: state.settings.risk,
      settings: analysisSettings(),
      decision: state.decision,
    });
    state.analysis[modeKey] = snapshot;
    alertOn(snapshot);
  }
  trackUpdate();
  render();
}

/* --------------------------------------------------------------------- rendu */

const CONN_LABELS = {
  IDLE: 'HORS LIGNE',
  CONNECTING: 'CONNEXION…',
  CONNECTED: 'CONNECTÉ',
  RECONNECTING: 'RECONNEXION…',
  RETRYING: 'NOUVELLE TENTATIVE…',
  DISCONNECTED: 'DÉCONNECTÉ',
};

function badgeClass() {
  if (state.conn === 'CONNECTED') return 'badge ok';
  if (state.conn === 'CONNECTING' || state.conn === 'RETRYING' || state.conn === 'RECONNECTING') return 'badge warn';
  return 'badge bad';
}

function row(label, value, cls = '') {
  return `<div class="row"><span>${label}</span><span class="${cls}">${value}</span></div>`;
}

function renderHeader() {
  const quote = state.quote;
  const priceEl = el('price');
  if (quote) {
    const previous = state.displayPrice;
    priceEl.textContent = nf(quote.price);
    if (previous != null && quote.price !== previous) {
      priceEl.className = quote.price > previous ? 'up' : 'down';
    }
    state.displayPrice = quote.price;
  } else {
    priceEl.textContent = '—';
  }
  el('live').hidden = state.conn !== 'CONNECTED';
  el('quote-line').textContent = quote
    ? `bid ${nf(quote.bid)} · ask ${nf(quote.ask)} · spread ${nf(quote.spread)}`
    : 'en attente du flux Deriv';

  const badge = el('conn-badge');
  badge.textContent = CONN_LABELS[state.conn] || state.conn;
  badge.className = badgeClass();

  const isCent = state.settings.accountType === 'cent';
  const capitalReal = isCent ? state.settings.capital / 100 : state.settings.capital;
  el('m-capital').textContent = isCent
    ? `${nf(state.settings.capital, 0)} cent = $${nf(capitalReal)}`
    : `$${nf(state.settings.capital, 0)}`;
  el('m-risk').textContent = `${nf(state.settings.risk, 1)} %`;
  const summaryEl = el('risk-summary');
  if (summaryEl) {
    const riskDisplay = (state.settings.capital * state.settings.risk) / 100;
    const riskReal = isCent ? riskDisplay / 100 : riskDisplay;
    summaryEl.textContent = isCent
      ? `${nf(state.settings.capital, 0)} cent = $${nf(capitalReal)} réel · risque ` +
        `${nf(state.settings.risk, 1)} % = ${nf(riskDisplay, 2)} cent = $${nf(riskReal)} réel`
      : `$${nf(state.settings.capital, 0)} · risque ${nf(state.settings.risk, 1)} % = $${nf(riskDisplay)}`;
  }

  const lastQuote = state.quote
    ? [
        row('Prix', `${nf(state.quote.price)} USD`),
        row('Bid / Ask', `${nf(state.quote.bid)} / ${nf(state.quote.ask)}`),
        row('Spread', `${nf(state.quote.spread)} USD`),
        row('Reçue à', new Date(state.quote.epochSeconds * 1000).toLocaleTimeString('fr-FR')),
      ].join('')
    : row('Cotation', 'aucune', 'warn');
  el('last-quote').innerHTML = lastQuote;

  const lastM5 = state.m5.at(-1);
  const lastM15 = state.m15.at(-1);
  el('link').innerHTML = [
    row('Flux', state.conn === 'CONNECTED' ? 'public Deriv (lecture seule)' : 'inactif', state.conn === 'CONNECTED' ? 'ok' : 'warn'),
    row('Bougies M5', `${state.m5.length}`),
    row('Bougies M15', `${state.m15.length}`),
    row('Dernière M5', lastM5 ? stamp(lastM5.epochSeconds) : '—'),
    row('Dernière M15', lastM15 ? stamp(lastM15.epochSeconds) : '—'),
    row('Reconnexions', `${client?.attempt ?? 0}`),
  ].join('');

  const ctx = notifContext();
  const blocker = notifBlocker(ctx);
  const status = ctx.permission === 'granted' ? 'accordées' : ctx.permission === 'denied' ? 'refusées' : ctx.permission === 'unsupported' ? 'indisponibles' : 'non demandées';
  const notifRows = [
    row('Autorisation', status, ctx.permission === 'granted' ? 'ok' : 'warn'),
    row('App installée', ctx.standalone ? 'oui' : 'non', ctx.standalone ? 'ok' : 'warn'),
    row('Service worker', ctx.hasSw ? 'disponible' : 'absent', ctx.hasSw ? 'ok' : 'bad'),
    row('Alertes', state.settings.notif ? 'actives' : 'inactives', state.settings.notif ? 'ok' : ''),
  ];
  if (blocker) notifRows.push(row('Raison', blocker, 'warn'));
  if (state.notifError) notifRows.push(row('Raison', state.notifError, 'bad'));
  if (!blocker && !state.notifError) notifRows.push(row('Raison', 'aucun blocage détecté', 'ok'));
  el('notif-state').innerHTML = notifRows.join('');
  el('notif-state-2').innerHTML = notifRows.slice(0, 1).join('');
  el('notif-hint').textContent = ctx.isIOS && !ctx.standalone
    ? "iPhone : ajoute d'abord l'app à l'écran d'accueil, puis ouvre-la depuis l'icône."
    : "Sur Android et sur ordinateur, l'alerte s'affiche même si l'onglet est en arrière-plan.";

  el('watch-state').textContent = state.watch
    ? 'Surveillance active : le flux est lu en continu, chaque bougie clôturée est analysée.'
    : 'Surveillance arrêtée. Appuie sur DÉMARRER pour lire le flux public Deriv.';
}

function renderDecision() {
  const decision = state.decision;
  const box = el('decision');
  if (!decision) {
    box.innerHTML = '';
    return;
  }
  if (decision.type === 'signal') {
    const s = decision.signal;
  const trailingLevel = s.levels
    ? trailingStop(s.mode === 'M5_SCALPING' ? state.m5 : state.m15, {
      direction: s.direction,
      stopLoss: s.levels.stopLoss,
      triggerEpoch: s.triggerCandleEpochSeconds,
      atrValue: s.atr,
    })
    : null;
    /* Point 1 et 2 : le lot vient du moteur, aucun recalcul ici. */
    const plan = s.sizing;
    box.innerHTML = `
      <article class="signal-card ${s.direction === 'BUY' ? 'buy' : 'sell'}">
        <div class="signal-head">
          <span class="signal-dir ${s.direction === 'BUY' ? 'buy' : 'sell'}">${s.direction} XAUUSD</span>
          <span class="signal-score">score ${s.score}/100</span>
        </div>
        <div class="levels">
          <div class="row"><span>Entrée</span><span>${nf(s.levels.entry)}</span></div>
          <div class="row"><span>Stop Loss</span><span>${nf(s.levels.stopLoss)}</span></div>
          <div class="row"><span>TP1 / TP2 / TP3</span><span>${nf(s.levels.tp1)} · ${nf(s.levels.tp2)} · ${nf(s.levels.tp3)}</span></div>
          <div class="row"><span>Volume</span><span>${plan.lots ? `${nf(plan.lots)} lot` : 'refusé'}</span></div>
        </div>
        <ul class="reasons">${s.reasons.map((r) => `<li>${r}</li>`).join('')}</ul>
      </article>`;
    return;
  }
  const scalp = state.analysis[state.mode] || state.analysis.M5_SCALPING;
  const scalpLabel = (scalp && scalp.mode && scalp.mode.entryLabel) || 'M5';
  const showDir = Boolean(scalp && scalp.direction !== 'NEUTRE' && scalp.state !== 'ATTENDRE');
  const potential = Boolean(scalp && scalp.state === 'POTENTIEL');
  const dirLine = showDir
    ? `<div class="direction ${scalp.direction === 'BUY' ? 'buy' : 'sell'}" style="margin:10px 0 0">
         <strong>${scalp.direction}${potential ? ' potentiel' : ''}</strong>
         <span>${potential ? 'Non confirmé — ne pas entrer' : 'Confirmé'} · score ${scalp.score}/100</span>
       </div>`
    : '';
  box.innerHTML = `
    <article class="card">
      <div class="card-head">
        <h3>AUCUN SIGNAL ${scalpLabel}</h3>
        <span class="badge warn">${REFUSAL_LABELS[decision.code] || decision.code || 'ATTENTE'}</span>
      </div>
      <ul class="reasons">${(decision.reasons || []).map((r) => `<li>${r}</li>`).join('')}</ul>
      ${dirLine}
    </article>`;
}

function renderSignals() {
  const decision = state.decision;
  const box = el('signals');
  if (!decision) {
    box.innerHTML = '<article class="card"><p class="muted small">Analyse en attente du flux.</p></article>';
    return;
  }
  const budget = (state.settings.capital * state.settings.risk) / 100;
  if (decision.type !== 'signal') {
    box.innerHTML = `
      <article class="card">
        <div class="card-head"><h3>SIGNAUX M5</h3><span class="badge warn">${REFUSAL_LABELS[decision.code] || decision.code || 'ATTENTE'}</span></div>
        <ul class="reasons">${(decision.reasons || []).map((r) => `<li>${r}</li>`).join('')}</ul>
        <div class="levels" style="margin-top:10px">
          <div class="row"><span>Capital</span><span>${nf(state.settings.capital, 0)} ${state.settings.accountType === 'cent' ? 'cent' : 'USD'}</span></div>
          <div class="row"><span>Risque par trade</span><span>${nf(state.settings.risk, 1)} % = ${nf(budget, 2)} ${state.settings.accountType === 'cent' ? 'cent' : 'USD'}</span></div>
        </div>
        <p class="muted tiny" style="margin-top:6px">Budget prêt pour le prochain signal confirmé.</p>
      </article>`;
    return;
  }
  const s = decision.signal;
  const activeNews = blackoutAt(Math.floor(Date.now() / 1000), state.settings.newsWindow ?? 30);
  const newsWarning = activeNews
    ? `<p class="tiny bad" style="margin:6px 0 0">Annonce ${activeNews.label} : entrée déconseillée, le spread peut doubler.</p>`
    : '';
  const risk = Math.abs(s.levels.entry - s.levels.stopLoss);
  /* Point 1 et 2 : le lot vient du moteur, aucun recalcul ici. */
  const plan = s.sizing;
  box.innerHTML = `
    <article class="signal-card ${s.direction === 'BUY' ? 'buy' : 'sell'}">
      <div class="signal-head">
        <span class="signal-dir ${s.direction === 'BUY' ? 'buy' : 'sell'}">${s.direction}</span>
        <span class="signal-score">${s.score}/100</span>
      </div>
      <p class="muted tiny">Bougie ${stamp(s.triggerCandleEpochSeconds)} · expire ${stamp(s.expiresAtEpochSeconds)}</p>
      ${newsWarning}
      <div class="levels">
        <div class="row"><span>Entrée</span><span>${nf(s.levels.entry)}</span></div>
        <div class="row"><span>Stop Loss</span><span>${nf(s.levels.stopLoss)}</span></div>
        <div class="row"><span>TP1</span><span>${nf(s.levels.tp1)} <small>1.0 R</small></span></div>
        <div class="row"><span>TP2</span><span>${nf(s.levels.tp2)} <small>1.6 R</small></span></div>
        <div class="row"><span>TP3</span><span>${nf(s.levels.tp3)} <small>2.2 R</small></span></div>
        ${trailingLevel === null ? '' : `<div class="row"><span>Stop suiveur (2 ATR)</span><span class="ok">${nf(trailingLevel)}</span></div>`}
        ${trailingLevel === null ? '' : '<p class="tiny muted" style="margin:4px 0 0">Dès que le prix avance, remonte le stop à ce niveau. Ne le redescends jamais.</p>'}
        <div class="row"><span>Distance SL</span><span>${nf(risk)} USD</span></div>
        <div class="row"><span>Capital affiché</span><span>${nf(plan.capitalDisplay, 0)} ${plan.unit}</span></div>
        <div class="row"><span>Capital réel</span><span>${nf(plan.capitalReal)} USD</span></div>
        <div class="row"><span>Taille du contrat</span><span>${nf(plan.tailleContrat, 0)} once(s) / lot</span></div>
        <div class="row"><span>Risque</span><span>${nf(plan.riskPct, 1)} % = ${nf(plan.riskDisplay, 2)} ${plan.unit} / ${nf(plan.riskReal)} USD</span></div>
        <div class="row"><span>Volume</span><span>${plan.lots ? `${nf(plan.lots)} lot` : 'refusé'}</span></div>
      </div>
      <p class="muted tiny" style="margin-top:8px">${plan.message}</p>
      <div class="row-buttons">
        <button class="ghost" id="copy-levels">COPIER LES NIVEAUX</button>
      </div>
      <ul class="reasons">${s.reasons.map((r) => `<li>${r}</li>`).join('')}</ul>
    </article>`;
}

function renderScalp() {
  const snapshot = state.analysis[state.mode];
  const box = el('scalp');
  if (!snapshot) {
    box.innerHTML = '<article class="card"><p class="muted small">Analyse en attente : la surveillance doit être active et l’historique suffisant (60 bougies clôturées).</p></article>';
    return;
  }

  const badge = (() => {
    if (snapshot.state === 'CONFIRMÉ' && snapshot.executionBlocked) return ['RISQUE REFUSÉ', 'bad'];
    if (snapshot.state === 'CONFIRMÉ') return ['CONFIRMÉ', 'ok'];
    if (snapshot.state === 'POTENTIEL') return ['POTENTIEL', 'warn'];
    return ['ATTENDRE', ''];
  })();

  const stateText = (() => {
    if (snapshot.state === 'CONFIRMÉ' && snapshot.executionBlocked) {
      return 'Signal techniquement confirmé, mais NON EXÉCUTABLE dans ce budget.';
    }
    if (snapshot.state === 'CONFIRMÉ') return "Toutes les conditions d'entrée sont réunies.";
    if (snapshot.state === 'POTENTIEL') return "Direction détectée, confirmation incomplète : ce n'est pas une entrée.";
    return "Aucune entrée autorisée dans l'état actuel des données.";
  })();

  const structure = snapshot.structure;
  const dirRows = [
    row('Prix actuel', `${nf(snapshot.price)} USD`),
    row('Spread reçu', snapshot.spread == null ? '—' : `${nf(snapshot.spread)} USD`),
    row(`ATR ${snapshot.mode.entryLabel}`, snapshot.atr == null ? '—' : `${nf(snapshot.atr)} USD`),
    row('ADX', snapshot.adx == null ? '—' : nf(snapshot.adx)),
    row('RSI', snapshot.rsi == null ? '—' : nf(snapshot.rsi)),
  ];
  if (structure) {
    const breaks = [
      structure.bosUp ? 'BOS ↑' : null,
      structure.bosDown ? 'BOS ↓' : null,
      structure.chochUp ? 'CHOCH ↑' : null,
      structure.chochDown ? 'CHOCH ↓' : null,
    ].filter(Boolean).join(' · ') || 'aucune';
    dirRows.push(
      row('Structure', structure.trend),
      row('Cassure (BOS / CHOCH)', breaks),
      row('Support / résistance', `${nf(structure.support)} / ${nf(structure.resistance)}`),
      row('Pullback sur EMA 21', structure.pullback ? 'oui' : 'non'),
    );
  }
  if (snapshot.confirmation) {
    dirRows.push(row(
      `Confirmation ${snapshot.confirmation.label}`,
      `${snapshot.confirmation.direction} (${snapshot.confirmation.candles} bougies)`,
      snapshot.confirmation.aligned ? 'ok' : 'warn',
    ));
  }
  if (snapshot.context) {
    dirRows.push(row(
      `Contexte ${snapshot.context.label}`,
      `${snapshot.context.direction} (${snapshot.context.candles} bougies)`,
      snapshot.context.aligned ? 'ok' : 'warn',
    ));
  }
  const entryCandles = snapshot.mode.entrySeconds === 900 ? state.m15 : state.m5;
  const divergence = divergenceFor(entryCandles.filter((c) => c.epochSeconds + snapshot.mode.entrySeconds <= now()));
  if (divergence) {
    dirRows.push(row('Divergence RSI', divergence.toLowerCase(), 'warn'));
  }
  dirRows.push(row('Session', sessionOf(snapshot.triggerCandleEpoch)));
  dirRows.push(row('Heure de New York', nyLabel(snapshot.triggerCandleEpoch)));
  dirRows.push(row('Bougie analysée', stamp(snapshot.triggerCandleEpoch)));

  const levels = snapshot.levels;
  const trailingLevel = levels && snapshot.direction
    ? trailingStop(entryCandles, {
      direction: snapshot.direction,
      stopLoss: levels.stopLoss,
      triggerEpoch: snapshot.triggerCandleEpoch,
      atrValue: snapshot.atr,
    })
    : null;
  const levelsHtml = levels
    ? [
        row("Zone d'entrée", `${nf(levels.entryLow)} – ${nf(levels.entryHigh)}`),
        row('Stop Loss', nf(levels.stopLoss)),
        row(`TP1 (${levels.rewardRisk1}R)`, nf(levels.tp1)),
        row(`TP2 (${levels.rewardRisk2}R)`, nf(levels.tp2)),
        row(`TP3 (${levels.rewardRisk3}R)`, nf(levels.tp3)),
        ...(trailingLevel === null ? [] : [row('Stop suiveur (2 ATR)', nf(trailingLevel), 'ok')]),
        row('Distance SL', `${nf(levels.riskPerUnit)} USD`),
        row('Capital affiché', levels.sizing ? `${nf(levels.sizing.capitalDisplay, 0)} ${levels.sizing.unit}` : '—'),
        row('Capital réel', levels.sizing ? `${nf(levels.sizing.capitalReal)} USD` : '—'),
        row('Taille du contrat', levels.sizing ? `${nf(levels.sizing.tailleContrat, 0)} once(s) / lot` : '—'),
        row('Risque', levels.sizing ? `${nf(levels.sizing.riskPct, 1)} % = ${nf(levels.sizing.riskReal)} USD` : '—'),
        row('Volume', levels.lots ? `${nf(levels.lots)} lot` : 'refusé'),
      ].join('')
    : `<p class="muted small">Aucun niveau : aucune direction dominante.</p>`;

  const factors = snapshot.factors
    .map((f) => `<div class="factor"><span>${f.label}</span><span class="${f.positive ? 'pos' : 'neg'}">${nf(f.points, 0)} / ${nf(f.maxPoints, 0)}</span></div>`)
    .join('');

  const priceAction = snapshot.priceAction.length
    ? `<div class="levels">${snapshot.priceAction.map((e) => row(e.name, e.direction)).join('')}</div>`
    : '<p class="muted tiny">Aucune configuration de price action sur la dernière bougie.</p>';

  const managementHtml = (() => {
    if (!levels || snapshot.state !== 'CONFIRMÉ') return '';
    const sinceTrigger = entryCandles.filter((c) => c.epochSeconds > snapshot.triggerCandleEpoch);
    const managed = manageSignal({ direction: snapshot.direction, levels }, sinceTrigger);
    if (!managed) return '';
    const status = managed.stopHit
      ? ['Clôturé', managed.resultR > 0 ? `+${nf(managed.resultR, 1)} R (stop à l'entrée)` : `−1 R (stop initial)`, managed.resultR > 0 ? 'ok' : 'bad']
      : managed.tp1Hit
        ? ['En cours', `TP1 atteint · stop à l'entrée · ${nf(managed.progressR, 2)} R`, 'ok']
        : ['En cours', `${nf(managed.progressR, 2)} R · stop initial`, 'warn'];
    return `
    <article class="card">
      <h3>GESTION DE LA POSITION</h3>
      <div class="levels">
        ${row('État', status[0], status[2])}
        ${row('Résultat', status[1], status[2])}
        ${row('Stop à utiliser', nf(managed.tp1Hit ? (levels.entryLow + levels.entryHigh) / 2 : levels.stopLoss))}
      </div>
      <p class="muted tiny" style="margin-top:6px">Dès que le TP1 est touché, le stop passe à l'entrée : la perte devient impossible sur ce trade.</p>
    </article>`;
  })();

  const smc = snapshot.smc;
  const smcTone = (status) => (status === 'CONFIRMÉ' ? 'ok' : status === 'CONTRAIRE' ? 'bad' : 'warn');
  const smcHtml = smc
    ? `<article class="card">
      <h3>LECTURE SMART MONEY</h3>
      <div class="kv">
        ${row('Biais global', smc.bias === 'NEUTRE' ? 'neutre' : smc.bias.toLowerCase(), smc.bias === 'NEUTRE' ? 'warn' : '')}
        ${row('Votes', `${smc.votes.bull} haussier · ${smc.votes.bear} baissier`)}
        ${smc.modules.map((m) => row(m.label, `${m.status.toLowerCase()} · ${m.detail}`, smcTone(m.status))).join('')}
      </div>
      ${smc.conflict ? `<p class="small" style="margin-top:8px;color:#ffb020">Conflit : la structure et la liquidité contredisent les indicateurs. Aucune direction n'est retenue, attente imposée.</p>` : ''}
      <p class="muted tiny" style="margin-top:6px">Ces modules ne notent pas le signal : ils le confirment ou le contredisent.</p>
    </article>`
    : '';

  const dirClass = snapshot.direction === 'BUY' ? 'buy' : snapshot.direction === 'SELL' ? 'sell' : '';
  const dirText = snapshot.direction === 'NEUTRE' ? 'PAS DE DIRECTION' : snapshot.direction;
  const dirNote = snapshot.direction === 'NEUTRE'
    ? 'Écart de preuves insuffisant pour trancher.'
    : `${snapshot.state} · score ${snapshot.score}/100`;

  box.innerHTML = `
    <div class="direction ${dirClass}">
      <strong>${dirText}</strong>
      <span>${dirNote}</span>
    </div>
    <article class="card">
      <div class="card-head">
        <h3>ANALYSE DIRECTIONNELLE ${snapshot.mode.entryLabel}</h3>
        <span class="badge ${badge[1]}">${badge[0]}</span>
      </div>
      <p class="muted tiny">Entrée ${snapshot.mode.entryLabel} · Confirmation ${snapshot.mode.confirmLabel} · Contexte ${snapshot.mode.contextLabel}</p>
      <p class="small" style="margin:8px 0 10px">${stateText}</p>
      <div class="kv">${dirRows.join('')}</div>
      <ul class="reasons">${snapshot.reasons.map((r) => `<li>${r}</li>`).join('')}</ul>
    </article>

    <article class="card">
      <h3>SCORE DE CONFIANCE ${snapshot.score}/100</h3>
      <div class="progress"><i style="width:${snapshot.score}%"></i></div>
      <p class="muted tiny">Indice de qualité de la configuration. Ce n'est pas une probabilité de gain.</p>
    </article>

    <article class="card">
      <h3>SIGNAL D'ENTRÉE</h3>
      <div class="levels">${levelsHtml}</div>
      ${levels?.message ? `<p class="muted tiny" style="margin-top:8px">${levels.message}</p>` : ''}
    </article>
    ${managementHtml}

    ${smcHtml}

    <article class="card">
      <h3>DÉTAIL DU SCORE</h3>
      ${factors}
    </article>

    <article class="card">
      <h3>PRICE ACTION</h3>
      ${priceAction}
    </article>

    <p class="muted tiny">Le score mesure la qualité de la configuration, pas une probabilité de gain. Aucun ordre n'est envoyé : l'exécution reste manuelle.</p>`;
}

function chartCandles() {
  if (state.chartTf === 300) return state.m5;
  if (state.chartTf === 900) return state.m15;
  return aggregate(state.m15, 900, 3600);
}

/** Fenêtre visible : `offset` compte les bougies écartées de la droite. */
function chartWindow(candles) {
  const view = state.chartView;
  const maxCount = Math.max(20, Math.min(400, candles.length));
  view.count = Math.min(maxCount, Math.max(20, view.count));
  view.offset = Math.min(Math.max(0, candles.length - view.count), Math.max(0, view.offset));
  const end = candles.length - view.offset;
  const start = Math.max(0, end - view.count);
  return { visible: candles.slice(start, end), start, end };
}

function renderChart() {
  const candles = chartCandles();
  el('chart-title').textContent = `XAUUSD · ${state.chartTf === 300 ? 'M5' : state.chartTf === 900 ? 'M15' : 'H1'}`;
  const canvas = el('chart');
  if (!candles.length) {
    el('chart-ohlc').innerHTML = row('Bougies', '0');
    return;
  }
  const { visible, end } = chartWindow(candles);
  drawCandles(canvas, visible, state.quote?.price ?? null);

  const last = candles[end - 1];
  const forming = last && last.epochSeconds + (state.chartTf) > now();
  const range = el('chart-range');
  if (range) {
    range.textContent = `${visible.length} bougies · ${state.chartView.offset === 0 ? 'à jour' : `il y a ${state.chartView.offset} bougie(s)`}`;
  }
  el('chart-ohlc').innerHTML = [
    row('Bougie', `${stamp(last.epochSeconds)}${forming ? ' · en cours' : ''}`, forming ? 'ok' : ''),
    row('Ouverture', nf(last.open)),
    row('Plus haut', nf(last.high)),
    row('Plus bas', nf(last.low)),
    row('Clôture', nf(last.close)),
    row('Bougies affichées', `${visible.length} / ${candles.length}`),
  ].join('');

  const closes = candles.map((c) => c.close);
  el('chart-indicators').innerHTML = [
    tile('EMA 9', nf(ema(closes, 9).at(-1))),
    tile('EMA 21', nf(ema(closes, 21).at(-1))),
    tile('EMA 50', nf(ema(closes, 50).at(-1))),
    tile('EMA 200', nf(ema(closes, 200).at(-1))),
    tile('RSI 14', nf(state.analysis[state.mode]?.rsi)),
    tile('ATR 14', nf(state.analysis[state.mode]?.atr)),
    tile('ADX 14', nf(state.analysis[state.mode]?.adx)),
    tile('Bougies', `${candles.length}`),
  ].join('');
}

function wireChart() {
  const canvas = el('chart');
  if (!canvas) return;
  const pointers = new Map();
  let lastX = 0;
  let lastDistance = 0;

  const slot = () => canvas.clientWidth / Math.max(1, state.chartView.count);

  canvas.addEventListener('pointerdown', (event) => {
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, event.clientX);
    lastX = event.clientX;
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      lastDistance = Math.abs(a - b);
    }
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, event.clientX);

    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const distance = Math.abs(a - b);
      if (lastDistance > 0 && Math.abs(distance - lastDistance) > 6) {
        const factor = distance > lastDistance ? 0.85 : 1.18;
        state.chartView.count = Math.round(state.chartView.count * factor);
        lastDistance = distance;
        renderChart();
      }
      return;
    }

    const dx = event.clientX - lastX;
    const shift = Math.round(dx / slot());
    if (shift !== 0) {
      state.chartView.offset += shift;
      lastX = event.clientX;
      renderChart();
    }
  });

  const release = (event) => {
    pointers.delete(event.pointerId);
    lastDistance = 0;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    state.chartView.count = Math.round(state.chartView.count * (event.deltaY > 0 ? 1.15 : 0.87));
    renderChart();
  }, { passive: false });

  el('zoom-in').addEventListener('click', () => {
    state.chartView.count = Math.round(state.chartView.count * 0.75);
    renderChart();
  });
  el('zoom-out').addEventListener('click', () => {
    state.chartView.count = Math.round(state.chartView.count * 1.35);
    renderChart();
  });
  el('chart-latest').addEventListener('click', () => {
    state.chartView.offset = 0;
    renderChart();
  });
}

function tile(label, value) {
  return `<div class="tile"><span>${label}</span><strong>${value}</strong></div>`;
}

const OVERLAY_COLORS = {
  buy: '#00e08a',
  sell: '#ff4d6a',
  entry: '#4d9bf0',
  stop: '#d94a55',
  target: '#159b69',
};

/** Niveaux à tracer : le signal courant, sinon la dernière alerte du journal. */
function overlaySignal() {
  const live = state.decision?.signal;
  if (live?.levels) return { levels: live.levels };
  const last = state.journal.find((e) => e.trigger && e.entry != null && e.stop != null);
  if (!last) return null;
  return {
    levels: {
      entry: last.entry,
      entryLow: last.entry,
      entryHigh: last.entry,
      stopLoss: last.stop,
      tp1: last.tp1,
    },
  };
}

/** Flèches des signaux passés et lignes entrée / SL / TP du dernier signal. */

function atrSeries(candles, period = 14) {
  const tr = candles.map((c, i) => (i === 0
    ? c.high - c.low
    : Math.max(c.high - c.low, Math.abs(c.high - candles[i - 1].close), Math.abs(c.low - candles[i - 1].close))));
  const out = new Array(candles.length).fill(null);
  let sum = 0;
  for (let i = 0; i < tr.length; i++) {
    if (i < period) {
      sum += tr[i];
      if (i === period - 1) out[i] = sum / period;
    } else {
      out[i] = (out[i - 1] * (period - 1) + tr[i]) / period;
    }
  }
  return out;
}

function classifySpike(candle, atr) {
  const range = candle.high - candle.low;
  if (!atr || range < 1.2) return null;
  const ratio = range / atr;
  if (ratio < 2.5) return null;
  const body = Math.abs(candle.close - candle.open) / Math.max(range, 1e-9);
  const up = candle.close >= candle.open;
  const closePos = (candle.close - candle.low) / Math.max(range, 1e-9);
  const ext = up ? closePos : 1 - closePos;
  const score = Math.round(
    Math.min(35, ratio * 12) + Math.min(20, body * 20) + Math.min(15, ext * 15),
  );
  if (score < 45) return null;
  const kind = ratio >= 4 ? 'NEWS' : body >= 0.6 && ext >= 0.6 ? 'BREAKOUT' : body <= 0.4 ? 'SWEEP' : 'MOVE';
  const color = kind === 'NEWS' ? '#e6aa3c' : kind === 'SWEEP' ? '#96aac8' : up ? '#159b69' : '#d94a55';
  return { up, kind, color, score, ratio };
}

function drawSpikes(ctx, { candles, slot, y }) {
  const atr = atrSeries(candles);
  for (let i = 20; i < candles.length; i++) {
    const spike = classifySpike(candles[i], atr[i]);
    if (!spike) continue;
    const candle = candles[i];
    const x = i * slot + slot / 2;
    const tip = spike.up ? y(candle.low) + 2 : y(candle.high) - 2;
    const base = spike.up ? tip + 9 : tip - 9;
    ctx.fillStyle = spike.color;
    ctx.beginPath();
    ctx.moveTo(x, tip);
    ctx.lineTo(x - 4, base);
    ctx.lineTo(x + 4, base);
    ctx.closePath();
    ctx.fill();
  }
}

function drawBosZones(ctx, { levels, direction, width, y }) {
  if (!levels) return;
  const entry = levels.entry ?? ((levels.entryLow ?? 0) + (levels.entryHigh ?? 0)) / 2;
  if (!entry) return;
  const ye = y(entry);
  const buy = direction === 'BUY';

  if (levels.stopLoss != null) {
    const ys = y(levels.stopLoss);
    ctx.fillStyle = 'rgba(217,74,85,0.10)';
    ctx.fillRect(0, Math.min(ys, ye), width, Math.abs(ys - ye));
  }
  if (levels.tp3 != null) {
    const yt = y(levels.tp3);
    ctx.fillStyle = 'rgba(21,155,105,0.10)';
    ctx.fillRect(0, Math.min(yt, ye), width, Math.abs(yt - ye));
  }
  if (levels.entryLow != null && levels.entryHigh != null) {
    const z1 = y(levels.entryHigh);
    const z2 = y(levels.entryLow);
    ctx.fillStyle = buy ? 'rgba(21,155,105,0.30)' : 'rgba(217,74,85,0.30)';
    ctx.fillRect(width * 0.5, Math.min(z1, z2), width * 0.5, Math.max(2, Math.abs(z1 - z2)));
  }
}

function drawSignalOverlay(ctx, { candles, slot, y, width, min, max }) {
  const indexOf = new Map(candles.map((c, i) => [c.epochSeconds, i]));

  for (const alert of state.journal.slice(0, 15)) {
    const i = indexOf.get(alert.trigger);
    if (i == null) continue;
    const candle = candles[i];
    const buy = alert.direction === 'BUY';
    const x = i * slot + slot / 2;
    const tip = buy ? y(candle.low) + 2 : y(candle.high) - 2;
    const base = buy ? y(candle.low) + 12 : y(candle.high) - 12;
    ctx.fillStyle = buy ? OVERLAY_COLORS.buy : OVERLAY_COLORS.sell;
    ctx.beginPath();
    ctx.moveTo(x, tip);
    ctx.lineTo(x - 5, base);
    ctx.lineTo(x + 5, base);
    ctx.closePath();
    ctx.fill();
  }

  const signal = overlaySignal();
  if (!signal?.levels) return;
  const levels = signal.levels;
  drawBosZones(ctx, { levels, direction: signal.direction, width, y });
  const lines = [
    { price: levels.stopLoss, color: OVERLAY_COLORS.stop, label: 'SL' },
    { price: levels.entry ?? (levels.entryLow + levels.entryHigh) / 2, color: OVERLAY_COLORS.entry, label: 'ENTRÉE', dash: [3, 3] },
    { price: levels.tp1, color: OVERLAY_COLORS.target, label: 'TP1' },
    { price: levels.tp2, color: OVERLAY_COLORS.target, label: 'TP2' },
    { price: levels.tp3, color: OVERLAY_COLORS.target, label: 'TP3' },
  ];
  // Libellés à gauche : la pastille du prix live occupe le bord droit.
  ctx.font = '600 9px -apple-system, system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  for (const item of lines) {
    if (item.price == null || item.price < min || item.price > max) continue;
    const py = y(item.price);
    ctx.save();
    ctx.strokeStyle = item.color;
    ctx.lineWidth = 1;
    if (item.dash) ctx.setLineDash(item.dash);
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(width, py);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = item.color;
    ctx.fillText(`${item.label} ${item.price.toFixed(2)}`, 4, py - 2);
  }
}

function drawCandles(canvas, candles, livePrice = null) {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth || 320;
  const height = canvas.clientHeight || 240;
  if (canvas.width !== width * ratio || canvas.height !== height * ratio) {
    canvas.width = width * ratio;
    canvas.height = height * ratio;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const max = Math.max(...highs);
  const min = Math.min(...lows);
  const span = max - min || 1;
  const top = 10;
  const bottom = height - 10;
  const y = (value) => bottom - ((value - min) / span) * (bottom - top);
  const slot = width / candles.length;
  const bodyWidth = Math.max(1.5, slot * 0.62);

  ctx.strokeStyle = '#e2e9f4';
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    const gy = top + ((bottom - top) * i) / 4;
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();
  }

  candles.forEach((c, i) => {
    const x = i * slot + slot / 2;
    const up = c.close >= c.open;
    ctx.strokeStyle = up ? '#159b69' : '#d94a55';
    ctx.fillStyle = up ? '#159b69' : '#d94a55';
    ctx.beginPath();
    ctx.moveTo(x, y(c.high));
    ctx.lineTo(x, y(c.low));
    ctx.stroke();
    const bodyTop = y(Math.max(c.open, c.close));
    const bodyHeight = Math.max(1, Math.abs(y(c.open) - y(c.close)));
    ctx.fillRect(x - bodyWidth / 2, bodyTop, bodyWidth, bodyHeight);
  });

  const closes = candles.map((c) => c.close);
  const line = (series, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    let started = false;
    series.forEach((value, i) => {
      if (value == null) return;
      const x = i * slot + slot / 2;
      if (!started) {
        ctx.moveTo(x, y(value));
        started = true;
      } else {
        ctx.lineTo(x, y(value));
      }
    });
    ctx.stroke();
  };
  line(ema(closes, 9), '#4d9bf0');
  line(ema(closes, 21), '#e0a83c');
  line(ema(closes, 50), '#a45ad6');
  drawSpikes(ctx, { candles, slot, y });
  drawSignalOverlay(ctx, { candles, slot, y, width, height, min, max });

  if (livePrice != null && livePrice >= min && livePrice <= max) {
    const py = y(livePrice);
    ctx.save();
    ctx.strokeStyle = '#1264c8';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(width - 62, py);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#1264c8';
    ctx.fillRect(width - 62, py - 9, 62, 18);
    ctx.fillStyle = '#fff';
    ctx.font = '600 10px -apple-system, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(livePrice.toFixed(2), width - 31, py);
    ctx.restore();
  }
}

function runStats() {
  if (!state.m5.length) {
    toast('Pas encore assez de bougies pour mesurer.', 'warn');
    return;
  }
  state.stats.running = true;
  renderStats();
  setTimeout(() => {
    try {
      const mode = state.stats.mode;
      state.stats.result = replay({
        modeKey: mode,
        m5: state.m5,
        m15: state.m15,
        limit: mode === 'M5_SCALPING' ? 200 : 300,
        horizon: mode === 'M5_SCALPING' ? 12 : 8,
        capitalUsd: state.settings.capital,
        riskPercent: state.settings.risk,
      });
      state.stats.at = now();
    } catch (error) {
      state.stats.result = null;
      toast(`Calcul impossible : ${error.message}`, 'bad');
    } finally {
      state.stats.running = false;
      renderStats();
    }
  }, 30);
}

function renderStats() {
  const box = el('stats');
  if (!box) return;
  if (state.stats.running) {
    box.innerHTML = '<p class="muted small">Rejeu du moteur sur l\'historique…</p>';
    return;
  }
  const r = state.stats.result;
  if (!r) {
    box.innerHTML =
      '<p class="muted small">Rejoue le moteur sur les bougies déjà reçues et mesure ce que chaque signal confirmé aurait donné. Aucun ordre n\'est envoyé.</p>';
    return;
  }
  if (!r.closed) {
    box.innerHTML = [
      row('Signaux détectés', `${r.signals}`),
      row('Clôturés', '0'),
      '<p class="muted small">Trop peu de signaux sur la période pour conclure quoi que ce soit. Reviens après quelques heures de flux.</p>',
    ].join('');
    return;
  }
  const sessions = Object.entries(r.bySession)
    .map(([name, bucket]) =>
      row(`${name}`, `${bucket.trades} trade(s) · ${bucket.wins} gagnant(s) · ${nf(bucket.totalR, 1)} R`),
    )
    .join('');
  const verdict =
    r.closed < 10
      ? 'Échantillon trop petit : ne rien en conclure.'
      : r.expectancyR <= 0
        ? 'Espérance négative : sur cette période, suivre tous les signaux aurait perdu de l’argent.'
        : r.expectancyR < 0.15
          ? 'Espérance positive mais faible : à peine de quoi couvrir les erreurs d’exécution.'
          : 'Espérance positive sur la période mesurée.';
  box.innerHTML = [
    row('Signaux détectés', `${r.signals}`),
    row('Clôturés', `${r.closed} (${r.pending} en cours)`),
    row('Gagnants / perdants', `${r.wins} / ${r.losses}`),
    row('Taux de réussite', `${nf(r.winRate, 0)} %`, r.winRate >= 50 ? 'ok' : 'warn'),
    row('Résultat total', `${nf(r.totalR, 2)} R`, r.totalR > 0 ? 'ok' : 'bad'),
    row('Espérance par trade', `${nf(r.expectancyR, 2)} R`, r.expectancyR > 0 ? 'ok' : 'bad'),
    row('Profit factor', Number.isFinite(r.profitFactor) ? nf(r.profitFactor, 2) : '∞'),
    row('Pire série de pertes', `${r.worstStreak}`),
    row('Drawdown max', `${nf(r.maxDrawdownR, 1)} R`, 'bad'),
    sessions,
    `<p class="muted small">${verdict} Mesure sur ${state.stats.at ? new Date(state.stats.at * 1000).toLocaleTimeString('fr-FR') : '—'}, hypothèse pessimiste : stop touché avant objectif quand les deux tombent dans la même bougie.</p>`,
  ].join('');
}

function renderDaily() {
  const box = el('daily-state');
  if (!box) return;
  const losses = dailyLosses();
  const max = state.settings.dailyMaxLosses ?? 2;
  const open = state.tracking.filter((t) => t.status === 'open').length;
  const wins = state.tracking.filter((t) => t.status === 'win' && t.closedAt && nyDayKey(t.closedAt) === nyDayKey(now())).length;
  box.innerHTML = [
    row('Gains du jour', String(wins), wins ? 'ok' : ''),
    row('Pertes du jour', `${losses} / ${max}`, losses >= max ? 'bad' : losses ? 'warn' : ''),
    row('Alertes en cours', String(open), ''),
    state.settings.dailyStop && losses >= max
      ? row('Alertes', 'coupées jusqu’à demain 8 h NY', 'bad')
      : row('Alertes', 'actives', 'ok'),
  ].join('');
}

function renderJournal() {
  const box = el('journal');
  if (!state.journal.length) {
    box.innerHTML = '<p class="muted small">Aucun signal enregistré pour le moment.</p>';
    return;
  }
  box.innerHTML = state.journal
    .map((entry) => {
      const time = new Date(entry.at * 1000).toLocaleString('fr-FR');
      const dir = entry.direction === 'BUY' ? 'buy' : 'sell';
      const tracked = state.tracking.find((t) => t.trigger === entry.trigger && t.direction === entry.direction);
      const outcome = !tracked
        ? ''
        : tracked.status === 'win'
          ? ' · <strong>TP1 touché</strong>'
          : tracked.status === 'loss'
            ? ' · <strong>stop touché</strong>'
            : tracked.status === 'timeout'
              ? ' · expiré sans suite'
              : ' · en cours';
      return `<div class="entry">
        <div class="entry-head">
          <span class="entry-dir ${dir}">${entry.direction} · ${entry.mode}</span>
          <span class="entry-time">${time}</span>
        </div>
        <div class="entry-detail">${entry.state} · score ${entry.score}/100${entry.entry != null ? ` · entrée ${nf(entry.entry)} · SL ${nf(entry.stop)} · TP1 ${nf(entry.tp1)}` : ''}${outcome}</div>
      </div>`;
    })
    .join('');
}

function renderDiagno() {
  const nowSeconds = now();
  const lastM5 = state.m5.filter((c) => c.epochSeconds + 300 <= nowSeconds).at(-1);
  const lastM15 = state.m15.filter((c) => c.epochSeconds + 900 <= nowSeconds).at(-1);
  el('diag').innerHTML = [
    row('État du flux', CONN_LABELS[state.conn] || state.conn, state.conn === 'CONNECTED' ? 'ok' : 'warn'),
    row('Bougies M5', `${state.m5.length}`),
    row('Bougies M15', `${state.m15.length}`),
    row('H1 agrégé', `${aggregate(state.m15, 900, 3600).length}`),
    row('Âge dernière M5 clôturée', lastM5 ? `${Math.max(0, nowSeconds - (lastM5.epochSeconds + 300))} s` : '—'),
    row('Âge dernière M15 clôturée', lastM15 ? `${Math.max(0, nowSeconds - (lastM15.epochSeconds + 900))} s` : '—'),
    row('Âge de la cotation', state.quote ? `${nowSeconds - state.quote.epochSeconds} s` : '—'),
    row('Symboles reçus', `${state.symbols.length}`),
    row('Profil de risque', `${nf(state.settings.capital, 0)} USD · ${nf(state.settings.risk, 1)} %`),
    row('Version', VERSION),
  ].join('');
  el('logs').innerHTML = state.logs.length
    ? state.logs.map((line) => `<div>${line}</div>`).join('')
    : '<div>aucun événement</div>';
}

function renderCfd() {
  const volatility = state.symbols.filter((s) => (s.market || '').toLowerCase().includes('synthetic') || (s.submarket || '').toLowerCase().includes('volatility'));
  el('cfd').innerHTML = volatility.length
    ? volatility.slice(0, 12).map((s) => row(s.displayName || s.symbol, s.isOpen ? 'ouvert' : 'fermé', s.isOpen ? 'ok' : 'warn')).join('')
    : row('Indices', state.conn === 'CONNECTED' ? 'aucun indice volatility reçu' : 'flux inactif');
}

function renderNews() {
  const box = el('news');
  if (!box) return;
  const nowSeconds = Math.floor(Date.now() / 1000);
  const showAll = state.newsAll === true;
  const events = upcomingEvents(nowSeconds, showAll ? 80 : 8);
  const active = blackoutAt(nowSeconds, state.settings.newsWindow ?? 30);
  const soon = blackoutAt(nowSeconds, 60);
  const parts = events.map((event) =>
    row(
      `${event.label}`,
      `${stampMada(event.epochSeconds)} · ${formatCountdown(event.epochSeconds - nowSeconds)}`,
    ),
  );
  parts.push(
    active
      ? row('Fenêtre sensible', 'active · entrées déconseillées', 'bad')
      : row('Fenêtre sensible', 'aucune', 'ok'),
  );
  if (soon && !active) {
    parts.push(
      row('Pré-alerte', `${soon.label} · ${formatCountdown(soon.epochSeconds - nowSeconds)}`, 'warn'),
    );
  }
  parts.push(
    `<p class="tiny" style="margin:8px 0 0"><button id="news-more" class="link">${
      showAll ? 'Voir moins' : 'Voir tout'
    }</button></p>`,
  );
  box.innerHTML = parts.join('');
  const more = el('news-more');
  if (more) {
    more.onclick = () => {
      state.newsAll = !showAll;
      renderNews();
    };
  }
}

function checkPreAlert() {
  const nowSeconds = now();
  const soon = blackoutAt(nowSeconds, 60);
  if (!soon || state.lastPreAlert === soon.key) return;
  state.lastPreAlert = soon.key;
  announce(`Annonce ${soon.label} dans ${formatCountdown(soon.epochSeconds - nowSeconds)}. Evitez d'entrer.`);
  toast(`Annonce ${soon.label} dans moins d'une heure.`, 'warn');
}

/** Dernier passage du robot, lu sur l'API publique GitHub (aucune clé nécessaire). */
async function refreshRobotState() {
  if (Date.now() - (state.robotFetchedAt || 0) < 60000) return;
  state.robotFetchedAt = Date.now();
  try {
    const response = await fetch(
      'https://api.github.com/repos/customerservicefor032-oss/Trading/actions/workflows/watch.yml/runs?per_page=1',
      { headers: { Accept: 'application/vnd.github+json' } },
    );
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const run = data.workflow_runs?.[0];
    state.robot = run
      ? {
          at: Math.floor(new Date(run.updated_at || run.created_at).getTime() / 1000),
          status: run.status,
          conclusion: run.conclusion,
          event: run.event,
        }
      : null;
  } catch (error) {
    state.robotError = error.message;
  }
  checkRobot();
  renderPushState();
}

/** Prévient une fois par jour si le robot 24/7 ne tourne plus pendant la session. */
function checkRobot() {
  if (!state.robot) return;
  const ageMin = (now() - state.robot.at) / 60;
  if (ageMin < 120 || sessionOf(now()) !== SESSIONS.NEWYORK) return;
  const day = nyDayKey(now());
  if (state.robotMutedDay === day) return;
  state.robotMutedDay = day;
  persist('gsp.robot.muted', day);
  toast(`Robot 24/7 muet depuis ${Math.round(ageMin)} min : alerte écran verrouillé indisponible.`, 'bad');
  if (state.settings.notif) {
    showNotification(
      'Robot 24/7 muet',
      `Aucun passage depuis ${Math.round(ageMin)} minutes. Sans robot, aucune alerte quand le téléphone est verrouillé.`,
      'gsp-robot-muet',
    ).catch(() => {});
  }
}

function robotLine() {
  if (state.robotError && !state.robot) return row('Robot', `état illisible (${state.robotError})`, 'warn');
  if (!state.robot) return row('Robot', 'aucun passage enregistré', 'bad');
  const age = Math.max(0, now() - state.robot.at);
  const minutes = Math.round(age / 60);
  const when = age < 3600 ? `il y a ${minutes} min` : `il y a ${Math.round(age / 3600)} h`;
  const mode = state.robot.event === 'schedule' ? 'automatique' : 'manuel';
  if (age > 7200) return row('Robot', `muet depuis ${Math.round(age / 3600)} h — vérifie GitHub Actions`, 'bad');
  if (state.robot.status !== 'completed') return row('Robot', `en cours (${mode})`, 'warn');
  const ok = state.robot.conclusion === 'success';
  return row('Robot', `${ok ? 'ok' : state.robot.conclusion} · ${when} · ${mode}`, ok ? 'ok' : 'bad');
}

function renderPushState() {
  const box = el('push-state');
  if (!box) return;
  const hasPush = 'PushManager' in window;
  box.innerHTML = [
    row('Ce navigateur', hasPush ? 'compatible' : 'incompatible', hasPush ? 'ok' : 'bad'),
    row('Abonnement', state.pushSubscription ? 'enregistré sur cet appareil' : 'aucun', state.pushSubscription ? 'ok' : 'warn'),
    robotLine(),
  ].join('');
  el('push-subscribe').textContent = state.pushSubscription
    ? 'RECOPIER L’ABONNEMENT'
    : 'ACTIVER LES ALERTES 24/7';
  if (state.pushSubscription) {
    el('push-output').hidden = false;
    el('push-json').value = JSON.stringify(state.pushSubscription);
    el('push-link').href = SUBSCRIPTION_SECRET_URL;
  }
}

async function enablePush() {
  try {
    const subscription = await subscribeToPush();
    state.pushSubscription = subscription;
    renderPushState();
    toast('Abonnement créé. Copie le texte et colle-le dans le secret PUSH_SUBSCRIPTION.', 'ok');
    log('Abonnement push créé.');
  } catch (error) {
    toast(error.message, 'bad');
    log(`Abonnement push : ${error.message}`);
  }
}

function render() {
  renderHeader();
  renderNews();
  checkPreAlert();
  if (state.tab === 'reglages') {
    renderPushState();
    renderDaily();
    refreshRobotState();
  }
  renderDecision();
  if (state.tab === 'signaux') renderSignals();
  if (state.tab === 'scalp') renderScalp();
  if (state.tab === 'graphique') renderChart();
  if (state.tab === 'journal') {
    renderJournal();
    renderStats();
  }
  if (state.tab === 'diagno') renderDiagno();
  if (state.tab === 'cfd') renderCfd();
}

/* ------------------------------------------------------------------ navigation */

function setTab(tab) {
  state.tab = tab;
  for (const section of document.querySelectorAll('[data-tab]')) {
    section.hidden = section.dataset.tab !== tab;
  }
  for (const button of document.querySelectorAll('nav button')) {
    button.classList.toggle('active', button.dataset.go === tab);
  }
  window.scrollTo({ top: 0 });
  render();
}

let wakeLock = null;

async function setWakeLock(wanted) {
  if (!('wakeLock' in navigator)) {
    toast("Garder l'écran allumé n'est pas disponible sur ce navigateur.", 'bad');
    return;
  }
  try {
    if (wanted) {
      wakeLock = await navigator.wakeLock.request('screen');
      toast('Écran maintenu allumé pendant la surveillance.', 'ok');
    } else if (wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch (error) {
    toast(`Écran : ${error.message}`, 'bad');
  }
}

/* ---------------------------------------------------------------------- client */

let client = null;
let pending = false;

function startWatch() {
  if (client) return;
  state.watch = true;
  client = new DerivClient({
    symbol: GOLD_SYMBOL,
    onStatus: (status, detail) => {
      state.conn = status;
      state.connDetail = detail || '';
      log(`Flux : ${status}${detail ? ` (${detail})` : ''}`);
      render();
    },
    onQuote: (quote) => {
      state.quote = quote;
      state.quoteAt = Date.now();
      const opened = applyTick(quote.price, quote.epochSeconds);
      scheduleLiveRender();
      if (opened || !state.lastAnalysisAt || Date.now() - state.lastAnalysisAt > 15000) {
        state.lastAnalysisAt = Date.now();
        recompute();
      }
    },
    onCandles: (tag, candles) => {
      if (tag === 'M5') state.m5 = candles;
      if (tag === 'M15') state.m15 = candles;
      log(`Bougies ${tag} : ${candles.length}`);
      recompute();
    },
    onSymbols: (symbols) => {
      state.symbols = symbols;
    },
    onError: (message) => log(message),
  });
  client.start();
  clearInterval(state.historyTimer);
  state.historyTimer = setInterval(() => {
    if (client) client.requestHistory();
  }, 300000);
  log('Surveillance démarrée.');
  render();
}

function stopWatch() {
  state.watch = false;
  clearInterval(state.historyTimer);
  if (client) {
    client.stop();
    client = null;
  }
  state.conn = 'IDLE';
  log('Surveillance arrêtée.');
  render();
}

/* --------------------------------------------------------------------- démarrage */

function wire() {
  el('start').addEventListener('click', startWatch);
  el('stop').addEventListener('click', stopWatch);
  el('notif-enable').addEventListener('click', enableNotifications);
  el('notif-test').addEventListener('click', testNotification);
  el('voice-test').addEventListener('click', testVoice);
  el('alert-test')?.addEventListener('click', testAlert);

  for (const button of document.querySelectorAll('nav button')) {
    button.addEventListener('click', () => setTab(button.dataset.go));
  }

  el('chart-tf').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-tf]');
    if (!button) return;
    state.chartTf = Number(button.dataset.tf);
    for (const b of el('chart-tf').children) b.classList.toggle('active', b === button);
    renderChart();
  });

  wireChart();

  el('mode-select').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-mode]');
    if (!button) return;
    state.mode = button.dataset.mode;
    for (const b of el('mode-select').children) b.classList.toggle('active', b === button);
    renderScalp();
  });

  el('capital').addEventListener('input', (event) => {
    const value = Number(event.target.value);
    if (Number.isFinite(value) && value > 0) {
      state.settings.capital = value;
      persist(STORAGE.settings, state.settings);
      recompute();
    }
  });

  el('account-type').addEventListener('change', (event) => {
    state.settings.accountType = event.target.value === 'standard' ? 'standard' : 'cent';
    /* La taille de contrat suit le type de compte, puis reste modifiable. */
    state.settings.contractSize = state.settings.accountType === 'cent' ? 1 : 100;
    el('contract-size').value = state.settings.contractSize;
    persist(STORAGE.settings, state.settings);
    recompute();
    render();
  });

  el('contract-size').addEventListener('input', (event) => {
    const value = Number(event.target.value);
    if (Number.isFinite(value) && value > 0) {
      state.settings.contractSize = value;
      persist(STORAGE.settings, state.settings);
      recompute();
    }
  });

  el('risk').addEventListener('input', (event) => {
    const value = Number(event.target.value);
    if (Number.isFinite(value) && value > 0) {
      state.settings.risk = value;
      persist(STORAGE.settings, state.settings);
      recompute();
    }
  });

  el('alert-confirmed').addEventListener('change', (event) => {
    state.settings.alertConfirmed = event.target.checked;
    persist(STORAGE.settings, state.settings);
  });

  el('daily-stop').addEventListener('change', (event) => {
    state.settings.dailyStop = event.target.checked;
    persist(STORAGE.settings, state.settings);
    renderDaily();
  });

  el('alert-follow').addEventListener('change', (event) => {
    state.settings.alertFollowUp = event.target.checked;
    persist(STORAGE.settings, state.settings);
  });

  el('max-open').addEventListener('input', (event) => {
    const value = Math.round(Number(event.target.value));
    if (Number.isFinite(value) && value >= 1 && value <= 5) {
      state.settings.maxOpenTrades = value;
      persist(STORAGE.settings, state.settings);
      recompute();
    }
  });

  el('slippage').addEventListener('input', (event) => {
    const value = Number(event.target.value);
    if (Number.isFinite(value) && value >= 0) {
      state.settings.slippageUsd = value;
      persist(STORAGE.settings, state.settings);
      recompute();
    }
  });

  el('alert-potential').addEventListener('change', (event) => {
    state.settings.alertPotential = event.target.checked;
    persist(STORAGE.settings, state.settings);
  });

  el('alert-voice').addEventListener('change', (event) => {
    state.settings.voice = event.target.checked;
    persist(STORAGE.settings, state.settings);
    el('voice').classList.toggle('on', state.settings.voice);
  });

  el('voice').addEventListener('click', () => {
    state.settings.voice = !state.settings.voice;
    persist(STORAGE.settings, state.settings);
    el('alert-voice').checked = state.settings.voice;
  el('wake-lock').checked = Boolean(state.settings.wakeLock);
    el('voice').classList.toggle('on', state.settings.voice);
    if (state.settings.voice) announce('Annonce vocale activée.');
  });

  el('signals').addEventListener('click', async (event) => {
    if (event.target.id !== 'copy-levels') return;
    const signal = state.decision?.signal;
    if (!signal) return;
    const text = [
      `XAUUSD ${signal.direction}`,
      `Entrée ${nf(signal.levels.entry)}`,
      `Stop ${nf(signal.levels.stopLoss)}`,
      `TP1 ${nf(signal.levels.tp1)}`,
      `TP2 ${nf(signal.levels.tp2)}`,
      `TP3 ${nf(signal.levels.tp3)}`,
    ].join(' · ');
    try {
      await navigator.clipboard.writeText(text);
      toast('Niveaux copiés dans le presse-papiers.', 'ok');
    } catch {
      toast('Copie refusée par le navigateur.', 'bad');
    }
  });

  el('wake-lock').addEventListener('change', (event) => {
    state.settings.wakeLock = event.target.checked;
    persist(STORAGE.settings, state.settings);
    setWakeLock(event.target.checked);
  });

  el('push-subscribe').addEventListener('click', enablePush);

  el('push-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(el('push-json').value);
      toast('Abonnement copié. Colle-le dans le secret PUSH_SUBSCRIPTION.', 'ok');
    } catch {
      el('push-json').select();
      toast('Sélectionne le texte et copie-le manuellement.', 'warn');
    }
  });

  el('session-mode').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-session]');
    if (!button) return;
    state.settings.sessionMode = button.dataset.session;
    for (const b of el('session-mode').children) b.classList.toggle('active', b === button);
    persist(STORAGE.settings, state.settings);
    toast(
      button.dataset.session === 'NY_ONLY'
        ? 'Session New York uniquement : 8 h – 17 h, heure de New York.'
        : 'Toutes les sessions autorisées (comportement V28).',
      'info',
    );
    recompute();
  });

  el('session-filter').addEventListener('change', (event) => {
    state.settings.sessionFilter = event.target.checked;
    persist(STORAGE.settings, state.settings);
    toast(event.target.checked ? 'Signaux de la session asiatique ignorés.' : 'Session asiatique autorisée.', 'info');
  });

  el('min-score').addEventListener('input', (event) => {
    const value = Number(event.target.value);
    if (Number.isFinite(value) && value >= 0 && value <= 100) {
      state.settings.minScore = value;
      persist(STORAGE.settings, state.settings);
    }
  });

  el('stats-run').addEventListener('click', runStats);
  for (const button of document.querySelectorAll('[data-stats-mode]')) {
    button.addEventListener('click', () => {
      state.stats.mode = button.dataset.statsMode;
      for (const other of document.querySelectorAll('[data-stats-mode]')) {
        other.classList.toggle('active', other === button);
      }
      runStats();
    });
  }

  el('journal-clear').addEventListener('click', () => {
    state.journal = [];
    persist(STORAGE.journal, state.journal);
    renderJournal();
  });
}

function boot() {
  load();
  el('capital').value = state.settings.capital;
  el('risk').value = state.settings.risk;
  el('account-type').value = state.settings.accountType || 'cent';
  el('contract-size').value = state.settings.contractSize || 1;
  el('alert-confirmed').checked = state.settings.alertConfirmed;
  el('alert-potential').checked = state.settings.alertPotential;
  el('alert-voice').checked = state.settings.voice;
  el('wake-lock').checked = Boolean(state.settings.wakeLock);
  el('session-filter').checked = state.settings.sessionFilter !== false;
  for (const b of el('session-mode').children) {
    b.classList.toggle('active', b.dataset.session === (state.settings.sessionMode || 'NY_ONLY'));
  }
  el('min-score').value = state.settings.minScore || 0;
  el('daily-stop').checked = state.settings.dailyStop !== false;
  el('alert-follow').checked = state.settings.alertFollowUp !== false;
  el('max-open').value = state.settings.maxOpenTrades ?? 1;
  el('slippage').value = state.settings.slippageUsd ?? 0.2;
  el('voice').classList.toggle('on', state.settings.voice);
  el('version').textContent = `GoldSniperPro ${VERSION} — moteur identique à l'APK (mêmes seuils, mêmes refus).`;
  wire();
  render();
  document.addEventListener('pointerdown', unlockSpeech, { once: true });
  document.addEventListener('keydown', unlockSpeech, { once: true });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (state.settings.wakeLock) setWakeLock(true);
    if (!state.watch) return;
    // Au retour dans l'app : la socket a pu être coupée pendant la veille.
    if (!client || !client.isOpen()) {
      if (client) {
        client.stop();
        client = null;
      }
      startWatch();
      log('Retour dans l’app : flux relancé.');
    } else {
      client.requestHistory();
      log('Retour dans l’app : historique rafraîchi.');
    }
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('sw.js', { updateViaCache: 'none' })
      .then((registration) => registration.update())
      .catch((error) => log(`Service worker : ${error.message}`));
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      log('Nouvelle version active : recharge la page si un écran semble figé.');
    });
  }
  startWatch();
  currentSubscription()
    .then((subscription) => {
      state.pushSubscription = subscription;
      if (subscription) log('Abonnement push déjà présent sur cet appareil.');
    })
    .catch(() => {})
    .finally(() => {
      if (state.tab === 'reglages') {
    renderPushState();
    renderDaily();
    refreshRobotState();
  }
    });
}

boot();
