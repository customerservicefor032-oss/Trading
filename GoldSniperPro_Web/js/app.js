import { trailingStop } from './trailing.js';
import { DerivClient, GOLD_SYMBOL } from './deriv.js';
import {
  DEFAULT_SETTINGS,
  MARKET_CLOSED_SECONDS,
  MAX_QUOTE_AGE_SECONDS,
  REFUSAL_LABELS,
  adx,
  atr,
  ema,
  evaluate,
  fmt,
  levelsFor,
  sizePosition,
} from './engine.js';
import { ARBITRATION, CONFLIT_TEXTE, REGIMES, arbitrate, regimeFor } from './regime_arbiter.js';
import { PR_STATES, evaluatePullbackRejet, prAlertKey } from './pullback_rejet.js';
import { PLAN_STATES, advancePlan, closeClock, evaluatePlan, lotCalculation, manualLotRisk } from './plan.js';
import { TP_DEFAULTS, TP_LABEL, TP_STATES, evaluateTrendPullback, laboModuleSignal, laboResolve, laboStats, lotRisk, normalizeJournal } from './trend_pullback.js';
import { PR_FORWARD_MAX, prForwardRecord, prForwardResolve, prForwardStamp, prForwardText } from './pr_forward.js';
import { PR_NOTIF_MODES, PR_NOTIF_TAG, createPrNotifState, nextPrNotification, prNotificationText } from './pr_notify.js';
import { RANGE_STATES, evaluateRangeRejet } from './range_rejet.js';
import { scoreV2 } from './score_v2.js';
import { SCALP_MODES, SCALP_NOTIF_TAG, createScalpNotifState, nextScalpNotification, scalpNotificationText } from './scalp_notify.js';
import { blackoutAt, formatCountdown, stampMada, upcomingEvents } from './news.js';
import { BREAKEVEN, TRACK_HORIZON, divergenceFor, isMarketClosed, manageSignal, replay, resolveTrade, summarizeTracking } from './stats.js';
import { SESSIONS, nyDayKey, nyLabel, sessionOf } from './session.js';
import { buildAlert, shouldAlert } from './alerts.js';
import {
  currentSubscription,
  subscribeToPush,
  SUBSCRIPTION_SECRET_URL,
} from './push.js';
import {
  ageLabel,
  clearMessage,
  exportContent,
  freshnessLevel,
  isLive,
  isStalled,
  parseNumber,
  stampName,
} from './ui.js';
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
/* Moteur unique : l'ancien moteur est arrêté. Aucun de ses signaux n'est écrit,
   journalisé, notifié ni compté. Seule la lecture de son journal reste. */
const LEGACY_ENGINE = false;

const STORAGE = {
  settings: 'gsp.settings.v2',
  journal: 'gsp.journal.v2',
  tracking: 'gsp.tracking.v2',
  counters: 'gsp.counters.v2',
  prNotif: 'gsp.prnotif.v1',
  scalpNotif: 'gsp.scalpnotif.v1',
  prForward: 'gsp.prforward.v1',
  labo: 'gsp.labo.v1',
};

const state = {
  tab: 'accueil',
  watch: false,
  conn: 'IDLE',
  connDetail: '',
  quote: null,
  quoteAt: 0,
  connAt: 0,
  persistState: null,
  marketClosedSince: null,
  reopenedAt: null,
  stallStreak: 0,
  m1: [],
  m5: [],
  m15: [],
  h1: [],
  pr: null,
  lastPrKey: null,
  prNotif: createPrNotifState(),
  h4: [],
  range: null,
  scalp: null,
  scalpNotif: createScalpNotifState(),
  symbols: [],
  decision: null,
  analysis: {},
  plan: {},
  planMemo: {},
  tp: null,
  labo: [],
  tpMemo: null,
  mode: 'M15_SCALPING',
  chartTf: 300,
  chartView: { offset: 0, count: 90 },
  logs: [],
  journal: [],
  tracking: [],
  lastAlertKey: null,
  lastRiskyKey: null,
  counters: { lastCandle: null, byCode: {}, scoreBuckets: {} },
  quotaWarned: false,
  robotMutedDay: null,
  settings: {
    capital: 200,
    risk: 10,
    accountType: 'cent',
    notif: false,
    alertConfirmed: true,
    alertPotential: false,
    notifyRiskyEntry: false,
    voice: false,
    sessionFilter: true,
    sessionMode: 'ALL',
    minScore: 0,
    newsWindow: 30,
    slippageUsd: 0.2,
    lotManuel: 0.01,
    spreadMax: 0.8,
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
/* Une note absente s'affiche « — », pas « 0 » : l'absence de mesure n'est pas
   une mauvaise note. */
/* Deux confirmations dans le meme sens a moins de 30 min d'ecart decrivent la
   meme entree, pas une nouvelle. */
const CONFIRM_ALERT_COOLDOWN_MS = 30 * 60 * 1000;

/* Le signal porte l'objet de score, la carte affiche son total. */
  const signalScore = (s) => (s && s.score && typeof s.score === 'object' ? s.score.total : s && s.score);

  /* Le labo 12 mois ne valide aucune variante du rejet de range : le signal
   reste affiche, mais jamais presente comme une entree. A retirer le jour
   ou une variante passe les quatre criteres. */
const RANGE_LAB_VERDICT = 'NON VALIDÉ · labo 12 mois : -0,168 R/trade';

const scoreLabel = (value) =>
  value == null || !Number.isFinite(Number(value)) ? '—' : String(Math.round(Number(value)));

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
    if (!state.settings.prNotifMode) state.settings.prNotifMode = PR_NOTIF_MODES.ALL;
    if (!state.settings.scalpNotifMode) state.settings.scalpNotifMode = SCALP_MODES.ALL;
  if (typeof state.settings.rangeNotif !== 'boolean') state.settings.rangeNotif = false;
    /* Migration douce : aucune entrée perdue, champs neufs à leur valeur par défaut. */
    state.journal = normalizeJournal(JSON.parse(localStorage.getItem(STORAGE.journal) || '[]'));
    state.labo = JSON.parse(localStorage.getItem(STORAGE.labo) || '[]');
    state.tracking = JSON.parse(localStorage.getItem(STORAGE.tracking) || '[]');
      state.prForward = JSON.parse(localStorage.getItem(STORAGE.prForward) || '[]');
    state.prNotif = createPrNotifState(JSON.parse(localStorage.getItem(STORAGE.prNotif) || 'null'));
    state.scalpNotif = createScalpNotifState(JSON.parse(localStorage.getItem(STORAGE.scalpNotif) || 'null'));
    const counters = JSON.parse(localStorage.getItem(STORAGE.counters) || 'null');
    if (counters) state.counters = { lastCandle: null, byCode: {}, scoreBuckets: {}, ...counters };
    state.robotMutedDay = JSON.parse(localStorage.getItem('gsp.robot.muted') || 'null');
  } catch {
    /* stockage indisponible */
  }
}

function persist(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    if (!state.quotaWarned) {
      state.quotaWarned = true;
      toast("Stockage local plein : le journal n'est plus enregistré. Exporte puis vide-le.", 'bad');
    }
    return false;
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

async function showNotification(title, body, tag = 'gsp', extra = {}) {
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
    ...extra,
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
    state: 'CONDITIONS RÉUNIES',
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

/** Construit l'entrée de journal d'un signal confirmé, alertable ou non. */
function buildJournalEntry(snapshot, eligible, rejectReason) {
  const levels = snapshot.levels;
  const sizing = (levels && levels.sizing) || null;
  return {
    /* Anti-doublon : sens + bougie déclencheuse. Le mode n'entre plus dans la
       clé : depuis le moteur unique, les deux modes donnent le même signal. */
    id: `${snapshot.direction}|${snapshot.triggerCandleEpoch}`,
    at: now(),
    trigger: snapshot.triggerCandleEpoch,
    mode: 'CONDITIONS RÉUNIES',
    engineMode: snapshot.mode.label,
    regime: Number.isFinite(state.adxM15) ? (state.adxM15 < 20 ? 'RANGE' : 'TENDANCE') : 'RÉGIME ?',
    direction: snapshot.direction,
    state: snapshot.state,
    score: snapshot.score,
    factors: (snapshot.factors || []).map((f) => ({ label: f.label, points: f.points, maxPoints: f.maxPoints })),
    /* Prix d'entrée du signal : c'est celui qui sert réellement au SL et aux TP. */
    entry: levels ? levels.entry : null,
    stop: levels ? levels.stopLoss : null,
    tp1: levels ? levels.tp1 : null,
    tp2: levels ? levels.tp2 : null,
    tp3: levels ? levels.tp3 : null,
    adx: snapshot.adx ?? null,
    rsi: snapshot.rsi ?? null,
    atr: snapshot.atr ?? null,
    spread: snapshot.spread ?? null,
    lot: sizing ? sizing.lots : null,
    riskUsd: sizing ? sizing.riskUsedReal : null,
    riskPct: sizing ? sizing.riskPct : null,
    capital: sizing ? sizing.capitalDisplay : null,
    capitalReal: sizing ? sizing.capitalReal : null,
    unit: sizing ? sizing.unit : null,
    accountType: sizing ? sizing.accountType : null,
    contractSize: sizing ? sizing.tailleContrat : null,
    alertEligible: eligible,
    alertRejectReason: rejectReason,
  };
}

function addJournal(entry) {
  const index = state.journal.findIndex((e) => e.id === entry.id);
  if (index >= 0) state.journal[index] = { ...state.journal[index], ...entry };
  else {
    state.journal.unshift(entry);
    state.journal = state.journal.slice(0, 300);
  }
  persist(STORAGE.journal, state.journal);
  return entry;
}

/* --------------------------------------------------- suivi du résultat des alertes */

const TRACK_EXPIRY_SECONDS = 4 * 3600;

/** Enregistre un signal pour mesurer ce qu'il devient, alertable ou non. */
function trackStart(entry) {
  if (state.tracking.some((t) => t.id === entry.id)) return;
  state.tracking.unshift({
    ...entry,
    status: 'open',
    resultR1: null,
    resultR2: null,
    resultR3: null,
    resultRManaged: null,
    mfeR: null,
    maeR: null,
    bars: 0,
    exitAt: null,
    exitPrice: null,
    gapDetected: false,
  });
  state.tracking = state.tracking.slice(0, 300);
  persist(STORAGE.tracking, state.tracking);
}

/** Recalcule le résultat des trades encore ouverts sur les bougies clôturées. */
function trackUpdate() {
  if (!state.tracking.length || !state.m5.length) return;
  const closedBefore = now() - 300;
  const closed = state.m5.filter((c) => c.epochSeconds <= closedBefore);
  if (!closed.length) return;
  const oldest = closed[0].epochSeconds;
  let changed = false;

  for (const trade of state.tracking) {
    if (trade.status !== 'open') continue;

    /* Aucun TP ni SL touché après 4 h : la position suivie expire et libère le
       slot, sinon elle bloquerait les signaux en silence. */
    if (trade.trigger && now() - trade.trigger >= TRACK_EXPIRY_SECONDS) {
      const last = closed[closed.length - 1];
      const risk = Math.abs(trade.entry - trade.stop);
      trade.status = 'expired';
      trade.expiredBy = '4 h sans TP ni SL';
      trade.exitAt = now();
      trade.exitPrice = last ? last.close : null;
      if (last && risk > 0) {
        const r = ((last.close - trade.entry) * (trade.direction === 'BUY' ? 1 : -1)) / risk;
        trade.resultR1 = r;
        trade.resultR2 = r;
        trade.resultR3 = r;
        trade.resultRManaged = r;
      }
      changed = true;
      continue;
    }

    /* Les bougies qui suivent le déclencheur sont sorties du buffer : le
       résultat est inconnu, jamais compté comme gagnant ou perdant. */
    if (trade.trigger + 300 < oldest) {
      trade.status = 'unknown';
      trade.gapDetected = true;
      changed = true;
      continue;
    }

    const forward = closed.filter((c) => c.epochSeconds > trade.trigger);
    if (!forward.length) continue;

    const outcome = resolveTrade(trade, forward, TRACK_HORIZON);
    if (!outcome) continue;

    /* Trou de données alors que le marché était ouvert : on ne sait pas ce qui
       s'est passé, le trade ne compte ni comme gagnant ni comme perdant. */
    if (outcome.status === 'unknown') {
      trade.status = 'unknown';
      trade.gapDetected = true;
      changed = true;
      continue;
    }

    trade.status = outcome.status;
    trade.resultR1 = outcome.resultR1;
    trade.resultR2 = outcome.resultR2;
    trade.resultR3 = outcome.resultR3;
    trade.resultRManaged = outcome.resultRManaged;
    trade.mfeR = outcome.mfeR;
    trade.maeR = outcome.maeR;
    trade.bars = outcome.bars;
    trade.exitAt = outcome.exitAt;
    trade.exitPrice = outcome.exitPrice;
    trade.tp1Hit = outcome.tp1Hit;
    trade.tp2Hit = outcome.tp2Hit;
    trade.tp3Hit = outcome.tp3Hit;
    trade.stopHit = outcome.stopHit;
    trade.stopAtEntry = outcome.stopAtEntry;
    trade.crossedClosure = Boolean(outcome.crossedClosure);
    changed = true;
    if (outcome.status !== 'open') notifyOutcome(trade);
  }
  if (changed) persist(STORAGE.tracking, state.tracking);
}

/** Pertes du jour de trading courant, en heure de New York. */
function dailyLosses() {
  const today = nyDayKey(now());
  return state.tracking.filter(
    (t) => t.alertEligible !== false && t.status === 'loss' && t.exitAt && nyDayKey(t.exitAt) === today,
  ).length;
}

/** Age de la position suivie qui occupe le slot, pour dire pourquoi un signal est retenu. */
function openAgeLabel() {
  const open = state.tracking.find((t) => t.alertEligible !== false && t.status === 'open');
  if (!open || !open.trigger) return '';
  return ` depuis ${Math.max(1, Math.round((now() - open.trigger) / 60))} min`;
}

function openTrades() {
  /* Seules les alertes réellement envoyées occupent un slot : un signal
     journalisé mais non alertable ne doit pas bloquer le suivant. */
  return state.tracking.filter((t) => t.alertEligible !== false && t.status === 'open').length;
}

function dailyBlocked() {
  if (!state.settings.dailyStop) return false;
  return dailyLosses() >= (state.settings.dailyMaxLosses ?? 2);
}

/** Prévient quand le signal se termine : objectif, stop ou expiration. */
function notifyOutcome(trade) {
  if (!LEGACY_ENGINE) return;
  if (!state.settings.alertFollowUp) return;
  if (trade.alertEligible === false) return;
  const win = trade.status === 'win';
  const loss = trade.status === 'loss';
  const label = win ? (trade.tp3Hit ? 'TP3 touché' : trade.tp2Hit ? 'TP2 touché' : 'TP1 touché') : loss ? 'Stop touché' : 'Expiré sans suite';
  const r = trade.resultRManaged ?? 0;
  const result = `${r > 0 ? '+' : ''}${nf(r, 2)} R`;
  const title = `${label} · XAUUSD ${trade.mode} · ${result}`;
  const body = `Entrée ${nf(trade.entry)} · SL ${nf(trade.stop)} · TP1 ${nf(trade.tp1)} · ${nyLabel(trade.exitAt)}`;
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

  /* Rien à journaliser tant que le moteur n'a pas émis de signal confirmé. */
  if (snapshot.state !== 'CONFIRMÉ' || !snapshot.levels) {
    state.lastSkipped = {
      at: now(),
      reason: `${snapshot.state === 'ATTENDRE' ? 'Attente' : 'Potentiel non confirmé'} : ${snapshot.reasons[0] || 'configuration incomplète'}`,
      title: `${snapshot.mode.label} · ${snapshot.direction}`,
    };
    if (snapshot.state === 'POTENTIEL') {
      const levels = snapshot.potentialLevels;
      if (snapshot.potentialTier === 'risky' && levels && state.settings.notifyRiskyEntry) {
        /* Une notification par sens et par quart d'heure : un setup qui dure
           plusieurs bougies ne doit pas sonner à chaque clôture. */
        const key = `${snapshot.direction}|${Math.floor(snapshot.triggerCandleEpoch / 900)}`;
        if (state.lastRiskyKey !== key) {
          state.lastRiskyKey = key;
          const body =
            `Entrée ${nf(levels.entry)} · SL ${nf(levels.stopLoss)} · ` +
            `TP1 ${nf(levels.tp1)} · TP2 ${nf(levels.tp2)} · TP3 ${nf(levels.tp3)} · ` +
            `score ${scoreLabel(snapshot.score)} · non confirmé`;
          showNotification(`${snapshot.direction} potentiel — entrée possible avec risque`, body, `gsp-risky-${key}`).catch(
            () => {},
          );
          toast(`${snapshot.direction} potentiel notifié (entrée possible avec risque).`, 'info');
        }
      } else if (state.settings.alertPotential) {
        toast(`${snapshot.direction} potentiel — non confirmé, aucune notification envoyée.`, 'info');
      }
    }
    return;
  }

  /* Anti-doublon : sens + bougie déclencheuse, sans le mode. Le moteur confirme
     à chaque bougie d'une tendance : les envois sont aussi bornés par sens. */
  const key = `${snapshot.direction}|${snapshot.triggerCandleEpoch}`;
  if (state.lastAlertKey === key) return;
  const sameSideAt = (state.lastAlertAt && state.lastAlertAt[snapshot.direction]) || 0;
  if (now() - sameSideAt < CONFIRM_ALERT_COOLDOWN_MS) return;
  state.lastAlertKey = key;

  const news = blackoutAt(now(), state.settings.newsWindow ?? 30);
  const blocked = dailyBlocked();
  const maxOpen = state.settings.maxOpenTrades ?? 1;
  const slotsBlocked = openTrades() >= maxOpen;
  const session = sessionOf(snapshot.triggerCandleEpoch);

  /* Un seul régime actif : en range M15, le moteur tendance ne peut pas
     envoyer d'entrée, et un désaccord entre les deux modules bloque tout. */
  const arbRangeDir = rangeSignalDirection();
  const arb = arbitrate({
    adxM15: state.adxM15,
    feedActive: feedActiveNow(),
    trend: { confirmed: true, direction: snapshot.direction, score: snapshot.score },
    range: { signal: Boolean(arbRangeDir), direction: arbRangeDir },
  });
  const arbBlock =
    arb.state === ARBITRATION.SIGNAL && arb.source === 'TENDANCE'
      ? null
      : `${arb.reason} — entrée tendance bloquée`;

  const eligible =
    !arbBlock &&
    shouldAlert(snapshot, state.settings, {
      newsBlocked: Boolean(news),
      dailyBlocked: blocked,
      slotsBlocked,
    });

  const rejectReason = eligible
    ? null
    : arbBlock
      ? arbBlock
      : news
      ? `Annonce ${news.label}`
      : blocked
        ? `Coupure : ${dailyLosses()} pertes aujourd'hui (limite ${state.settings.dailyMaxLosses})`
        : slotsBlocked
          ? `Position suivie en cours (${openTrades()}/${maxOpen})${openAgeLabel()} : signaux bloqués`
          : state.settings.sessionMode === 'NY_ONLY' && session !== SESSIONS.NEWYORK
            ? `Hors session New York (${session})`
            : state.settings.sessionFilter && session === SESSIONS.ASIE
              ? 'Session asiatique'
              : snapshot.score < (state.settings.minScore || 0)
                ? `Score ${scoreLabel(snapshot.score)} < ${state.settings.minScore}`
                : 'Alertes désactivées';

  /* Tout signal valide est journalisé et suivi, même si l'alerte est refusée :
     c'est ce qui permet de comparer « tous les signaux » et « alertes envoyées ». */
  const entry = addJournal(buildJournalEntry(snapshot, eligible, rejectReason));
  trackStart(entry);

  if (!eligible) {
    state.lastSkipped = {
      at: now(),
      reason: rejectReason,
      title: `${snapshot.mode.label} · ${snapshot.direction}`,
    };
    return;
  }

  /* Le delai ne court qu'a partir d'une alerte reellement envoyee : un refus
     (annonce, position ouverte, session) ne doit pas bloquer les 30 min suivantes. */
  state.lastAlertAt = { ...(state.lastAlertAt || {}), [snapshot.direction]: now() };

  const alert = buildAlert(snapshot);
  state.lastAlert = { title: alert.title, body: alert.body, at: now(), direction: alert.direction };
  beep('signal');
  toast(`${alert.title} — ${alert.body}`, alert.direction === 'BUY' ? 'ok' : 'bad');
  if (state.settings.notif) {
    showNotification(alert.title, alert.body, `gsp-${snapshot.direction}-${snapshot.triggerCandleEpoch}`).catch((error) => {
      state.notifError = error.message;
    });
  }
  announce(alert.voice);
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

const COUNTER_CODES = {
  MARCHE_FERME: 'MARCHE_FERME',
  DONNEES_PERIMEES: 'DONNEES_PERIMEES',
  COTATION: 'COTATION',
  SPREAD: 'SPREAD',
  ADX: 'ADX',
  RSI: 'RSI',
  SCORE: 'SCORE',
  HORS_SESSION: 'SESSION',
  CAPITAL_INSUFFISANT: 'CAPITAL_INSUFFISANT',
  SCORE_INVALIDE: 'SCORE_INVALIDE',
};

const COUNTER_ORDER = [
  'MARCHE_FERME',
  'DONNEES_PERIMEES',
  'COTATION',
  'SPREAD',
  'ADX',
  'RSI',
  'SCORE',
  'SESSION',
  'CAPITAL_INSUFFISANT',
  'SCORE_INVALIDE',
  'AUTRE',
];

const COUNTER_LABELS = {
  MARCHE_FERME: 'Marché fermé',
  DONNEES_PERIMEES: 'Données périmées',
  COTATION: 'Aucune cotation',
  SPREAD: 'Spread trop large',
  ADX: 'ADX insuffisant',
  RSI: 'RSI hors zone',
  SCORE: 'Score insuffisant',
  SESSION: 'Hors session',
  CAPITAL_INSUFFISANT: 'Capital insuffisant',
  SCORE_INVALIDE: 'Score invalide',
  AUTRE: 'Autre motif',
};

/** Un refus compté par bougie M5 clôturée, jamais à chaque rafraîchissement. */
function countRefusal(decision, nowSeconds) {
  if (!decision || decision.type !== 'no_signal') return;
  const lastClosed = state.m5.filter((c) => c.epochSeconds + 300 <= nowSeconds).at(-1);
  if (!lastClosed || state.counters.lastCandle === lastClosed.epochSeconds) return;
  state.counters.lastCandle = lastClosed.epochSeconds;
  const code = COUNTER_CODES[decision.code] || 'AUTRE';
  state.counters.byCode[code] = (state.counters.byCode[code] || 0) + 1;
  if (code === 'SCORE') {
    const score = Number(decision.snapshot && decision.snapshot.score);
    const bucket = !Number.isFinite(score) ? 'inconnu' : score >= 40 ? '40-49' : score >= 30 ? '30-39' : 'moins30';
    state.counters.scoreBuckets[bucket] = (state.counters.scoreBuckets[bucket] || 0) + 1;
  }
  persist(STORAGE.counters, state.counters);
}

/* --------------------------------------- module Pullback + Rejet (H1 / M15 / M1) */

/** Risque en devise pour 0,01 lot, avec la taille de contrat deja utilisee par l'app. */
function riskFor001(result) {
  const distance = Math.abs(result.levels.entry - result.levels.stopLoss);
  const plan = sizePosition({
    capital: state.settings.capital,
    riskPercent: state.settings.risk,
    accountType: state.settings.accountType,
    stopUsd: distance,
  });
  return { amount: 0.01 * distance * plan.tailleContrat, unit: plan.unit, plan };
}

/* Journal forward test : on consigne 3/4 et 4/4 tels quels, puis on suit le
   résultat en R jusqu'au TP ou au SL. Aucune règle du module n'est modifiée. */
function prForwardTrack() {
  const r = state.pr;
  if (r && r.levels && r.zone) {
    const record = prForwardRecord(r, now(), sessionOf(now()));
    if (record && !state.prForward.some((e) => e.id === record.id)) {
      state.prForward.unshift(record);
      state.prForward = state.prForward.slice(0, PR_FORWARD_MAX);
      persist(STORAGE.prForward, state.prForward);
    }
  }
  if (!state.prForward.length || !state.m5.length) return;
  const closed = state.m5.filter((c) => c.epochSeconds <= now() - 300);
  if (!closed.length) return;
  let changed = false;
  state.prForward = state.prForward.map((entry) => {
    if (entry.status !== 'open') return entry;
    const resolved = prForwardResolve(entry, closed);
    if (resolved !== entry) changed = true;
    return resolved;
  });
  if (changed) persist(STORAGE.prForward, state.prForward);
}

function prCard() {
  const r = state.pr;
  if (!r) return '';
  const boxes = [
    ['Sens H1', r.checklist.sensH1],
    ['Zone M15', r.checklist.zone],
    ['Rejet M1', r.checklist.rejet],
    ['BOS M1', r.checklist.bos],
  ];
  const marks = boxes.map(([label, done]) => `<li class="${done ? 'done' : ''}">${done ? '✔' : '✘'} ${label}</li>`).join('');
  const isSignal = r.state === PR_STATES.SIGNAL_BUY || r.state === PR_STATES.SIGNAL_SELL;
  const side = r.direction === 'BUY' ? 'buy' : r.direction === 'SELL' ? 'sell' : '';
  const badge = r.direction === 'BUY' ? 'ok' : r.direction === 'SELL' ? 'bad' : 'warn';
  const levels = r.levels
    ? `<div class="levels">
         <div class="row"><span>Entrée</span><span>${nf(r.levels.entry)}</span></div>
         <div class="row"><span>Stop Loss</span><span>${nf(r.levels.stopLoss)}</span></div>
         <div class="row"><span>TP (zone opposée)</span><span>${nf(r.levels.tp)}</span></div>
         <div class="row"><span>Ratio</span><span>${r.levels.ratio === null ? '—' : `${nf(r.levels.ratio)} R`}</span></div>
         <div class="row"><span>Risque 0,01 lot</span><span>${nf(riskFor001(r).amount)} ${riskFor001(r).unit}</span></div>
       </div>`
    : '';
  const zone = r.zone
    ? `<p class="muted tiny">Support ${nf(r.zone.support)} · Résistance ${nf(r.zone.resistance)} · zone BUY ${nf(r.zone.buy[0])}–${nf(r.zone.buy[1])} · zone SELL ${nf(r.zone.sell[0])}–${nf(r.zone.sell[1])}</p>`
    : '';
  const prices = `<p class="muted tiny">H1 ${nf(r.h1)} · M15 ${nf(r.m15)} · M1 ${nf(r.m1)}</p>`;
  const validity = isSignal && r.validUntilEpoch ? `<p class="muted tiny">Valable jusqu'à ${stamp(r.validUntilEpoch)} (3 bougies M1).</p>` : '';
      const forward = state.prForward || [];
      const forwardRows = forward.slice(0, 5).map((e) => {
        const outcome = e.status === 'open'
          ? 'en cours'
          : `${e.resultR >= 0 ? '+' : ''}${e.resultR.toFixed(2)} R (${e.status === 'tp' ? 'TP' : 'SL'})`;
        return `<li>${prForwardStamp(e.at)} · ${e.count}/4 ${e.direction} · ${outcome}</li>`;
      }).join('');
      const forwardHtml = `<div style="margin-top:10px">
          <h4 style="margin:0 0 4px">FORWARD TEST · ${forward.length} enregistrement(s)</h4>
          <p class="muted tiny">3/4 et 4/4 consignés tels quels, résultat suivi jusqu'au TP ou au SL. On accumule, on ne règle rien.</p>
          <ul class="checklist">${forwardRows || '<li class="muted">aucun enregistrement</li>'}</ul>
          <div class="row-buttons"><button class="ghost" id="pr-forward-export">EXPORTER LE FORWARD TEST</button></div>
        </div>`;
  return `
    <article class="card">
      <div class="card-head"><h3>PULLBACK + REJET</h3><span class="badge ${isSignal ? badge : 'warn'}">${r.direction || 'H1'}</span></div>
      <div class="pr-state ${side || 'idle'}">${m1LineLabel(r.state, state.plan && state.plan.PR)}</div>
      ${planBlock('PR')}
      <p class="muted tiny">M1 déclencheur · M15 zones · H1 sens</p>
      <ul class="checklist">${marks}</ul>
      ${zone}
      ${prices}
      ${levels}
      ${validity}
                    ${forwardHtml}
                    <p class="muted tiny">${r.reason}</p>
      <p class="tiny" style="margin-top:6px">Source Deriv, vérifier prix sur MT5 avant entrée. Écart Deriv/MT5 possible.</p>
      ${prNotifModeBar()}
      ${notifButton()}
    </article>`;
}

function notifButton() {
  const ctx = notifContext();
  if (state.settings.notif && ctx.permission === 'granted') return '';
  return `
    <div class="row-buttons">
      <button class="primary" id="pr-notif-on">ACTIVER LES NOTIFICATIONS</button>
      <button class="ghost" id="pr-notif-test">TESTER</button>
    </div>`;
}

async function testPrNotification() {
  try {
    await ensurePermission();
    state.settings.notif = true;
    persist(STORAGE.settings, state.settings);
    await showNotification(
      'SIGNAL TEST',
      'Pullback + Rejet — entrée 3600.00 · SL 3598.20 · TP 3604.00 · risque 1.80 $ pour 0.01 lot.',
      'gsp-pr-test',
    );
    state.notifError = '';
    toast('Notification de test envoyée.', 'ok');
  } catch (error) {
    state.notifError = error.message;
    toast(error.message, 'bad');
  }
  render();
}


/** Une notification par transition d'etat, meme tag, silence anti-spam. */
function publishPrNotification(result) {
  if (!result) return;
  const decision = nextPrNotification(state.prNotif, result.state, Date.now(), {
    mode: state.settings.prNotifMode || PR_NOTIF_MODES.ALL,
  });
  state.prNotif = decision.next;
  persist(STORAGE.prNotif, state.prNotif);
  if (!decision.notify) return;
  if (!state.settings.notif) return;
  /* Flux inactif : aucun signal ne part, donc aucune notification non plus. */
  if (!feedActiveNow()) return;

  let riskAmount = null;
  let riskUnit = '$';
  if (result.levels) {
    const risk = riskFor001(result);
    riskAmount = risk.amount;
    riskUnit = risk.unit;
  }
  const text = prNotificationText({ ...result, riskAmount, riskUnit });
  showNotification(text.title, text.body, PR_NOTIF_TAG, {
    silent: !text.sound,
    vibrate: text.sound ? [140, 70, 140] : [],
  }).catch((error) => {
    state.notifError = error.message;
  });
  if (text.sound && document.visibilityState === 'visible') beep('signal');
}

function prNotifModeBar() {
  const mode = state.settings.prNotifMode || PR_NOTIF_MODES.ALL;
  return `
    <div class="row-buttons" id="pr-mode-bar">
      <button class="${mode === 'all' ? 'primary' : 'ghost'}" data-pr-mode="all">Notif : Tous les états</button>
      <button class="${mode === 'signal' ? 'primary' : 'ghost'}" data-pr-mode="signal">Notif : Signal 4/4 seulement</button>
    </div>`;
}

function handlePullbackRejet(result) {
  if (!result) return;
  const isSignal = result.state === PR_STATES.SIGNAL_BUY || result.state === PR_STATES.SIGNAL_SELL;
  if (!isSignal) return;
  const key = prAlertKey(result);
  if (!key || state.lastPrKey === key) return;
  state.lastPrKey = key;

  const risk = riskFor001(result);
  const entry = {
    id: `PR|${result.direction}|${result.triggerCandleEpoch}`,
    at: now(),
    trigger: result.triggerCandleEpoch,
    mode: 'PULLBACK_REJET',
    direction: result.direction,
    state: 'CONDITIONS RÉUNIES',
    score: null,
    factors: [
      { label: 'Sens H1', points: 1, maxPoints: 1 },
      { label: 'Zone M15', points: 1, maxPoints: 1 },
      { label: 'Rejet M1', points: 1, maxPoints: 1 },
      { label: 'BOS M1', points: 1, maxPoints: 1 },
    ],
    entry: result.levels.entry,
    stop: result.levels.stopLoss,
    tp1: result.levels.tp,
    tp2: null,
    tp3: null,
    adx: null,
    rsi: null,
    atr: null,
    spread: state.quote ? state.quote.spread ?? null : null,
    lot: null,
    riskUsd: risk.amount,
    riskPct: null,
    capital: risk.plan.capitalDisplay,
    capitalReal: risk.plan.capitalReal,
    unit: risk.plan.unit,
    accountType: risk.plan.accountType,
    contractSize: risk.plan.tailleContrat,
    alertEligible: true,
    alertRejectReason: null,
  };
  const added = addJournal(entry);
  /* Le module n'a qu'un objectif : TP2 et TP3 prennent le meme niveau pour que le
     suivi existant mesure un resultat au lieu de lire un niveau absent. */
  trackStart({ ...added, tp2: entry.tp1, tp3: entry.tp1 });

  const body = `Entrée ${nf(result.levels.entry)} · SL ${nf(result.levels.stopLoss)} · TP ${nf(result.levels.tp)} · ${nf(result.levels.ratio)} R · risque ${nf(risk.amount)} ${risk.unit} pour 0,01 lot`;
  toast(`SIGNAL ${result.direction} — PULLBACK + REJET — ${body}`, result.direction === 'BUY' ? 'ok' : 'bad');
}

/* ------------------------------------- moteur scalp : trois niveaux et régime */

function plannedLevels(direction, snap, price) {
  const spread = state.quote ? state.quote.spread : 0.3;
  const stopUsd = Math.max(
    DEFAULT_SETTINGS.slAtrMultiplier * snap.atr,
    DEFAULT_SETTINGS.slSpreadMultiplier * spread,
    3 * spread,
  );
  const entry = Number.isFinite(price) ? price : snap.atr;
  return levelsFor({ direction, entry, stopUsd, settings: DEFAULT_SETTINGS });
}

/** Un seul ADX par timeframe, toujours etiquete. */
const tfLabel = (mode) => (mode === 'M15_SCALPING' ? 'M15' : 'M5');

function refusalLabel(code, mode) {
  const label = REFUSAL_LABELS[code] || code || 'ATTENTE';
  return code === 'ADX' ? `ADX ${tfLabel(mode)} insuffisant` : label;
}

/** Les raisons du moteur nomment l ADX sans timeframe : on l ajoute a l affichage. */
const tagReasons = (reasons, mode) =>
  (reasons || []).map((r) => String(r).replace(/^ADX /, `ADX ${tfLabel(mode)} `));

function feedActiveNow() {
  if (!state.quote || !state.m5.length) return false;
  if (now() - state.quote.epochSeconds > MAX_QUOTE_AGE_SECONDS) return false;
  return now() - state.m5[state.m5.length - 1].epochSeconds <= MARKET_CLOSED_SECONDS;
}

function rangeSignalDirection() {
  const r = state.range;
  if (!r) return null;
  if (r.state === RANGE_STATES.SIGNAL_BUY) return 'BUY';
  if (r.state === RANGE_STATES.SIGNAL_SELL) return 'SELL';
  return null;
}

function scalpView(adxM15) {
  const d = state.decision;
  const snap = (d && d.snapshot) || {};
  const score = Number.isFinite(snap.score) ? snap.score : null;
  const price = state.quote ? (state.quote.bid + state.quote.ask) / 2 : null;
  const regime = regimeFor(adxM15);
  const feed = feedActiveNow();
  const rangeDir = rangeSignalDirection();
  const trendConfirmed = Boolean(d && d.type === 'signal');
  const trendDir = trendConfirmed ? d.signal.direction : null;

  let v2 = null;
  if (snap.direction && Number.isFinite(snap.atr) && Number.isFinite(snap.emaSlow)) {
    v2 = scoreV2({ direction: snap.direction, atrValue: snap.atr, m15Atr: state.m15Atr, snapshot: snap, settings: DEFAULT_SETTINGS });
  }

  const arb = arbitrate({
    adxM15,
    feedActive: feed,
    trend: { confirmed: trendConfirmed, direction: trendDir, score },
    range: { signal: Boolean(rangeDir), direction: rangeDir },
  });

  let kind = 'rien';
  let direction = arb.direction;
  let levels = null;
  let reason = arb.reason;
  let triggerEpoch = snap.lastCandleEpoch ?? null;

  if (arb.state === ARBITRATION.CONFLIT) {
    kind = 'conflit';
    reason = arb.reason;
  } else if (arb.state === ARBITRATION.BLOQUE) {
    kind = 'bloque';
    reason = arb.reason;
  } else if (arb.state === ARBITRATION.SIGNAL && arb.source === 'RANGE') {
    kind = 'range_signal';
    levels = state.range.levels;
    triggerEpoch = (state.range.levels && state.range.levels.triggerCandleEpoch) || triggerEpoch;
  } else if (arb.state === ARBITRATION.SIGNAL && arb.source === 'TENDANCE') {
    kind = 'confirme';
    levels = d.signal.levels;
  } else if (regime === REGIMES.RANGE && state.range && state.range.state === RANGE_STATES.VEILLE) {
    kind = 'range_veille';
    direction = null;
  } else if (regime === REGIMES.TENDANCE && feed && snap.direction && score !== null && score >= 65 && score < 70) {
    kind = 'potentiel';
    direction = snap.direction;
    levels = Number.isFinite(snap.atr) ? plannedLevels(direction, snap, price) : null;
    reason = `Note ${score}/100 : potentiel, il manque ${70 - score} point(s). Aucune entrée.`;
  }

  const risk = kind === 'confirme' && levels ? riskFor001({ levels }).amount : null;

  return {
    kind,
    direction,
    score,
    scoreV2: v2 ? v2.total : null,
    levels,
    reason,
    regime,
    adxM15,
    adx: Number.isFinite(snap.adx) ? snap.adx : null,
    price,
    triggerEpoch,
    risk,
    feedActive: feed,
    trendDirection: snap.direction || null,
    trendScore: score,
    conflict: arb.state === ARBITRATION.CONFLIT,
    arb,
  };
}

/** Mode ombre : les 65-69 sont journalisés à part, jamais présentés comme signaux. */
function journalShadow(view) {
  if (!view || view.kind !== 'potentiel' || !view.direction) return;
  const snap = state.decision && state.decision.snapshot;
  if (!snap) return;
  const id = `OMBRE|${view.direction}|${snap.lastCandleEpoch}`;
  if (state.journal.some((e) => e.id === id)) return;
  const levels = view.levels || plannedLevels(view.direction, snap, view.price);
  const entry = {
    id,
    at: now(),
    trigger: snap.lastCandleEpoch,
    mode: 'OMBRE 65-69',
    regime: view.regime || 'RÉGIME ?',
    direction: view.direction,
    state: 'OMBRE',
    score: view.score,
    scoreV2: view.scoreV2,
    factors: [],
    entry: levels.entry,
    stop: levels.stopLoss,
    tp1: levels.tp1,
    tp2: levels.tp2,
    tp3: levels.tp3,
    adx: snap.adx ?? null,
    rsi: snap.rsi ?? null,
    atr: snap.atr ?? null,
    spread: state.quote ? state.quote.spread : null,
    lot: null,
    riskUsd: null,
    riskPct: null,
    capital: null,
    capitalReal: null,
    unit: null,
    accountType: null,
    contractSize: null,
    alertEligible: false,
    alertRejectReason: 'ombre 65-69 : pas d entree',
  };
  addJournal(entry);
  trackStart(entry);
}

function journalRangeSignal(view) {
  if (!view || view.kind !== 'range_signal' || !view.levels) return;
  const l = view.levels;
  const id = `RANGE|${view.direction}|${view.triggerEpoch}`;
  if (state.journal.some((e) => e.id === id)) return;
  const entry = {
    id,
    at: now(),
    trigger: view.triggerEpoch,
    mode: 'CONDITIONS RÉUNIES',
    regime: 'RANGE',
    direction: view.direction,
    state: 'SIGNAL',
    score: view.score,
    scoreV2: view.scoreV2,
    factors: [],
    entry: l.entry,
    stop: l.stopLoss,
    tp1: l.tp1,
    tp2: l.tp2,
    tp3: l.tp2,
    adx: view.adx ?? null,
    rsi: null,
    atr: null,
    spread: state.quote ? state.quote.spread : null,
    lot: null,
    riskUsd: null,
    riskPct: null,
    capital: null,
    capitalReal: null,
    unit: null,
    accountType: null,
    contractSize: null,
    alertEligible: true,
    alertRejectReason: '',
  };
  addJournal(entry);
  trackStart(entry);
}

function journalConflict(view) {
  if (!view || view.kind !== 'conflit') return;
  const d = state.decision;
  const snap = (d && d.snapshot) || {};
  const id = `CONFLIT|${view.trendDirection || '?'}|${snap.lastCandleEpoch}`;
  if (state.journal.some((e) => e.id === id)) return;
  addJournal({
    id,
    at: now(),
    trigger: snap.lastCandleEpoch,
    mode: 'CONFLIT',
    regime: view.regime,
    direction: view.trendDirection || 'NEUTRE',
    state: 'CONFLIT',
    score: view.score,
    scoreV2: view.scoreV2,
    factors: [],
    entry: null,
    stop: null,
    tp1: null,
    tp2: null,
    tp3: null,
    adx: view.adx ?? null,
    rsi: snap.rsi ?? null,
    atr: snap.atr ?? null,
    spread: state.quote ? state.quote.spread : null,
    lot: null,
    riskUsd: null,
    riskPct: null,
    capital: null,
    capitalReal: null,
    unit: null,
    accountType: null,
    contractSize: null,
    alertEligible: false,
    alertRejectReason: 'conflit de régime : aucune entrée',
  });
}

function contraryAlerts(view) {
  const snap = (state.decision && state.decision.snapshot) || {};
  const side = view.direction;
  if (side !== 'BUY' && side !== 'SELL') return [];
  const opposite = side === 'BUY' ? 'SELL' : 'BUY';
  const structure = snap.structure || {};
  const ref = Number.isFinite(view.price) ? view.price : null;
  const alerts = [];
  const level = side === 'BUY' ? structure.resistance : structure.support;
  if (Number.isFinite(level) && ref !== null) {
    const gap = Math.abs(level - ref);
    if (gap <= 2) alerts.push(`${side === 'BUY' ? 'résistance' : 'support'} opposé à ${gap.toFixed(2)} USD (${level.toFixed(2)})`);
  }
  for (const event of snap.priceAction || []) {
    if (event.direction === opposite) alerts.push(`price action contraire : ${event.name}`);
  }
  const h1 = snap.confirmation;
  if (h1 && h1.direction === 'NEUTRE') alerts.push('H1 neutre');
  else if (h1 && h1.direction === opposite) alerts.push(`H1 contraire (${h1.direction})`);
  const momentum = (snap.factors || []).find((f) => /momentum/i.test(f.label || ''));
  if (momentum && Number.isFinite(momentum.points) && momentum.points < 10) {
    alerts.push(`momentum ${momentum.points}/${momentum.maxPoints || 20}`);
  }
  if (snap.session === SESSIONS.ASIE) alerts.push('session Asie, liquidité mince');
  return alerts;
}
function blockReason(view) {
  if (view.kind === 'conflit') return 'conflit de régime, aucun sens retenu';
  if (view.kind === 'bloque') return 'flux inactif';
  if (view.regime === REGIMES.RANGE && view.kind === 'confirme') return 'signal de tendance en régime range';
  if (view.regime === REGIMES.TENDANCE && view.kind === 'range_signal') return 'signal de range en régime tendance';
  if (view.kind === 'range_signal' && !state.settings.rangeNotif) return 'rejet de range non validé par le labo 12 mois';
  if (openTrades() > 0) return 'position suivie en cours';
  return null;
}
function journalBlock(view, reason) {
  const id = `BLOCAGE|${view.kind}|${view.direction || 'NA'}|${view.triggerEpoch || 0}|${reason}`;
  if (state.journal.some((e) => e.id === id)) return;
  const snap = (state.decision && state.decision.snapshot) || {};
  const levels = view.levels || {};
  addJournal({
    id,
    at: now(),
    trigger: view.triggerEpoch || now(),
    mode: 'BLOCAGE',
    regime: view.regime || 'RÉGIME ?',
    direction: view.direction || '—',
    state: 'BLOQUÉ',
    score: view.score ?? null,
    scoreV2: view.scoreV2 ?? null,
    factors: [],
    entry: levels.entry ?? null,
    stop: levels.stopLoss ?? null,
    tp1: levels.tp1 ?? null,
    tp2: levels.tp2 ?? null,
    tp3: null,
    adx: view.adx ?? null,
    rsi: snap.rsi ?? null,
    atr: snap.atr ?? null,
    spread: state.quote ? state.quote.spread ?? null : null,
    lot: null,
    riskUsd: null,
    riskPct: null,
    capital: null,
    capitalReal: null,
    unit: null,
    accountType: null,
    contractSize: null,
    alertEligible: false,
    alertRejectReason: reason,
  });
}

function updateScalpState(adxM15) {
  const view = scalpView(adxM15);
  state.scalp = view;
  journalShadow(view);
  journalRangeSignal(view);
  journalConflict(view);

  /* Aucun blocage ne produit de notification : conflit, flux inactif, signal
     d'un régime absent, rejet de range non validé, position déjà suivie. */
  const blocked = blockReason(view);
  if (blocked) journalBlock(view, blocked);
  const muted = Boolean(blocked);
  const decision = nextScalpNotification(
    state.scalpNotif,
    {
      kind: muted ? 'rien' : view.kind,
      direction: view.direction,
      triggerEpoch: view.triggerEpoch,
      price: view.price,
      levels: view.levels,
    },
    Date.now(),
    { mode: state.settings.scalpNotifMode || SCALP_MODES.ALL },
  );
  state.scalpNotif = decision.next;
  persist(STORAGE.scalpNotif, state.scalpNotif);
  if (muted || !decision.notify) return;
  if (!state.settings.notif) return;
  if (!view.feedActive) return;

  const payload = { ...view, event: decision.event, why: decision.why, alerts: contraryAlerts(view) };
  if (decision.event === 'invalide') payload.direction = state.scalpNotif.lastDirection || view.direction;
  if (decision.event === 'expire') payload.direction = view.direction;
  const text = scalpNotificationText(payload);
  showNotification(text.title, text.body, SCALP_NOTIF_TAG, {
    silent: !text.sound,
    vibrate: text.sound ? [140, 70, 140] : [],
  }).catch((error) => {
    state.notifError = error.message;
  });
  if (text.sound && document.visibilityState === 'visible') beep('signal');
}

function scalpNotifModeBar() {
  const mode = state.settings.scalpNotifMode || SCALP_MODES.ALL;
  const range = Boolean(state.settings.rangeNotif);
  return `
    <div class="row-buttons" id="scalp-mode-bar">
      <button class="${mode === 'all' ? 'primary' : 'ghost'}" data-scalp-mode="all">Notif : Potentiel + Conditions réunies</button>
      <button class="${mode === 'confirm' ? 'primary' : 'ghost'}" data-scalp-mode="confirm">Notif : Conditions réunies seulement</button>
    <button class="${range ? 'primary' : 'ghost'}" data-range-notif="1">Notif range : ${range ? 'activées' : 'désactivées (labo non validé)'}</button>
    </div>`;
}

function scalpStateCard() {
  const v = state.scalp;
  if (!v) return '';
  const tone = v.kind === 'conflit'
    ? 'conflict'
    : v.kind === 'bloque'
      ? 'frozen'
      : v.kind === 'confirme' || v.kind === 'range_signal'
        ? (v.direction === 'SELL' ? 'sell' : 'buy')
        : v.kind === 'potentiel' ? 'idle' : '';
  const head = v.kind === 'conflit'
    ? CONFLIT_TEXTE
    : v.kind === 'bloque'
      ? '⛔ FLUX INACTIF'
      : v.kind === 'confirme'
        ? `✅ CONDITIONS RÉUNIES · NON VALIDÉ ${v.direction} ${v.score ?? '—'}/100`
        : v.kind === 'potentiel'
          ? `👀 POTENTIEL ${v.direction} ${v.score ?? '—'}/100`
          : v.kind === 'range_signal'
            ? (v.direction === 'BUY' ? RANGE_STATES.SIGNAL_BUY : RANGE_STATES.SIGNAL_SELL)
            : v.kind === 'range_veille' ? RANGE_STATES.VEILLE : '⏳ RIEN À FAIRE';
  const nf2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : '—');
  const l = v.levels
    ? `<div class="levels" style="margin-top:6px">
         <div class="row"><span>${v.kind === 'potentiel' ? 'Entrée prévue' : 'Entrée'}</span><span>${nf2(v.levels.entry)}</span></div>
         <div class="row"><span>Stop</span><span>${nf2(v.levels.stopLoss)}</span></div>
         <div class="row"><span>TP1</span><span>${nf2(v.levels.tp1)}</span></div>
         <div class="row"><span>TP2</span><span>${nf2(v.levels.tp2)}</span></div>
       </div>`
    : '';
  const contexte = `<div class="levels" style="margin-top:6px">
      <div class="row"><span>Régime (ADX M15)</span><span>${v.regime || '—'}${Number.isFinite(v.adxM15) ? ` · ADX M15 ${v.adxM15.toFixed(1)}` : ''}</span></div>
      <div class="row"><span>ADX M5</span><span>${Number.isFinite(v.adx) ? v.adx.toFixed(2) : '—'}</span></div>
      <div class="row"><span>Note tendance (diagnostic)</span><span>${v.trendScore === null ? '—' : `${v.trendScore}/100`}</span></div>
      <div class="row"><span>Score v2 (ombre)</span><span>${v.scoreV2 === null ? '—' : `${v.scoreV2}/100`}</span></div>
      ${v.kind === 'confirme' && Number.isFinite(v.risk) ? `<div class="row"><span>Risque 0,01 lot</span><span>${v.risk.toFixed(2)} $</span></div>` : ''}
    </div>`;
  return `
    <article class="card">
      <div class="card-head"><h3>SCALP M5/M15</h3><span class="badge ${tone === 'buy' ? 'ok' : tone === 'sell' ? 'bad' : 'warn'}">${v.direction || 'M5'}</span></div>
      <div class="pr-state ${tone}">${head}</div>
      ${planBlock('SCALP')}
      ${l}
      ${contexte}
      ${v.kind === 'range_signal' ? `<div class="pr-state unvalidated">${RANGE_LAB_VERDICT}</div>` : ''}
      <p class="muted tiny">${v.reason}</p>
      ${v.kind === 'potentiel' ? '<p class="muted tiny">⚠️ NE PAS ENTRER, attendre confirmation 70+</p>' : ''}
      ${scalpNotifModeBar()}
    </article>`;
}

/* ------------------------------------------- plan à la clôture (analyse manuelle) */

/* Les deux modules gardent leur carte. Le plan ne remplace rien : il ajoute la
   lecture « clôture M5, zone, rejet, entrée/SL/TP » de l'analyse manuelle, sur
   bougies closes uniquement. */
function updatePlan(nowSeconds, price) {
  for (const module of ['PR', 'SCALP']) {
    const fresh = evaluatePlan({
      h1: state.h1, m15: state.m15, m5: state.m5,
      nowSec: nowSeconds, price, module,
    });
    let memo = state.planMemo[module];
    if (fresh.phase === 'SIGNAL') {
      if (!memo || memo.validatedAt !== fresh.validatedAt) memo = { ...fresh };
    } else if (memo) {
      /* Bougies closes seulement : la bougie en cours ne consomme pas une vie. */
      const closes = state.m5.filter((c) => Number(c.epochSeconds) + 300 <= nowSeconds);
      const next = advancePlan(memo, closes);
      memo = next.phase === 'SIGNAL' ? next : null;
    }
    state.planMemo[module] = memo;
    state.plan[module] = memo || fresh;
  }
}

/** Compte à rebours : texte seul, aucun rendu complet chaque seconde. */
function tickPlanClock() {
  const label = closeClock(now(), 300).secondsLabel;
  const unique = el('tp-wait');
  if (unique) unique.textContent = `${TP_STATES.ATTENTE} - ${label}`;
  for (const module of ['PR', 'SCALP']) {
    const node = el(`plan-wait-${module}`);
    if (node) node.textContent = `${PLAN_STATES.ATTENTE} - ${label}`;
  }
}

/* Le module M1 reste intact : seule sa ligne d'affichage est filtree. Tant que
   le plan n'est pas validé à la clôture M5, le mot SIGNAL n'apparaît pas. */
const M1_WAIT_LABEL = 'M1 : conditions vues - en attente de zone / clôture';

function m1LineLabel(prState, plan) {
  const text = String(prState == null ? '' : prState);
  if (plan && plan.phase === 'SIGNAL') return text;
  return /SIGNAL/i.test(text) ? M1_WAIT_LABEL : text;
}

function planBlock(module) {
  const plan = state.plan ? state.plan[module] : null;
  if (!plan) return '';
  const titre = module === 'PR' ? 'Pullback + Rejet' : 'Scalp';
  const z = plan.zones;
  const prix = state.quote ? (state.quote.bid + state.quote.ask) / 2 : null;
  const zonesRows = z
    ? `<div class="row"><span>Support</span><span>${nf(z.support)}</span></div>
       <div class="row"><span>Résistance</span><span>${nf(z.resistance)}</span></div>
       <div class="row"><span>Prix actuel</span><span>${nf(prix)}</span></div>
       <div class="row"><span>Distance au support</span><span>${nf(z.distanceSupport)} $</span></div>
       <div class="row"><span>Distance à la résistance</span><span>${nf(z.distanceResistance)} $</span></div>`
    : '';
  const l = plan.levels;
  const restant = plan.remaining !== undefined && plan.remaining !== null ? plan.remaining : plan.maxCandles;
  const expirationRow = restant === undefined || restant === null
    ? ''
    : `<div class="row"><span>Expiration</span><span>${restant} bougie${restant > 1 ? 's' : ''} M5</span></div>`;
  const signalRows = l
    ? `<div class="row"><span>Direction</span><span class="${plan.direction === 'BUY' ? 'ok' : 'bad'}">${plan.direction}</span></div>
       <div class="row"><span>Module</span><span>${titre}</span></div>
       <div class="row"><span>Entrée de référence</span><span>${nf(l.entry)}</span></div>
       <div class="row"><span>Stop Loss</span><span>${nf(l.stopLoss)}</span></div>
       <div class="row"><span>TP1</span><span>${nf(l.tp1)} <small>${nf(l.tp1R)} R</small></span></div>
       <div class="row"><span>TP2</span><span>${nf(l.tp2)} <small>${nf(l.tp2R)} R</small></span></div>
       <div class="row"><span>Risque</span><span>${nf(l.risk)} $</span></div>
       <div class="row"><span>Invalidation</span><span>${l.invalidation}</span></div>
       <div class="row"><span>Validé à la clôture</span><span>${stamp(plan.validatedAt)}</span></div>
       ${expirationRow}`
    : '';
  const etat = plan.phase === 'SIGNAL'
    ? `${plan.label} · CONDITIONS RÉUNIES · NON VALIDÉ`
    : plan.label;
  const niveau = plan.level !== null && plan.level !== undefined && plan.phase !== 'SIGNAL'
    ? `<p class="muted tiny">Niveau de reprise surveillé : ${nf(plan.level)}</p>`
    : '';
  const tone = (plan.phase === 'SIGNAL' || plan.phase === 'PAS_RENTABLE')
    ? (plan.direction === 'SELL' ? 'sell' : plan.direction === 'BUY' ? 'buy' : 'warn')
    : plan.phase === 'MILIEU' ? 'warn' : 'idle';
  return `
    <div class="plan-block">
      <div class="plan-wait" id="plan-wait-${module}">${plan.waitLine}</div>
      <div class="pr-state ${tone}">${etat}</div>
      ${plan.reason ? `<p class="muted tiny">${plan.reason}</p>` : ''}
      ${plan.phase === 'SIGNAL' ? '<p class="muted tiny">Plan validé à la clôture précédente : il reste affiché jusqu\'à invalidation ou expiration.</p>' : ''}
      <div class="levels">${zonesRows}${signalRows}</div>
      ${niveau}
    </div>`;
}

/** Lot conseillé, calcul détaillé et alerte LOT TROP GROS. */
/** Lot 0,01 par défaut : on montre son risque réel, jamais un calcul 10 %. */
function lotPanel() {
    const panel = el('lot-panel');
    if (!panel) return;
    const stop = (state.tp && state.tp.plan && state.tp.plan.risk)
      || (state.plan.PR && state.plan.PR.levels && state.plan.PR.levels.risk)
      || null;
    const isCent = state.settings.accountType === 'cent';
    const contrat = isCent ? 1 : 100;
    const saisi = Number(state.settings.lotManuel) > 0 ? Number(state.settings.lotManuel) : TP_DEFAULTS.lotDefaut;
    const risque = stop
      ? lotRisk({
        lots: saisi,
        stopUsd: stop,
        contractSize: contrat,
        capital: state.settings.capital,
        accountType: state.settings.accountType,
      })
      : null;
    panel.innerHTML = `
      <div class="row"><span>Lot (défaut 0,01)</span><span>${nf(saisi)} lot</span></div>
      <div class="row"><span>Taille du contrat</span><span>${contrat} once${contrat > 1 ? 's' : ''} / lot</span></div>
      <div class="row"><span>Stop du plan</span><span>${stop ? `${nf(stop)} $` : '—'}</span></div>
      <div class="row"><span>Risque réel du lot</span><span class="${risque && risque.warn ? 'bad' : ''}">${risque ? risque.text : '—'}</span></div>
      ${risque && risque.warn ? `<p class="tiny bad">${risque.warnText}</p>` : ''}
      ${risque ? '' : '<p class="muted tiny">Le risque réel attend un plan validé : entrée, SL et lot.</p>'}`;
  }

/* ------------------------------------ moteur unique : Trend Pullback + score */

/** Contexte du moteur unique : prix, spread, news, quota du jour. */
/** Perte journalière : seules les entrées du moteur unique comptent. */
function trendDailyLoss(nowSeconds) {
  const jour = nyDayKey(nowSeconds);
  const pertes = state.journal.filter(
    (e) => e && e.engine === 'TREND_PULLBACK' && e.at && nyDayKey(e.at) === jour && Number(e.r) <= -1,
  ).length;
  return pertes >= (state.settings.dailyMaxLosses ?? 2);
}

function tpContext(nowSeconds) {
  const quote = state.quote;
  const mid = quote ? (quote.bid + quote.ask) / 2 : null;
  const spread = quote ? Math.abs(quote.ask - quote.bid) : null;
  const blackout = blackoutAt(nowSeconds, 10);
  const jour = nyDayKey(nowSeconds);
  const signauxJour = state.journal.filter(
    (e) => e && e.engine === 'TREND_PULLBACK' && e.at && nyDayKey(e.at) === jour,
  ).length;
  return { mid, spread, blackout, signauxJour, perte: trendDailyLoss(nowSeconds) };
}

/** Journalise le signal validé, format inchangé, champ engine ajouté. */
function recordTrendJournal(tp, nowSeconds) {
  const bougie = Math.floor(nowSeconds / 300) * 300 - 300;
  const id = `TP|${tp.direction}|${bougie}`;
  if (state.journal.some((e) => e && e.id === id)) return;
  state.journal.push({
    id,
    at: nowSeconds,
    trigger: bougie,
    mode: 'CONDITIONS RÉUNIES',
    engineMode: 'TREND PULLBACK',
    engine: 'TREND_PULLBACK',
    direction: tp.direction,
    state: tp.state,
    score: tp.scoreTotal,
    factors: tp.blocks.map((b) => ({ label: b.key, points: b.points, maxPoints: b.maxPoints })),
    entry: tp.plan.entry,
    stop: tp.plan.stopLoss,
    tp1: tp.plan.tp1,
    tp2: tp.plan.tp2,
    tp3: null,
    atr: tp.atrM5,
    spread: tp.spread,
    lot: state.settings.lotManuel,
    riskUsd: tp.lot ? tp.lot.riskReal : null,
    riskPct: tp.lot ? tp.lot.riskPct : null,
    capital: state.settings.capital,
    accountType: state.settings.accountType,
    alertEligible: false,
    alertRejectReason: 'moteur Trend Pullback : non validé',
  });
  persist(STORAGE.journal, state.journal);
}

function updateTrendPullback(nowSeconds) {
  const ctx = tpContext(nowSeconds);
  const tp = evaluateTrendPullback({
    h4: state.h4, h1: state.h1, m15: state.m15, m5: state.m5,
    nowSec: nowSeconds,
    price: ctx.mid,
    spread: ctx.spread,
    settings: {
      capital: state.settings.capital,
      accountType: state.settings.accountType,
      lot: state.settings.lotManuel,
      spreadMax: state.settings.spreadMax,
    },
    signalsToday: ctx.signauxJour,
    dailyLossReached: ctx.perte,
    newsBlackout: Boolean(ctx.blackout),
    newsText: ctx.blackout ? `${ctx.blackout.label || 'News'} à ±10 min` : '',
  });
  state.tp = tp;
  if (tp.direction && tp.plan) recordTrendJournal(tp, nowSeconds);
  updateLabo(nowSeconds);
  return tp;
}

/** Mode labo silencieux : trois modules, journalisés en R, jamais affichés. */
function updateLabo(nowSeconds) {
  const bougie = Math.floor(nowSeconds / 300) * 300 - 300;
  const ctx = { h4: state.h4, h1: state.h1, m15: state.m15, m5: state.m5, nowSec: bougie };
  let changed = false;
  for (const module of ['A', 'B', 'C']) {
    const open = state.labo.find((s) => s.module === module && s.status === 'open');
    if (open) {
      const res = laboResolve(open, state.m5);
      if (res && res.issue !== 'en cours') {
        open.r = res.r;
        open.status = 'closed';
        open.issue = res.issue;
        changed = true;
      } else if (nowSeconds - open.at > 3600) {
        open.r = 0;
        open.status = 'closed';
        open.issue = 'expiré';
        changed = true;
      }
    }
    if (!state.labo.some((s) => s.module === module && s.status === 'open')) {
      const deja = state.labo.some((s) => s.module === module && s.at === bougie);
      if (!deja) {
        const sig = laboModuleSignal(module, ctx);
        if (sig) {
          state.labo.push({ ...sig, at: bougie, status: 'open', r: null });
          changed = true;
        }
      }
    }
  }
  if (state.labo.length > 600) state.labo = state.labo.slice(-600);
  if (changed) persist(STORAGE.labo, state.labo);
}

function tpCardHtml(tp) {
  if (!tp) return '<p class="muted tiny">Moteur Trend Pullback : en attente des données.</p>';
  const dir = tp.direction;
  const tone = dir === 'BUY' ? 'buy' : dir === 'SELL' ? 'sell' : 'idle';
  const titre = dir ? `${dir} · ${TP_LABEL}` : tp.directionLabel;
  const blocks = tp.blocks.map((b) => `
    <div class="tp-block">
      <div class="tp-block-head"><span>${b.key}</span><span>${b.points}/${b.maxPoints}</span></div>
      ${b.details.map((d) => `<div class="row tp-detail"><span>${d.label}</span><span>${d.points}/${d.maxPoints}</span></div>`).join('')}
    </div>`).join('');
  const plan = tp.plan;
  const lot = tp.lot;
  return `
    <div class="card-head"><h3>TREND PULLBACK · H4 → H1 → M15 → M5</h3><span class="badge">${tp.scoreKey}</span></div>
    <div class="pr-state ${tone}">${titre}</div>
    <div class="tp-score"><strong>${tp.scoreTotal}</strong><span>/100</span><em>${tp.state}</em></div>
    <div class="plan-wait" id="tp-wait">${tp.waitLine}</div>
    ${tp.veto ? `<p class="tiny bad">VETO · ${tp.veto.code} — ${tp.veto.text}</p>` : ''}
    ${!tp.veto && tp.insuffisants && tp.insuffisants.length
      ? `<p class="tiny bad">BLOC INSUFFISANT · ${tp.insuffisants.map((b) => `${b.key} ${b.points}/${b.maxPoints} (min ${b.min}, ${b.raison})`).join(' · ')}</p>`
      : ''}
    ${tp.vetoes.length > 1 ? `<p class="muted tiny">Autres vetos : ${tp.vetoes.slice(1).map((v) => v.code).join(' · ')}</p>` : ''}
    <div class="tp-blocks">${blocks}</div>
    <div class="levels">
      <div class="row"><span>Prix</span><span>${nf(tp.prix)}</span></div>
      <div class="row"><span>Support M15</span><span>${tp.zones ? nf(tp.zones.support) : '—'}</span></div>
      <div class="row"><span>Résistance M15</span><span>${tp.zones ? nf(tp.zones.resistance) : '—'}</span></div>
      <div class="row"><span>Entrée</span><span>${plan ? nf(plan.entry) : '—'}</span></div>
      <div class="row"><span>Stop Loss</span><span>${plan ? nf(plan.stopLoss) : '—'}</span></div>
      <div class="row"><span>TP1</span><span>${plan ? `${nf(plan.tp1)} · 1,00 R` : '—'}</span></div>
      <div class="row"><span>TP2</span><span>${plan ? `${nf(plan.tp2)} · ${nf(plan.tp2R)} R` : '—'}</span></div>
      <div class="row"><span>Extension zone</span><span>${plan && plan.extensionZone ? `${nf(plan.extensionZone.price)} · ${nf(plan.extensionZone.r)} R` : '—'}</span></div>
      <div class="row"><span>Invalidation</span><span>${plan ? plan.invalidation : '—'}</span></div>
      <div class="row"><span>Breakeven</span><span>${plan ? plan.breakeven : '—'}</span></div>
      <div class="row"><span>Validé à</span><span>${dir ? stamp(tp.at) : '—'}</span></div>
      <div class="row"><span>Expiration</span><span>${tp.remaining === null ? '—' : `${tp.remaining} bougies M5`}</span></div>
      <div class="row"><span>Session</span><span>${tp.session.label}</span></div>
      <div class="row"><span>Spread</span><span>${tp.spread === null || tp.spread === undefined ? '—' : `${nf(tp.spread)} / ${nf(tp.spreadMax)}`}</span></div>
      <div class="row"><span>News</span><span>${tp.news.blackout ? 'fenêtre sensible' : tp.news.known ? 'aucune fenêtre' : 'inconnu'}</span></div>
      <div class="row"><span>Lot 0,01</span><span>${lot ? lot.text : '—'}</span></div>
    </div>
    ${lot && lot.warn ? `<p class="tiny bad">${lot.warnText}</p>` : ''}
    <p class="muted tiny">${tp.session.text}</p>
    <p class="muted tiny">${tp.bias.text}</p>`;
}

function renderTrendPullback() {
  const html = tpCardHtml(state.tp);
  for (const id of ['tp-card', 'tp-card-signaux']) {
    const node = el(id);
    if (node) node.innerHTML = html;
  }
  renderLabo();
}

function renderLabo() {
  const node = el('labo-card');
  if (!node) return;
  const stats = laboStats(state.labo.filter((s) => s.status === 'closed'));
  const rows = Object.values(stats).map((m) => `
    <div class="row"><span>${m.module} · ${m.label}</span><span>${m.count} signaux</span></div>
    <div class="row"><span>Win rate TP1</span><span>${nf(m.winRate, 1)} %</span></div>
    <div class="row"><span>Expectancy</span><span>${nf(m.expectancyR, 2)} R</span></div>
    <div class="row"><span>Profit factor</span><span>${m.profitFactor === null ? '—' : nf(m.profitFactor, 2)}</span></div>
    <div class="row"><span>Drawdown</span><span>${nf(m.drawdownR, 2)} R</span></div>`).join('');
  const ouvert = state.labo.filter((s) => s.status === 'open').length;
  node.innerHTML = `<div class="card-head"><h3>MODE LABO · SILENCIEUX</h3><span class="badge">${ouvert} ouvert(s)</span></div>
    <p class="muted tiny">Journalisé en R, jamais affiché comme signal à trader. Objectif : 50 signaux par module.</p>
    <div class="levels">${rows}</div>`;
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
    },
  });


  const mid = state.quote ? (state.quote.bid + state.quote.ask) / 2 : null;
  updatePlan(nowSeconds, mid);
  updateTrendPullback(nowSeconds);
  if (LEGACY_ENGINE) {
    state.pr = evaluatePullbackRejet({ h1: state.h1, m15: state.m15, m1: state.m1, price: mid });
    handlePullbackRejet(state.pr);
    prForwardTrack();
  }

  const m15AtrSeries = atr(state.m15, 14);
  state.m15Atr = m15AtrSeries[m15AtrSeries.length - 1];
  const adxM15Series = adx(state.m15, 14).adx;
  const adxM15 = adxM15Series[adxM15Series.length - 1];
  state.adxM15 = adxM15;
  if (LEGACY_ENGINE) {
    state.range = evaluateRangeRejet({ m5: state.m5, m15: state.m15, adxM15, price: mid });
    updateScalpState(adxM15);
    publishPrNotification(state.pr);
  }

  for (const modeKey of Object.keys(MODES)) {
    const prepared = prepareInputs(modeKey, state.m5, state.m15, nowSeconds, state.h4);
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
      minScore: DEFAULT_SETTINGS.minScore,
    });
    state.analysis[modeKey] = snapshot;
    if (LEGACY_ENGINE) alertOn(snapshot);
  }
  countRefusal(state.decision, nowSeconds);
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

/* ------------------------------------------------------- fraicheur du flux */

const REOPEN_GRACE_MS = 30000;

/* Marche ferme : calendrier de New York (nuit, week-end) ou drapeau du courtier
   (jours feries, que le calendrier ne connait pas). Une cotation fraiche prouve
   le contraire et reprend toujours la main : on ne masque jamais un flux vivant. */
function marketIsClosed() {
  if (hasTick() && isLive(state.conn === 'CONNECTED', quoteAgeMs())) return false;

  /* Le courtier publie exchange_is_open : il connait les jours feries. */
  if (state.symbol && state.symbol.isOpen === false) return true;
  const gold = (state.symbols || []).find((entry) => entry.symbol === GOLD_SYMBOL);
  if (gold && gold.isOpen === false) return true;

  try {
    return isMarketClosed(Math.floor(Date.now() / 1000));
  } catch {
    return false;
  }
}

function quoteAgeMs() {
  if (state.conn !== 'CONNECTED') return Infinity;
  const stamp = state.lastTickAt || state.quoteAt;
  if (stamp) return Date.now() - stamp;
  return state.connAt ? Date.now() - state.connAt : Infinity;
}

/* Une cotation a-t-elle deja ete recue ? Sans elle, il n'y a pas d'age a afficher. */
function hasTick() {
  return Boolean(state.lastTickAt || state.quoteAt || state.quote);
}

/* Le badge LIVE ne reflete que la fraicheur reelle, jamais la seule socket. */
function renderFreshness() {
  const connected = state.conn === 'CONNECTED';
  const closed = marketIsClosed();
  const age = quoteAgeMs();
  el('live').hidden = !(connected && !closed && hasTick() && isLive(connected, age));

  const node = el('freshness');
  if (!node) return;
  if (closed) {
    /* Marche ferme : age neutre, jamais rouge, jamais de reconnexion pour ca. */
    node.textContent = hasTick() && Number.isFinite(age) ? `MARCHÉ FERMÉ · ${ageLabel(age)}` : 'MARCHÉ FERMÉ';
    node.className = 'freshness closed';
    return;
  }
  if (!connected) {
    node.textContent = 'flux inactif';
    node.className = 'freshness idle';
    return;
  }
  if (!hasTick()) {
    /* Socket ouverte mais aucune cotation : rien a dater. */
    node.textContent = 'aucune trame';
    node.className = 'freshness stale';
    return;
  }
  node.textContent = ageLabel(age);
  node.className = `freshness ${freshnessLevel(age)}`;
}

/* Une seconde : age affiche, chien de garde du flux, protection du stockage. */
function tickFreshness() {
  renderFreshness();

  if (state.journal.length > 0 && state.persistState === null) requestPersist();

  const now = Date.now();

  /* Marche ferme : chien de garde desarme. Sans ca, chaque nuit et chaque
     week-end produiraient une coupure toutes les 20 s. */
  if (marketIsClosed()) {
    if (!state.marketClosedSince) state.marketClosedSince = now;
    state.reopenedAt = null;
    return;
  }

  /* Reouverture detectee : on laisse 30 s au flux pour reprendre. */
  if (state.marketClosedSince) {
    state.marketClosedSince = null;
    state.reopenedAt = now;
  }

  if (!state.watch || !client || !client.isOpen()) return;

  if (state.reopenedAt) {
    if (hasTick() && state.lastTickAt >= state.reopenedAt) {
      state.reopenedAt = null;
      state.stallStreak = 0;
      return;
    }
    if (now - state.reopenedAt < REOPEN_GRACE_MS) return;
    log('Réouverture : aucune cotation après 30 s, relance de la connexion.');
    state.reopenedAt = null;
    state.stallStreak += 1;
    client.markStalled(state.stallStreak);
    return;
  }

  /* Le chien de garde ne s'arme qu'apres une premiere cotation : sans trame,
     il n'y a pas de silence a mesurer. Chaque declenchement sans cotation
     entre-temps espace la reconnexion suivante (1, 2, 4, 8, 16, 30 s). */
  if (hasTick() && isStalled(true, quoteAgeMs())) {
    const waited = Number.isFinite(quoteAgeMs()) ? Math.round(quoteAgeMs() / 1000) : 0;
    log(`Flux muet depuis ${waited} s alors que la socket est ouverte : reconnexion.`);
    state.stallStreak += 1;
    client.markStalled(state.stallStreak);
  }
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
  renderFreshness();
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
    const contrat = isCent ? 1 : 100;
    summaryEl.textContent = isCent
      ? `${nf(state.settings.capital, 0)} cent = ${nf(capitalReal)} $ réel · contrat ${contrat} once/lot`
      : `${nf(capitalReal)} $ réel · contrat ${contrat} onces/lot`;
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

    /* Le moteur tendance a confirme, mais le regime M15 peut interdire l'entree :
       range, conflit avec le rejet, ou flux inactif. */
    const dirRange = rangeSignalDirection();
    const arbCard = arbitrate({
      adxM15: state.adxM15,
      feedActive: feedActiveNow(),
      trend: { confirmed: true, direction: s.direction, score: signalScore(s) },
      range: { signal: Boolean(dirRange), direction: dirRange },
    });
    if (!(arbCard.state === ARBITRATION.SIGNAL && arbCard.source === 'TENDANCE')) {
      const conflitCard = arbCard.state === ARBITRATION.CONFLIT;
      box.innerHTML = `
        <article class="card">
          <div class="card-head"><h3>SIGNAL TENDANCE ÉCARTÉ</h3><span class="badge warn">DIAGNOSTIC</span></div>
          <div class="pr-state ${conflitCard ? 'conflict' : 'frozen'}">${conflitCard ? CONFLIT_TEXTE : arbCard.reason}</div>
          <p class="muted tiny" style="margin-top:8px">${s.direction} ${scoreLabel(signalScore(s))}/100 non retenu :
            ${arbCard.reason} Aucune entrée, aucune notification d'entrée.</p>
          <div class="levels">
            <div class="row"><span>Régime (ADX M15)</span><span>${regimeFor(state.adxM15)}${
              Number.isFinite(state.adxM15) ? ` · ADX M15 ${nf(state.adxM15, 1)}` : ''
            }</span></div>
            <div class="row"><span>ADX M5</span><span>${s.adx == null ? '—' : nf(s.adx, 2)}</span></div>
          </div>
          <ul class="reasons">${tagReasons(s.reasons, s.mode).map((r) => `<li>${r}</li>`).join('')}</ul>
        </article>
        ${scalpStateCard()}${prCard()}`;
      return;
    }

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
          <span class="signal-score">score ${scoreLabel(signalScore(s))}/100</span>
        </div>
        <div class="levels">
          <div class="row"><span>Entrée</span><span>${nf(s.levels.entry)}</span></div>
          <div class="row"><span>Stop Loss</span><span>${nf(s.levels.stopLoss)}</span></div>
          <div class="row"><span>TP1 / TP2 / TP3</span><span>${nf(s.levels.tp1)} · ${nf(s.levels.tp2)} · ${nf(s.levels.tp3)}</span></div>
          <div class="row"><span>Volume</span><span>${plan.lots ? `${nf(plan.lots)} lot` : 'refusé'}</span></div>
        </div>
        <ul class="reasons">${tagReasons(s.reasons, s.mode).map((r) => `<li>${r}</li>`).join('')}</ul>
      </article>
      ${scalpStateCard()}${prCard()}`;
    return;
  }
  const scalp = state.analysis[state.mode] || state.analysis.M5_SCALPING;
  const scalpLabel = (scalp && scalp.mode && scalp.mode.entryLabel) || 'M5';
  const showDir = Boolean(scalp && scalp.direction !== 'NEUTRE' && scalp.state !== 'ATTENDRE');
  const potential = Boolean(scalp && scalp.state === 'POTENTIEL');
  const potentialLabel =
    scalp && scalp.potentialTier === 'risky'
      ? 'Potentiel · entrée possible mais risquée'
      : 'Potentiel · ne pas entrer';
  /* Un seul moteur : la note et les niveaux viennent du M5, quelle que soit la
     lecture affichee. On le dit plutot que de laisser croire a deux notes. */
  const lectureM15 = Boolean(scalp && scalp.mode && scalp.mode.entryLabel !== 'M5');
  const noteOrigine = lectureM15 ? ' · note moteur M5' : '';
  const dirLine = showDir
    ? `<div class="direction ${scalp.direction === 'BUY' ? 'buy' : 'sell'}" style="margin:10px 0 0">
         <strong>${scalp.direction}${potential ? ' potentiel' : ''}</strong>
         <span>${potential ? potentialLabel : 'Conditions réunies · non validé'} · score ${scoreLabel(scalp.score)}/100${noteOrigine}</span>
       </div>`
    : '';
  box.innerHTML = `
    <article class="card">
      <div class="card-head">
        <h3>AUCUN SIGNAL ${scalpLabel}</h3>
        <span class="badge warn">${refusalLabel(decision.code, state.mode)}</span>
      </div>
      <ul class="reasons">${tagReasons(decision.reasons, state.mode).map((r) => `<li>${r}</li>`).join('')}</ul>
      ${dirLine}
    </article>`;
}

function renderSignals() {
  const decision = state.decision;
  const box = el('signals');
  if (!decision) {
    box.innerHTML = `<article class="card"><p class="muted small">Analyse en attente du flux.</p></article>${scalpStateCard()}${prCard()}`;
    return;
  }
  const budget = (state.settings.capital * state.settings.risk) / 100;
  if (decision.type !== 'signal') {
    box.innerHTML = `
      <article class="card">
        <div class="card-head"><h3>SIGNAUX M5</h3><span class="badge warn">${refusalLabel(decision.code, state.mode)}</span></div>
        <ul class="reasons">${tagReasons(decision.reasons, state.mode).map((r) => `<li>${r}</li>`).join('')}</ul>
        <div class="levels" style="margin-top:10px">
          <div class="row"><span>Capital</span><span>${nf(state.settings.capital, 0)} ${state.settings.accountType === 'cent' ? 'cent' : 'USD'}</span></div>
          <div class="row"><span>Risque par trade</span><span>${nf(state.settings.risk, 1)} % = ${nf(budget, 2)} ${state.settings.accountType === 'cent' ? 'cent' : 'USD'}</span></div>
        </div>
        <p class="muted tiny" style="margin-top:6px">Budget prêt pour le prochain signal confirmé.</p>
      </article>
      ${scalpStateCard()}${prCard()}`;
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
        <span class="signal-score">${scoreLabel(s.score)}/100</span>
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
        <div class="row"><span>Risque</span><span>${nf(plan.riskPct, 1)} % = ${plan.accountType === 'cent' ? `${nf(plan.riskDisplay, 2)} cent = ` : ''}${nf(plan.riskReal)} $</span></div>
        <div class="row"><span>Volume</span><span>${plan.lots ? `${nf(plan.lots)} lot` : 'refusé'}</span></div>
      </div>
      <p class="muted tiny" style="margin-top:8px">${plan.message}</p>
      <div class="row-buttons">
        <button class="ghost" id="copy-levels">COPIER LES NIVEAUX</button>
      </div>
      <ul class="reasons">${tagReasons(s.reasons, s.mode).map((r) => `<li>${r}</li>`).join('')}</ul>
    </article>`;
}

function renderScalp() {
  /* Un signal confirme peut ne pas partir : annonce, position deja ouverte,
     session, note trop basse, alertes coupees. On l'affiche au lieu de le taire. */
  const skipped = state.lastSkipped;
  const skippedHtml = skipped
    ? `<p class="muted tiny" style="margin-top:8px">Dernier signal non envoyé : ${skipped.title} · ${skipped.reason} · il y a ${Math.max(1, Math.round((now() - skipped.at) / 60000))} min</p>`
    : '';
  const snapshot = state.analysis[state.mode];
  const box = el('scalp');
  if (!snapshot) {
    box.innerHTML = '<article class="card"><p class="muted small">Analyse en attente : la surveillance doit être active et l’historique suffisant (60 bougies clôturées).</p></article>';
    return;
  }

  const feedOk = feedActiveNow();
  const conflit = state.scalp && state.scalp.conflict;
  const bannerHtml = conflit
    ? `<article class="card"><div class="pr-state conflict">${CONFLIT_TEXTE}</div>
         <p class="muted tiny">Le rejet de range et le moteur tendance se contredisent au même prix.
         Aucune entrée, aucune notification d'entrée. Le conflit est journalisé.</p></article>`
    : feedOk
      ? ''
      : `<article class="card"><div class="pr-state frozen">⛔ FLUX INACTIF</div>
           <p class="muted tiny">Cotation ou bougies trop anciennes : les signaux sont bloqués et aucune
           notification d'entrée ne part.</p></article>`;

  const openTracked = state.tracking.filter((t) => t.status === 'open');
  const oldestOpen = openTracked[openTracked.length - 1];
  const trackingHtml = `<article class="card">
      <div class="card-head"><h3>POSITION SUIVIE</h3><span class="badge ${openTracked.length ? 'warn' : 'ok'}">${
        openTracked.length ? `${openTracked.length} en cours` : 'aucune'
      }</span></div>
      <p class="muted tiny">${
        openTracked.length
          ? `Occupe le slot depuis ${Math.max(1, Math.round((now() - oldestOpen.trigger) / 60))} min. ` +
            "Tant qu'elle est ouverte, les nouveaux signaux sont retenus : le motif exact est affiché sous la carte d'analyse. " +
            'Elle expire seule après 4 h sans TP ni SL touché.'
          : 'Aucune position suivie : les signaux ne sont pas retenus par ce slot.'
      }</p>
      <div class="row-buttons"><button class="ghost" id="reset-tracking">RÉINITIALISER LA POSITION SUIVIE</button></div>
    </article>`;

  /* En range M15, un signal du moteur tendance reste un diagnostic : il ne
     s'affiche jamais comme confirmé. */
  const trendSuppressed = regimeFor(state.adxM15) === REGIMES.RANGE && snapshot.state === 'CONFIRMÉ';

  const badge = (() => {
    if (trendSuppressed) return ['DIAGNOSTIC · RANGE', 'warn'];
    if (snapshot.state === 'CONFIRMÉ' && snapshot.executionBlocked) return ['RISQUE REFUSÉ', 'bad'];
    if (snapshot.state === 'CONFIRMÉ') return ['CONDITIONS RÉUNIES', 'warn'];
    if (snapshot.state === 'POTENTIEL') {
      return snapshot.potentialTier === 'risky' ? ['ENTRÉE RISQUÉE', 'warn'] : ['NE PAS ENTRER', 'bad'];
    }
    return ['ATTENDRE', ''];
  })();

  const stateText = (() => {
    if (trendSuppressed) {
      return (
        `Moteur tendance ${snapshot.direction} à ${scoreLabel(snapshot.score)}/100, ` +
        `mais ADX M15 ${Number.isFinite(state.adxM15) ? state.adxM15.toFixed(1) : '—'} sous 20 : régime range. ` +
        "Ce score reste un diagnostic. Aucune entrée tendance, aucune notification d'entrée."
      );
    }
    if (snapshot.state === 'CONFIRMÉ' && snapshot.executionBlocked) {
      return 'Conditions techniquement réunies, mais NON EXÉCUTABLE dans ce budget.';
    }
    if (snapshot.state === 'CONFIRMÉ') return 'Toutes les conditions sont réunies, mais non validé par le labo 12 mois.';
    if (snapshot.state === 'POTENTIEL' && snapshot.potentialTier === 'risky') {
      return (
        `Potentiel ${snapshot.direction} : toutes les conditions techniques sont réunies, ` +
        `la note du setup reste sous le seuil (${scoreLabel(snapshot.score)}/100). ` +
        "Une entrée reste possible avec un risque assumé, mais elle n'est pas confirmée : " +
        "l'app ne propose ni niveau ni volume, ne journalise rien et n'envoie aucune alerte."
      );
    }
    if (snapshot.state === 'POTENTIEL') {
      return (
        `Potentiel ${snapshot.direction} mais ne pas entrer : ` +
        `${snapshot.reasons[0] || 'configuration incomplète'}. ` +
        "Il manque une brique, ou la note est trop basse : aucun niveau, aucun volume, aucune alerte."
      );
    }
    return "Aucune entrée autorisée dans l'état actuel des données.";
  })();

  const structure = snapshot.structure;
  const dirRows = [
    row('Prix actuel', `${nf(snapshot.price)} USD`),
    row('Spread reçu', snapshot.spread == null ? '—' : `${nf(snapshot.spread)} USD`),
    row(
      'Régime (ADX M15)',
      `${regimeFor(state.adxM15)}${Number.isFinite(state.adxM15) ? ` · ADX M15 ${nf(state.adxM15, 1)}` : ''}`,
    ),
    row(`ATR ${snapshot.mode.entryLabel}`, snapshot.atr == null ? '—' : `${nf(snapshot.atr)} USD`),
    row(`ADX ${snapshot.mode.entryLabel}`, snapshot.adx == null ? '—' : nf(snapshot.adx)),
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
  const levelsHtml = trendSuppressed
    ? `<p class="muted small">Niveaux du moteur tendance non retenus en range : aucun ordre, aucun lot.
         Le rejet de range, s'il se déclenche, donne ses propres niveaux.</p>`
    : levels
    ? [
        row("Prix d'entrée", nf(levels.entry ?? levels.entryLow)),
        row('Stop Loss', nf(levels.stopLoss)),
        row(`TP1 (${levels.rewardRisk1}R)`, nf(levels.tp1)),
        row(`TP2 (${levels.rewardRisk2}R)`, nf(levels.tp2)),
        row(`TP3 (${levels.rewardRisk3}R)`, nf(levels.tp3)),
        ...(trailingLevel === null ? [] : [row('Stop suiveur (2 ATR)', nf(trailingLevel), 'ok')]),
        row('Distance SL', `${nf(levels.riskPerUnit)} USD`),
        row('Capital affiché', levels.sizing ? `${nf(levels.sizing.capitalDisplay, 0)} ${levels.sizing.unit}` : '—'),
        row('Capital réel', levels.sizing ? `${nf(levels.sizing.capitalReal)} USD` : '—'),
        row('Taille du contrat', levels.sizing ? `${nf(levels.sizing.tailleContrat, 0)} once(s) / lot` : '—'),
        row('Risque', levels.sizing ? `${nf(levels.sizing.riskPct, 1)} % = ${levels.sizing.accountType === 'cent' ? `${nf(levels.sizing.riskDisplay, 2)} cent = ` : ''}${nf(levels.sizing.riskReal)} $` : '—'),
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
    if (!levels || snapshot.state !== 'CONFIRMÉ' || trendSuppressed) return '';
    const sinceTrigger = entryCandles.filter((c) => c.epochSeconds > snapshot.triggerCandleEpoch);
    const managed = manageSignal({ direction: snapshot.direction, levels }, sinceTrigger);
    if (!managed) return '';
    const status = managed.stopHit
      ? [
          'Clôturé',
          managed.resultR > 0
            ? `+${nf(managed.resultR, 2)} R (TP3)`
            : managed.resultR === 0
              ? "0 R (stop ramené à l'entrée)"
              : '−1 R (stop initial)',
          managed.resultR >= 0 ? 'ok' : 'bad',
        ]
      : managed.tp1Hit
        ? ['En cours', `TP1 atteint · stop à l'entrée · ${nf(managed.progressR, 2)} R`, 'ok']
        : ['En cours', `${nf(managed.progressR, 2)} R · stop initial`, 'warn'];
    return `
    <article class="card">
      <h3>GESTION DE LA POSITION</h3>
      <div class="levels">
        ${row('État', status[0], status[2])}
        ${row('Résultat', status[1], status[2])}
        ${row('Stop à utiliser', nf(managed.tp1Hit ? levels.entry : levels.stopLoss))}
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
    : trendSuppressed
      ? `DIAGNOSTIC · score ${scoreLabel(snapshot.score)}/100 · non retenu en range`
      : `${snapshot.state} · score ${scoreLabel(snapshot.score)}/100`;

  box.innerHTML = `
    ${bannerHtml}
    <div class="direction ${dirClass}">
      <strong>${dirText}</strong>
      <span>${dirNote}</span>
    </div>
    <article class="card">
      <div class="card-head">
        <h3>ANALYSE DIRECTIONNELLE ${snapshot.mode.entryLabel}</h3>
        <span class="badge ${badge[1]}">${badge[0]}</span>
      </div>
      <p class="muted tiny">Entrée ${snapshot.mode.entryLabel} · Confirmation ${snapshot.mode.confirmLabel} · Contexte ${snapshot.mode.contextLabel}${snapshot.mode.entryLabel === 'M5' ? '' : ' · note et niveaux : moteur M5'}</p>
      <p class="small" style="margin:8px 0 10px">${stateText}</p>
      <div class="kv">${dirRows.join('')}</div>
      <ul class="reasons">${tagReasons(snapshot.reasons, state.mode).map((r) => `<li>${r}</li>`).join('')}</ul>
      ${skippedHtml}
    </article>

    <article class="card">
      <h3>SCORE DE CONFIANCE ${scoreLabel(snapshot.score)}/100</h3>
                  <p class="muted tiny" style="margin-top:2px">non validé par le labo 12 mois</p>
      <div class="progress"><i style="width:${snapshot.score == null ? 0 : Math.min(100, Math.max(0, snapshot.score))}%"></i></div>
      <p class="muted tiny">Indice de qualité de la configuration, calculé par le moteur M5. La lecture ${snapshot.mode.entryLabel} affiche la même note : ce n'est pas une seconde mesure. Ce n'est pas une probabilité de gain.</p>
    </article>

    <article class="card">
      <h3>NIVEAUX THÉORIQUES${snapshot.mode.entryLabel === 'M5' ? '' : ' · MOTEUR M5'}</h3>
      <div class="levels">${levelsHtml}</div>
      ${levels?.message ? `<p class="muted tiny" style="margin-top:8px">${levels.message}</p>` : ''}
    </article>
    ${managementHtml}

    ${trackingHtml}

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
    tile(`ADX 14 ${state.chartTf === 300 ? 'M5' : state.chartTf === 900 ? 'M15' : 'H1'}`, nf(adx(chartCandles(), 14).at(-1))),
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

function periodRows(r) {
  const period = r.period;
  if (!period) return [];
  const when = (seconds) => (seconds ? new Date(seconds * 1000).toLocaleString('fr-FR') : '—');
  return [
    row('Période couverte', period.from ? `${when(period.from)} → ${when(period.to)}` : '—'),
    row('Bougies M5 chargées', `${period.candles}`),
    row('Barres testées', `${period.tested}`),
    row('Horizon par trade', `${period.horizon} bougies`),
  ];
}

function renderStats() {
  const box = el('stats');
  if (!box) return;
  /* Le surlignage doit suivre le mode réellement rejoué. */
  for (const button of document.querySelectorAll('[data-stats-mode]')) {
    button.classList.toggle('active', button.dataset.statsMode === state.stats.mode);
  }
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
      ...periodRows(r),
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
    r.closed < 50
      ? 'Moins de 50 trades résolus : échantillon trop petit, ne rien en conclure.'
      : r.expectancyR <= 0
        ? 'Espérance négative : sur cette période, suivre tous les signaux aurait perdu de l’argent.'
        : r.expectancyR < 0.15
          ? 'Espérance positive mais faible : à peine de quoi couvrir les erreurs d’exécution.'
          : 'Espérance positive sur la période mesurée.';
  box.innerHTML = [
    ...periodRows(r),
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
  const open = openTrades();
  const wins = state.tracking.filter(
    (t) => t.alertEligible !== false && t.status === 'win' && t.exitAt && nyDayKey(t.exitAt) === nyDayKey(now()),
  ).length;
  box.innerHTML = [
    row('Gains du jour', String(wins), wins ? 'ok' : ''),
    row('Pertes du jour', `${losses} / ${max}`, losses >= max ? 'bad' : losses ? 'warn' : ''),
    row('Alertes en cours', String(open), ''),
    state.settings.dailyStop && losses >= max
      ? row('Alertes', 'coupées jusqu’à demain 8 h NY', 'bad')
      : row('Alertes', 'actives', 'ok'),
  ].join('');
}

const TRACK_LABELS = {
  win: 'gagnant',
  loss: 'perdant',
  expired: 'expiré',
  unknown: 'inconnu',
  open: 'en cours',
};

function outcomeText(trade) {
  if (!trade) return '';
  if (trade.status === 'open') return ' · en cours';
  if (trade.status === 'unknown') return ' · <strong>inconnu</strong> (trou de bougies, exclu)';
  const r = trade.resultRManaged;
  const sign = r > 0 ? '+' : '';
  const closure = trade.crossedClosure ? ' · fermeture traversée' : '';
  const how = trade.stopAtEntry
    ? " · stop ramené à l'entrée"
    : trade.tp3Hit
      ? ' · TP3'
      : trade.tp2Hit
        ? ' · TP2'
        : trade.tp1Hit
          ? ' · TP1'
          : trade.stopHit
            ? ' · stop'
            : '';
  return ` · ${TRACK_LABELS[trade.status] || trade.status} ${sign}${nf(r, 2)} R${how}${closure}`;
}

function renderJournal() {
  const box = el('journal');
  if (!box) return;
  if (!state.journal.length) {
    box.innerHTML = '<p class="muted small">Aucun signal enregistré pour le moment.</p>';
    return;
  }
  box.innerHTML = state.journal
    .map((entry) => {
      const time = new Date(entry.at * 1000).toLocaleString('fr-FR');
      const dir = entry.direction === 'BUY' ? 'buy' : 'sell';
      const tracked = state.tracking.find((t) => t.id === entry.id);
      const badge = entry.alertEligible
        ? '<span class="badge ok">alerte envoyée</span>'
        : '<span class="badge warn">non alertable</span>';
      const reason = entry.alertEligible ? '' : ` · ${entry.alertRejectReason || '—'}`;
      const size = entry.lot != null
        ? `${nf(entry.lot, 2)} lot · risque ${nf(entry.riskUsd, 2)} $ (${nf(entry.riskPct, 1)} %)`
        : 'volume indisponible';
      return `<div class="entry">
        <div class="entry-head">
          <span class="entry-dir ${dir}">${entry.direction} · ${entry.mode}</span>
          <span class="entry-time">${time}</span>
        </div>
        <div class="entry-detail">score ${nf(entry.score, 0)}/100 · ADX ${tfLabel(entry.mode)} ${nf(entry.adx, 1)} · RSI ${nf(entry.rsi, 1)} · ATR ${nf(entry.atr, 2)} · spread ${nf(entry.spread, 2)}</div>
        <div class="entry-detail">entrée ${nf(entry.entry)} · SL ${nf(entry.stop)} · TP1 ${nf(entry.tp1)} · TP2 ${nf(entry.tp2)} · TP3 ${nf(entry.tp3)}</div>
        <div class="entry-detail">${size}${outcomeText(tracked)}</div>
        <div class="entry-detail">${badge}${reason}</div>
      </div>`;
    })
    .join('');
}

function statsRows(stats) {
  const avg = (v, d = 1) => (v == null ? '—' : nf(v, d));
  const warn =
    stats.resolved < 50
      ? '<p class="muted small">Moins de 50 trades résolus : aucun verdict possible, les chiffres restent instables.</p>'
      : '';
  return [
    row('Signaux', `${stats.signals}`),
    row('Résolus', `${stats.resolved}`, stats.resolved >= 50 ? 'ok' : 'warn'),
    row('En cours', `${stats.open}`),
    row('Inconnus (exclus)', `${stats.unknown}`, stats.unknown ? 'warn' : ''),
    row('Gagnants / perdants', `${stats.wins} / ${stats.losses}`),
    row(`Taux TP1 (seuil ${nf(BREAKEVEN.tp1, 1)} %)`, `${nf(stats.winRate1, 1)} %`, stats.winRate1 >= BREAKEVEN.tp1 ? 'ok' : 'warn'),
    row(`Taux TP2 (seuil ${nf(BREAKEVEN.tp2, 1)} %)`, `${nf(stats.winRate2, 1)} %`, stats.winRate2 >= BREAKEVEN.tp2 ? 'ok' : 'warn'),
    row(`Taux TP3 (seuil ${nf(BREAKEVEN.tp3, 1)} %)`, `${nf(stats.winRate3, 1)} %`, stats.winRate3 >= BREAKEVEN.tp3 ? 'ok' : 'warn'),
    row('Espérance TP1', `${nf(stats.expectancy1, 2)} R`),
    row('Espérance TP2', `${nf(stats.expectancy2, 2)} R`),
    row('Espérance TP3', `${nf(stats.expectancy3, 2)} R`),
    row('Espérance stop suiveur', `${nf(stats.expectancyManaged, 2)} R`),
    row('Total TP1 / TP2 / TP3', `${nf(stats.total1, 1)} / ${nf(stats.total2, 1)} / ${nf(stats.total3, 1)} R`),
    row('Total stop suiveur', `${nf(stats.totalManaged, 2)} R`, stats.totalManaged > 0 ? 'ok' : 'bad'),
    row('Profit factor', Number.isFinite(stats.profitFactor) ? nf(stats.profitFactor, 2) : '∞'),
    row('Pire série de pertes', `${stats.worstStreak}`),
    row('Drawdown max', `${nf(stats.maxDrawdownR, 2)} R`, 'bad'),
    row('Résultat en $', `${nf(stats.resultUsd, 2)} $`, stats.resultUsd > 0 ? 'ok' : 'bad'),
    row('Résultat en % du capital', stats.resultPct == null ? '—' : `${nf(stats.resultPct, 2)} %`, stats.resultPct > 0 ? 'ok' : 'bad'),
    row('Score moyen gagnants / perdants', `${avg(stats.avgWinner.score)} / ${avg(stats.avgLoser.score)}`),
    row('ADX M5 moyen gagnants / perdants', `${avg(stats.avgWinner.adx)} / ${avg(stats.avgLoser.adx)}`),
    row('RSI moyen gagnants / perdants', `${avg(stats.avgWinner.rsi)} / ${avg(stats.avgLoser.rsi)}`),
    warn,
  ].join('');
}

function renderJournalStats() {
  const box = el('journal-stats');
  if (!box) return;
  /* Le risque journalisé est en dollars réels : le pourcentage doit l'être aussi. */
  const capitalReal = state.settings.accountType === 'cent' ? state.settings.capital / 100 : state.settings.capital;
  const { all, alertable } = summarizeTracking(state.tracking, { capital: capitalReal });
  /* Chaque strategie se lit seule : regime et mode, jamais melanges. */
  const groups = new Map();
  for (const entry of state.journal) {
    const key = `${entry.regime || 'RÉGIME ?'} · ${entry.mode || '—'}`;
    if (!groups.has(key)) groups.set(key, new Set());
    groups.get(key).add(entry.id);
  }
  const perStrategy = [...groups.entries()]
    .map(([key, ids]) => {
      const tracked = state.tracking.filter((t) => ids.has(t.id));
      const group = summarizeTracking(tracked, { capital: capitalReal });
      return `<h4>${key}</h4>${statsRows(group.all)}`;
    })
    .join('') || '<p class="muted small">Aucune entrée classée pour le moment.</p>';
  box.innerHTML = `
    ${row('Entrées journalisées', `${state.journal.length}`)}
    ${row('Trades résolus', `${all.resolved} / 50`)}
    ${row('Signaux en cours', `${all.open}`)}
    <h4>Par stratégie</h4>${perStrategy}
    <h4>Tous les signaux</h4>${statsRows(all)}
    <h4>Seulement les alertes envoyées</h4>${statsRows(alertable)}`;
}

function renderCounters() {
  const box = el('journal-counters');
  if (!box) return;
  const byCode = state.counters.byCode || {};
  const total = COUNTER_ORDER.reduce((sum, key) => sum + (byCode[key] || 0), 0);
  if (!total) {
    box.innerHTML = '<p class="muted small">Aucun refus enregistré pour le moment.</p>';
    return;
  }
  const rows = COUNTER_ORDER.filter((key) => byCode[key]).map((key) => row(COUNTER_LABELS[key], `${byCode[key]}`, 'warn'));
  const buckets = state.counters.scoreBuckets || {};
  const scoreRows = ['40-49', '30-39', 'moins30']
    .filter((key) => buckets[key])
    .map((key) => row(`Score ${key}`, `${buckets[key]}`));
  box.innerHTML = rows.join('') + (scoreRows.length ? `<h4>Distribution des refus de score</h4>${scoreRows.join('')}` : '');
}

/** Une ligne par signal, journal et suivi fusionnés, prête pour l'export. */
function journalRows() {
  return state.journal.map((entry) => {
    const tracked = state.tracking.find((t) => t.id === entry.id) || {};
    const iso = (seconds) => (seconds ? new Date(seconds * 1000).toISOString() : '');
    return {
      at: iso(entry.at),
      trigger: iso(entry.trigger),
      mode: entry.mode,
      regime: entry.regime ?? '',
      direction: entry.direction,
      score: entry.score,
      scoreV2: entry.scoreV2 ?? '',
      adx: entry.adx,
      rsi: entry.rsi,
      atr: entry.atr,
      spread: entry.spread,
      entry: entry.entry,
      stop: entry.stop,
      tp1: entry.tp1,
      tp2: entry.tp2,
      tp3: entry.tp3,
      lot: entry.lot,
      riskUsd: entry.riskUsd,
      riskPct: entry.riskPct,
      capital: entry.capital,
      capitalReal: entry.capitalReal,
      unit: entry.unit,
      accountType: entry.accountType,
      contractSize: entry.contractSize,
      alertEligible: entry.alertEligible,
      alertRejectReason: entry.alertRejectReason,
      status: tracked.status ?? '',
      exitAt: iso(tracked.exitAt),
      exitPrice: tracked.exitPrice ?? '',
      resultR1: tracked.resultR1 ?? '',
      resultR2: tracked.resultR2 ?? '',
      resultR3: tracked.resultR3 ?? '',
      resultRManaged: tracked.resultRManaged ?? '',
      mfeR: tracked.mfeR ?? '',
      maeR: tracked.maeR ?? '',
      bars: tracked.bars ?? '',
    };
  });
}

/* Export : partage natif iOS, puis telechargement, puis presse-papiers.
   Un toast part dans les trois cas : aucun echec silencieux. */
async function download(name, mime, content, count) {
  const blob = new Blob([content], { type: mime });
  const file = typeof File === 'function' ? new File([blob], name, { type: mime }) : null;

  const share = file && navigator.canShare && navigator.canShare({ files: [file] })
    ? () => navigator.share({ files: [file], title: name })
    : null;

  const downloadPath = () => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const clipboard = navigator.clipboard && navigator.clipboard.writeText
    ? () => navigator.clipboard.writeText(content)
    : null;

  await exportContent({
    count,
    share,
    download: downloadPath,
    clipboard,
    notify: (message, kind) => toast(message, kind),
    log: (message) => log(message),
  });
}

/** Change d'unite sans changer le capital reel : 200 cent <-> 2 $. */
function convertCapital(value, fromType, toType) {
  if (fromType === toType) return value;
  return toType === 'standard' ? value / 100 : value * 100;
}

/** Vide journal, suivi et compteurs ensemble : plus d'etat incoherent. */
function resetJournal() {
  state.journal = [];
  state.tracking = [];
  state.counters = { lastCandle: null, byCode: {}, scoreBuckets: {} };
  state.lastAlertKey = null;
  state.lastRiskyKey = null;
  persist(STORAGE.journal, state.journal);
  persist(STORAGE.tracking, state.tracking);
  persist(STORAGE.counters, state.counters);
}

function exportCsv() {
  const rows = journalRows();
  if (!rows.length) {
    toast('Journal vide : rien à exporter.', 'warn');
    return;
  }
  const header = Object.keys(rows[0]);
  const cell = (value) => {
    const text = value == null ? '' : String(value);
    return /[";\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const csv = [header.join(';'), ...rows.map((r) => header.map((h) => cell(r[h])).join(';'))].join('\n');
  download(stampName('csv'), 'text/csv;charset=utf-8', `\uFEFF${csv}`, rows.length);
}

function exportJson() {
  const rows = journalRows();
  if (!rows.length) {
    toast('Journal vide : rien à exporter.', 'warn');
    return;
  }
  download(stampName('json'), 'application/json', JSON.stringify(rows, null, 2), rows.length);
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

/* ------------------------------------------------------- stockage protege */

async function requestPersist() {
  if (state.persistState !== null) return;
  if (!navigator.storage || typeof navigator.storage.persist !== 'function') {
    state.persistState = 'unsupported';
    renderStorageState();
    return;
  }
  state.persistState = 'pending';
  renderStorageState();
  try {
    state.persistState = (await navigator.storage.persist()) ? 'yes' : 'no';
  } catch {
    state.persistState = 'no';
  }
  log(`Stockage persistant : ${state.persistState}`);
  renderStorageState();
}

function renderStorageState() {
  const box = el('storage-state');
  if (!box) return;
  const labels = { yes: 'oui', no: 'non', unsupported: 'non supporté', pending: 'demande en cours' };
  box.innerHTML = row(
    'Stockage protégé',
    labels[state.persistState] || 'pas encore demandé',
    state.persistState === 'yes' ? 'ok' : 'warn',
  );
}

function render() {
  renderHeader();
  renderNews();
  checkPreAlert();
  if (state.tab === 'reglages') {
    renderPushState();
    renderStorageState();
    renderDaily();
    refreshRobotState();
  }
  renderDecision();
  lotPanel();
  renderTrendPullback();
  if (state.tab === 'signaux') renderSignals();
  if (state.tab === 'scalp') renderScalp();
  if (state.tab === 'graphique') renderChart();
  if (state.tab === 'journal') {
    renderStats();
    renderJournalStats();
    renderCounters();
    renderJournal();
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
      if (status === 'CONNECTED') state.connAt = Date.now();
      state.conn = status;
      state.connDetail = detail || '';
      log(`Flux : ${status}${detail ? ` (${detail})` : ''}`);
      render();
    },
    onQuote: (quote) => {
      state.quote = quote;
      state.quoteAt = Date.now();
      state.stallStreak = 0;
      const opened = applyTick(quote.price, quote.epochSeconds);
      scheduleLiveRender();
      if (opened || !state.lastAnalysisAt || Date.now() - state.lastAnalysisAt > 15000) {
        state.lastAnalysisAt = Date.now();
        recompute();
      }
    },
    onCandles: (tag, candles) => {
      if (tag === 'M1') state.m1 = candles;
      if (tag === 'M5') state.m5 = candles;
      if (tag === 'M15') state.m15 = candles;
      if (tag === 'H1') state.h1 = candles;
      if (tag === 'H4') state.h4 = candles;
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

/* Saisie numerique : virgule francaise acceptee, refus jamais silencieux. */
function showFieldError(input, message) {
  input.classList.toggle('invalid', Boolean(message));
  const host = input.parentElement || input;
  let node = host.querySelector('.field-error');
  if (!node) {
    node = document.createElement('span');
    node.className = 'field-error';
    host.appendChild(node);
  }
  node.textContent = message || '';
  node.hidden = !message;
}

function bindNumberField(id, { label, min, max, integer = false, current, apply }) {
  const input = el(id);
  if (!input) return;

  input.addEventListener('input', () => {
    const { value, error } = parseNumber(input.value, { min, max, integer, label });
    if (error) {
      showFieldError(input, error);
      return;
    }
    showFieldError(input, null);
    apply(value);
  });

  /* Au sortir du champ, une valeur refusee laisse l'ancienne valeur affichee. */
  input.addEventListener('blur', () => {
    const { error } = parseNumber(input.value, { min, max, integer, label });
    if (!error) return;
    input.value = current();
    showFieldError(input, null);
    toast(`${label} : valeur ignorée, ancienne valeur conservée.`, 'warn');
  });
}

function wire() {
  el('start').addEventListener('click', startWatch);
  el('stop').addEventListener('click', stopWatch);
  document.addEventListener('click', (event) => {
    const scalpMode = event.target.closest && event.target.closest('[data-scalp-mode]');
    if (scalpMode) {
      state.settings.scalpNotifMode = scalpMode.dataset.scalpMode === 'confirm' ? SCALP_MODES.CONFIRM : SCALP_MODES.ALL;
      persist(STORAGE.settings, state.settings);
      toast(`Notifications scalp : ${state.settings.scalpNotifMode === 'confirm' ? 'confirmé seulement' : 'potentiel + confirmé'}.`, 'ok');
      render();
      return;
    }
    const rangeNotif = event.target.closest && event.target.closest('[data-range-notif]');
    if (rangeNotif) {
      state.settings.rangeNotif = !state.settings.rangeNotif;
      persist(STORAGE.settings, state.settings);
      toast(
        state.settings.rangeNotif
          ? 'Notifications range réactivées : signal non validé, à vos risques.'
          : 'Notifications range désactivées : labo 12 mois non validé.',
        state.settings.rangeNotif ? 'warn' : 'ok',
      );
      render();
      return;
    }
    const exportForward = event.target.closest && event.target.closest('#pr-forward-export');
        if (exportForward) {
          const blob = new Blob([prForwardText(state.prForward, now())], { type: 'text/plain;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = `forward-pr-${nyDayKey(now())}.txt`;
          link.click();
          URL.revokeObjectURL(url);
          toast(`${state.prForward.length} enregistrement(s) exporté(s).`, 'ok');
          return;
        }
        const modeButton = event.target.closest && event.target.closest('[data-pr-mode]');
    if (modeButton) {
      state.settings.prNotifMode = modeButton.dataset.prMode === 'signal' ? PR_NOTIF_MODES.SIGNAL : PR_NOTIF_MODES.ALL;
      persist(STORAGE.settings, state.settings);
      toast(`Notifications : ${state.settings.prNotifMode === 'signal' ? 'signal 4/4 seulement' : 'tous les états'}.`, 'ok');
      render();
      return;
    }
    const resetTracking = event.target.closest && event.target.closest('#reset-tracking');
    if (resetTracking) {
      const open = state.tracking.filter((t) => t.status === 'open');
      for (const trade of open) {
        trade.status = 'expired';
        trade.expiredBy = 'réinitialisée manuellement';
        trade.exitAt = now();
      }
      state.lastAlertKey = null;
      state.lastAlertAt = null;
      persist(STORAGE.tracking, state.tracking);
      toast(
        open.length
          ? `${open.length} position(s) suivie(s) réinitialisée(s) : les signaux repartent.`
          : 'Aucune position suivie à réinitialiser.',
        'ok',
      );
      render();
      return;
    }

    const button = event.target.closest && event.target.closest('#pr-notif-on, #pr-notif-test');
    if (!button) return;
    if (button.id === 'pr-notif-on') enableNotifications();
    else testPrNotification();
  });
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

  bindNumberField('capital', {
    label: 'Capital',
    min: 0.01,
    max: 1000000000,
    current: () => state.settings.capital,
    apply: (value) => {
      state.settings.capital = value;
      persist(STORAGE.settings, state.settings);
      recompute();
    },
  });

  el('account-type').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-account]');
    if (!button) return;
    const next = button.dataset.account === 'standard' ? 'standard' : 'cent';
    if (next === state.settings.accountType) return;
    /* Le capital reel ne change pas : seule son unite d'affichage change. */
    state.settings.capital = convertCapital(state.settings.capital, state.settings.accountType, next);
    state.settings.accountType = next;
    for (const b of el('account-type').children) b.classList.toggle('active', b === button);
    el('capital').value = state.settings.capital;
    persist(STORAGE.settings, state.settings);
    recompute();
    render();
  });

  bindNumberField('risk', {
    label: 'Risque',
    min: 0.1,
    max: 100,
    current: () => state.settings.risk,
    apply: (value) => {
      state.settings.risk = value;
      persist(STORAGE.settings, state.settings);
      recompute();
    },
  });

  /* Lot saisi : jamais propose par defaut, l'alerte LOT TROP GROS se declenche
     au-dela de 10 % du capital reel. */
  el('lot-manuel').addEventListener('input', (event) => {
    const raw = String(event.target.value || '').trim().replace(',', '.');
    state.settings.lotManuel = raw === '' ? null : Number(raw);
    persist(STORAGE.settings, state.settings);
    lotPanel();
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

  bindNumberField('max-open', {
    label: 'Positions max',
    min: 1,
    max: 5,
    integer: true,
    current: () => state.settings.maxOpenTrades ?? 1,
    apply: (value) => {
      state.settings.maxOpenTrades = value;
      persist(STORAGE.settings, state.settings);
      recompute();
    },
  });

  bindNumberField('slippage', {
    label: 'Slippage',
    min: 0,
    max: 2,
    current: () => state.settings.slippageUsd ?? 0.2,
    apply: (value) => {
      state.settings.slippageUsd = value;
      persist(STORAGE.settings, state.settings);
      recompute();
    },
  });

  el('alert-potential').addEventListener('change', (event) => {
    state.settings.alertPotential = event.target.checked;
    persist(STORAGE.settings, state.settings);
  });

  el('notify-risky').addEventListener('change', (event) => {
    state.settings.notifyRiskyEntry = event.target.checked;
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

  bindNumberField('min-score', {
    label: 'Score minimum',
    min: 0,
    max: 100,
    integer: true,
    current: () => state.settings.minScore || 0,
    apply: (value) => {
      state.settings.minScore = value;
      persist(STORAGE.settings, state.settings);
    },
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

  el('journal-csv').addEventListener('click', exportCsv);
  el('journal-json').addEventListener('click', exportJson);

  el('journal-clear').addEventListener('click', () => {
    if (!window.confirm(clearMessage(state.journal.length))) return;
    resetJournal();
    renderJournal();
    renderJournalStats();
    renderCounters();
    toast('Journal, suivi et compteurs remis à zéro.', 'ok');
  });
}

function boot() {
  load();
  el('capital').value = state.settings.capital;
  el('risk').value = state.settings.risk;
  el('lot-manuel').value = state.settings.lotManuel ? String(state.settings.lotManuel) : '';
  setInterval(tickPlanClock, 1000);
  for (const b of el('account-type').children) {
    b.classList.toggle('active', b.dataset.account === (state.settings.accountType || 'cent'));
  }
  el('alert-confirmed').checked = state.settings.alertConfirmed;
  el('alert-potential').checked = state.settings.alertPotential;
  el('notify-risky').checked = Boolean(state.settings.notifyRiskyEntry);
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
  setInterval(tickFreshness, 1000);
  document.addEventListener('pointerdown', unlockSpeech, { once: true });
  document.addEventListener('keydown', unlockSpeech, { once: true });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (state.settings.wakeLock) setWakeLock(true);
    if (!state.watch) return;
    /* iOS suspend la socket sans la fermer : on regarde l'age avant d'afficher LIVE.
       Marche ferme : ce silence est normal, on ne coupe rien. */
    if (!marketIsClosed() && client && client.isOpen() && isStalled(true, quoteAgeMs())) {
      log('Retour dans l’app : flux silencieux, reconnexion.');
      state.stallStreak += 1;
      client.markStalled(state.stallStreak);
      renderFreshness();
      return;
    }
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

/* En navigateur, document existe : le démarrage est normal. En test Node,
   l'import du module ne doit pas tenter de toucher au DOM. */
if (typeof document !== 'undefined' && !globalThis.GSP_TEST_NO_BOOT) boot();

/* Exporté uniquement pour les tests du journal (aucun effet en production). */
export {
  state,
  alertOn,
  addJournal,
  buildJournalEntry,
  trackStart,
  trackUpdate,
  countRefusal,
  journalRows,
  exportCsv,
  exportJson,
  openTrades,
  dailyLosses,
  convertCapital,
  resetJournal,
};
