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
  sizePosition,
} from './engine.js';
import { ARBITRATION, CONFLIT_TEXTE, arbitrate, regimeFor } from './regime_arbiter.js';
import { PR_STATES, evaluatePullbackRejet, prAlertKey } from './pullback_rejet.js';
import { PLAN_STATES, advancePlan, closeClock, evaluatePlan } from './plan.js';
import { TP_DEFAULTS, TP_LABEL, TP_STATES, evaluateTrendPullback, laboModuleSignal, laboResolve, laboStats, lotRisk, normalizeJournal } from './trend_pullback.js';
import { EA_LABEL, eaJournalEntry, eaParamsRows, evaluateEmaAvalement, resolveEmaAvalement } from './ema_avalement.js';
import {
  GSB_ENGINE, evaluateGoldSniper, gsbJournalEntry, gsbParamsRows, gsbStats,
  gsbTicket, gsbTrailingView, resolveGsbSignal,
} from './gold_sniper_breakout.js';
import { PR_FORWARD_MAX, prForwardRecord, prForwardResolve, prForwardStamp, prForwardText } from './pr_forward.js';
import { PR_NOTIF_MODES, PR_NOTIF_TAG, createPrNotifState, nextPrNotification, prNotificationText } from './pr_notify.js';
import { blackoutAt, formatCountdown, stampMada, upcomingEvents } from './news.js';
import { BREAKEVEN, TRACK_HORIZON, isMarketClosed, replay, resolveTrade, summarizeTracking } from './stats.js';
import {
  CHECKLIST_ITEMS,
  CONFIRMED_MIN_SCORE,
  CONFIRMED_SAMPLE,
  LIMIT_TAGS,
  PRO_LIMITS,
  markNonTradable,
  checklistState,
  confirmedCsv,
  confirmedHistory,
  confirmedKey,
  confirmedStats,
  fromPushSignal,
  isConfirmed,
  nonTradableLabel,
  proLimits,
  rByPeriod,
  resolveConfirmed,
} from './confirmed.js';
import { proLot } from './lot_pro.js';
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
  MODES,
  prepareInputs,
  stamp,
} from './analysis.js';

const VERSION = '3.0.4 (web)';
/* Moteur unique : l'ancien moteur est arrêté. Aucun de ses signaux n'est écrit,
   journalisé, notifié ni compté. Seule la lecture de son journal reste. */
const LEGACY_ENGINE = false;

/* Le service worker dépose les push reçus app fermée dans ce cache. */
const PUSH_STASH = 'gsp-push-v1';

const STORAGE = {
  settings: 'gsp.settings.v2',
  journal: 'gsp.journal.v2',
  tracking: 'gsp.tracking.v2',
  counters: 'gsp.counters.v2',
  prNotif: 'gsp.prnotif.v1',
  prForward: 'gsp.prforward.v1',
  labo: 'gsp.labo.v1',
  checks: 'gsp.confirmed.checks.v1',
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
  symbols: [],
  decision: null,
  analysis: {},
  plan: {},
  planMemo: {},
    tp: null,
    ema: null,
    gsb: null,
  labo: [],
  tpMemo: null,
  mode: 'M15',
  chartTf: 300,
  chartView: { offset: 0, count: 90 },
  logs: [],
  journal: [],
  checks: {},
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
    riskPro: 2,
    limitDayR: -2,
    limitWeekR: -5,
  },
  stats: { mode: 'M15', result: null, running: false, at: null },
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
  if (state.tab === 'reglages') render();
}

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE.settings) || 'null');
    if (saved) state.settings = { ...state.settings, ...saved };
    if (!state.settings.prNotifMode) state.settings.prNotifMode = PR_NOTIF_MODES.ALL;
    /* Migration douce : aucune entrée perdue, champs neufs à leur valeur par défaut. */
    state.journal = normalizeJournal(JSON.parse(localStorage.getItem(STORAGE.journal) || '[]'));
    state.labo = JSON.parse(localStorage.getItem(STORAGE.labo) || '[]');
    state.tracking = JSON.parse(localStorage.getItem(STORAGE.tracking) || '[]');
      state.prForward = JSON.parse(localStorage.getItem(STORAGE.prForward) || '[]');
    state.prNotif = createPrNotifState(JSON.parse(localStorage.getItem(STORAGE.prNotif) || 'null'));
    const counters = JSON.parse(localStorage.getItem(STORAGE.counters) || 'null');
    if (counters) state.counters = { lastCandle: null, byCode: {}, scoreBuckets: {}, ...counters };
    state.checks = JSON.parse(localStorage.getItem(STORAGE.checks) || '{}') || {};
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
    mode: { key: 'demo', label: 'M5 (test)' },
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
  const arbRangeDir = null;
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

/** Un seul ADX par timeframe, toujours etiquete. */
const tfLabel = (mode) => (mode === 'M15' ? 'M15' : 'M5');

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

/* ------------------------------------------- plan à la clôture (analyse manuelle) */

/* Les deux modules gardent leur carte. Le plan ne remplace rien : il ajoute la
   lecture « clôture M5, zone, rejet, entrée/SL/TP » de l'analyse manuelle, sur
   bougies closes uniquement. */
function updatePlan(nowSeconds, price) {
  for (const module of ['PR']) {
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
  for (const module of ['PR']) {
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
  const titre = 'Pullback + Rejet';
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
function capitalLabel() {
  const capital = Number(state.settings.capital) || 0;
  return state.settings.accountType === 'cent'
    ? `${nf(capital, 0)} cent = ${nf(capital / 100, 2)} $ réel`
    : `${nf(capital, 2)} $`;
}

function trendEntriesToday(jour) {
  return state.journal.filter((e) => e && e.engine === 'TREND_PULLBACK' && e.at && nyDayKey(e.at) === jour);
}

/** Résout un signal Trend Pullback en R, avec les règles de la carte. */
function resolveTrendJournal(nowSeconds) {
  const closed = state.m5.filter((c) => c.epochSeconds + 300 <= nowSeconds);
  const max = TP_DEFAULTS.expiryCandles;
  let changed = false;
  for (const e of state.journal) {
    if (!e || e.engine !== 'TREND_PULLBACK' || e.r !== undefined) continue;
    const issue = resolveConfirmed(e, closed, max);
    if (!issue) continue;
    e.r = issue.r;
    e.exitAt = issue.exitAt;
    e.status = issue.r > 0 ? 'win' : issue.r < 0 ? 'loss' : 'expired';
    changed = true;
  }
  if (changed) persist(STORAGE.journal, state.journal);
}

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
  resolveTrendJournal(nowSeconds);
  const jour = nyDayKey(nowSeconds);
  const signauxJour = state.journal.filter(
    (e) => e && e.engine === 'TREND_PULLBACK' && e.at && nyDayKey(e.at) === jour,
  ).length;
  return { mid, spread, blackout, signauxJour, perte: trendDailyLoss(nowSeconds) };
}

/** Journalise le signal validé, format inchangé, champ engine ajouté. */
function recordTrendJournal(tp, nowSeconds, limite = null) {
  const bougie = Math.floor(nowSeconds / 300) * 300 - 300;
  const id = `TP|${tp.direction}|${bougie}`;
  const entree = {
    id,
    key: confirmedKey({ direction: tp.direction, zones: tp.zones, trigger: bougie, entry: tp.plan.entry }),
    zones: tp.zones ? { support: tp.zones.support, resistance: tp.zones.resistance } : null,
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
  };
  Object.assign(entree, markNonTradable(entree, limite));
  const deja = state.journal.some(
    (e) => e && (e.id === id || (isConfirmed(entree) && confirmedKey(e) === entree.key)),
  );
  if (deja) return;
  state.journal.push(entree);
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
  const limite = limitePro();
  if (limite.veto && (tp.state === TP_STATES.SIGNAL || tp.state === TP_STATES.SIGNAL_FORT)) {
    tp.limitVeto = limite;
  }
  state.tp = tp;
  /* La limite R bloque l'exécution, jamais l'enregistrement ni les stats. */
  if (tp.direction && tp.plan) recordTrendJournal(tp, nowSeconds, limite);
  updateLabo(nowSeconds);
  return tp;
}

/* ------------------------------------------- module EMA AVALEMENT (v29.6.5) */

/** Résolution en R des lignes du module : TP 2 R, SL -1 R, breakeven 0 R, expiration 0 R. */
function resolveEmaJournal(nowSeconds) {
  const closed = state.m15.filter((c) => c.epochSeconds + 900 <= nowSeconds);
  let changed = false;
  for (const e of state.journal) {
    if (!e || e.engine !== 'EMA_AVALEMENT' || e.r !== undefined) continue;
    const issue = resolveEmaAvalement(e, closed);
    if (!issue) continue;
    e.r = issue.r;
    e.exitAt = issue.exitAt;
    e.status = issue.r > 0 ? 'win' : issue.r < 0 ? 'loss' : 'expired';
    changed = true;
  }
  if (changed) persist(STORAGE.journal, state.journal);
}

/** Une ligne de journal par bougie M15 : c'est la clé anti-doublon du module. */
function recordEmaJournal(sig, nowSeconds) {
  const entree = eaJournalEntry(sig, nowSeconds);
  if (!entree) return;
  entree.capital = state.settings.capital;
  entree.accountType = state.settings.accountType;
  if (state.journal.some((e) => e && e.id === entree.id)) return;
  state.journal.push(entree);
  persist(STORAGE.journal, state.journal);
}

function updateEmaAvalement(nowSeconds) {
  resolveEmaJournal(nowSeconds);
  const sig = evaluateEmaAvalement({
    h1: state.h1,
    m15: state.m15,
    nowSec: nowSeconds,
    journal: state.journal,
    settings: {
      capital: state.settings.capital,
      accountType: state.settings.accountType,
      riskPct: state.settings.riskPro,
    },
  });
  state.ema = sig;
  if (sig.signalOk) recordEmaJournal(sig, nowSeconds);
  return sig;
}

function emaCardHtml(sig) {
  if (!sig) return '<p class="muted tiny">Module EMA Avalement : en attente des données.</p>';
  /* Niveaux affichés seulement si le motif existe : sinon des chiffres sans signal. */
  const plan = sig.conditionsOk ? sig.plan : null;
  const lot = sig.lot;
  const conditions = sig.conditions.map((c) => `
    <div class="row tp-detail"><span>${c.ok ? '✓' : '✕'} ${c.key}</span><span>${c.ok ? 'OK' : 'NON'}</span></div>
    <p class="muted tiny">${c.text}</p>`).join('');
  const refus = sig.refus.map((r) => `<p class="tiny bad">${r.text}</p>`).join('');
  const params = eaParamsRows(sig.params)
    .map(([cle, valeur]) => `<div class="row"><span>${cle}</span><span>${valeur}</span></div>`)
    .join('');
  const tone = sig.signalOk ? (sig.direction === 'BUY' ? 'buy' : 'sell') : 'idle';
  const titre = sig.signalOk ? `${sig.direction} · ${EA_LABEL}` : sig.state;
  const lotTexte = lot && lot.valid
    ? `${nf(lot.lot, 2)} lot · risque ${nf(lot.riskRealUsd)} $ (${nf(lot.realRiskPct, 1)} %)`
    : '—';
  return `
    <div class="card-head"><h3>EMA AVALEMENT · H1 → M15</h3><span class="badge">${sig.state}</span></div>
    <div class="pr-state ${tone}">${titre}</div>
    ${sig.signalOk ? '' : '<p class="muted tiny">Module indépendant : les quatre conditions se lisent sur bougies H1 et M15 clôturées. Tant qu’une seule manque, aucun signal n’est retenu.</p>'}
    <div class="levels">${conditions}</div>
    ${refus}
    <div class="levels">
      <div class="row"><span>Entrée</span><span>${plan ? nf(plan.entry) : '—'}</span></div>
      <div class="row"><span>Stop loss</span><span>${plan ? nf(plan.stopLoss) : '—'}</span></div>
      <div class="row"><span>TP ${plan ? nf(plan.tpR, 0) : '2'} R</span><span>${plan ? nf(plan.tp) : '—'}</span></div>
      <div class="row"><span>Breakeven ${plan ? nf(plan.beR, 0) : '1'} R</span><span>${plan ? nf(plan.beTrigger) : '—'}</span></div>
      <div class="row"><span>Risque stop</span><span>${plan && sig.riskUsd !== null ? `${nf(sig.riskUsd)} $` : '—'}</span></div>
      <div class="row"><span>Lot Cent/Standard</span><span>${plan ? lotTexte : '—'}</span></div>
      <div class="row"><span>Séance</span><span>${sig.session.label}</span></div>
      <div class="row"><span>ATR M15</span><span>${sig.atrM15 === null ? '—' : `${nf(sig.atrM15)} $`}</span></div>
      <div class="row"><span>Signaux du jour</span><span>${sig.quota.used}/${sig.quota.max}</span></div>
      <div class="row"><span>Pause après SL</span><span>${sig.cooldown.active ? `${sig.cooldown.resteMin} min` : 'aucune'}</span></div>
      <div class="row"><span>Bougie M15</span><span>${sig.trigger ? stamp(sig.candleAt) : '—'}</span></div>
    </div>
    ${lot && lot.warnText ? `<p class="tiny bad">${lot.warnText}</p>` : ''}
    <details class="tp-params"><summary>Paramètres du module</summary><div class="levels">${params}</div></details>
    <p class="muted tiny">${sig.h1Count} bougies H1 et ${sig.m15Count} M15 clôturées lues. Lot calculé par le module Cent/Standard existant, inchangé.</p>`;
}

function renderEmaAvalement() {
  const node = el('ema-card');
  if (node) node.innerHTML = emaCardHtml(state.ema);
}

/* ---------------------------------------------------- Gold Sniper Breakout */

function closedM15Now(nowSeconds) {
  return state.m15.filter((c) => Number.isFinite(c.epochSeconds) && c.epochSeconds + 900 <= nowSeconds);
}

/** Résolution en R des lignes du module, sur bougies M15 clôturées. */
function resolveGsbJournal(nowSeconds) {
  const closed = closedM15Now(nowSeconds);
  let changed = false;
  for (const e of state.journal) {
    if (!e || e.engine !== GSB_ENGINE || e.r !== undefined) continue;
    const issue = resolveGsbSignal(e, closed);
    if (!issue) continue;
    e.r = issue.r;
    e.exitAt = issue.exitAt;
    e.exitPrice = issue.price;
    e.status = issue.r > 0 ? 'win' : issue.r < 0 ? 'loss' : 'flat';
    changed = true;
  }
  if (changed) persist(STORAGE.journal, state.journal);
}

/** Une ligne de journal par signal 5/5 : jamais pour un refus. */
function recordGsbJournal(sig, nowSeconds) {
  const entree = gsbJournalEntry(sig, nowSeconds);
  if (!entree) return;
  entree.capital = state.settings.capital;
  entree.accountType = state.settings.accountType;
  if (state.journal.some((e) => e && e.id === entree.id)) return;
  state.journal.unshift(entree);
  state.journal = state.journal.slice(0, 300);
  persist(STORAGE.journal, state.journal);
}

function updateGoldSniper(nowSeconds) {
  resolveGsbJournal(nowSeconds);
  const sig = evaluateGoldSniper({
    m15: state.m15,
    nowSec: nowSeconds,
    journal: state.journal,
    settings: {
      capital: state.settings.capital,
      accountType: state.settings.accountType,
      riskPct: state.settings.riskPro,
    },
  });
  state.gsb = sig;
  if (sig.signalOk) recordGsbJournal(sig, nowSeconds);
  return sig;
}

function gsbStatsHtml() {
  const stats = gsbStats(state.journal);
  if (!stats.signals) return '<p class="muted tiny">Aucun signal 5/5 journalisé pour ce module.</p>';
  return [
    row('Signaux 5/5', `${stats.signals}`),
    row('Résolus', `${stats.resolved50}/${stats.window}`),
    row('Total en R', `${nf(stats.totalR, 2)} R`, stats.totalR > 0 ? 'ok' : stats.totalR < 0 ? 'bad' : ''),
    row('Winrate', stats.winrate === null ? '—' : `${nf(stats.winrate, 0)} %`),
    row('Gains / pertes', `${stats.wins} / ${stats.losses}`),
    stats.resolved < 50 ? '<p class="muted tiny">Moins de 50 trades résolus : chiffres instables, aucun verdict.</p>' : '',
  ].join('');
}

function conditionsOkNote(sig) {
  if (sig.signalOk) return '';
  if (sig.conditionsOk) return '<p class="tiny warn">CONDITIONS RÉUNIES · NON VALIDÉ : un garde-fou bloque le signal.</p>';
  return '<p class="muted tiny">Cinq conditions obligatoires : tant qu’une seule manque, aucun niveau n’est affiché.</p>';
}

function gsbCardHtml(sig) {
  if (!sig) return '<p class="muted tiny">Module Gold Sniper Breakout : en attente des données.</p>';
  /* Niveaux affichés seulement si les 5 conditions sont réunies. */
  const plan = sig.conditionsOk ? sig.plan : null;
  const conditions = sig.conditions.map((c) => `
    <div class="row tp-detail"><span>${c.ok ? '✓' : '✕'} ${c.key}</span><span>${c.ok ? 'OK' : 'NON'}</span></div>
    <p class="muted tiny">${c.text}</p>`).join('');
  const refus = sig.refus.map((r) => `<p class="tiny bad">${r.text}</p>`).join('');
  const params = gsbParamsRows()
    .map(([cle, valeur]) => `<div class="row"><span>${cle}</span><span>${valeur}</span></div>`)
    .join('');
  const tone = sig.signalOk ? (sig.direction === 'BUY' ? 'buy' : 'sell') : 'idle';
  const titre = sig.signalOk ? `${sig.direction} · GOLD SNIPER BREAKOUT` : sig.state;
  const suivi = sig.signalOk && sig.plan
    ? gsbTrailingView({ ...sig.plan, direction: sig.direction, atr: sig.atrM15, trigger: sig.trigger }, closedM15Now(now()))
    : null;
  const lotTexte = sig.lot && sig.lot.valid
    ? `${nf(sig.lot.lot, 2)} lot · risque ${sig.lot.riskDisplay} (${nf(sig.lot.realRiskPct, 1)} %)`
    : '—';
  return `
    <div class="card-head"><h3>GOLD SNIPER BREAKOUT · M15</h3><span class="badge">${sig.state}</span></div>
    <div class="pr-state ${tone}">${titre}</div>
    <p class="muted tiny">${sig.m15Count} bougies M15 clôturées sur ${sig.minCandles} requises · Spread : non disponible dans le flux, filtre désactivé.</p>
    <div class="levels">${conditions}</div>
    ${conditionsOkNote(sig)}
    ${refus}
    <div class="levels">
      <div class="row"><span>Entrée</span><span>${plan ? nf(plan.entry) : '—'}</span></div>
      <div class="row"><span>Stop loss (1,8 ATR)</span><span>${plan ? nf(plan.stopLoss) : '—'}</span></div>
      <div class="row"><span>TP (3,0 ATR)</span><span>${plan ? nf(plan.tp) : '—'}</span></div>
      <div class="row"><span>Distance du stop</span><span>${plan ? `${nf(plan.risk)} $` : '—'}</span></div>
      <div class="row"><span>Lot Cent/Standard</span><span>${plan ? lotTexte : '—'}</span></div>
      <div class="row"><span>Séance</span><span>${sig.session ? sig.session.label : '—'}</span></div>
      <div class="row"><span>ATR M15</span><span>${sig.atrM15 === null || sig.atrM15 === undefined ? '—' : `${nf(sig.atrM15)} $`}</span></div>
      <div class="row"><span>Signaux du jour</span><span>${sig.quota.used}/${sig.quota.max}</span></div>
      <div class="row"><span>Pause après SL</span><span>${sig.cooldown.active ? `${sig.cooldown.resteMin} min` : 'aucune'}</span></div>
      <div class="row"><span>Bougie M15</span><span>${sig.trigger ? stamp(sig.candleAt) : '—'}</span></div>
    </div>
    ${suivi ? `<div class="levels">
      <div class="row"><span>SL suiveur</span><span>${nf(suivi.sl)}${suivi.slActive ? '' : ' (pas encore armé)'}</span></div>
      <div class="row"><span>TP suiveur</span><span>${nf(suivi.tp)}${suivi.tpHeldByInitial ? ' = TP initial' : ''}</span></div>
      <div class="row"><span>Meilleur prix</span><span>${nf(suivi.best)} · ${nf(suivi.profitAtr, 2)} ATR</span></div>
      <div class="row"><span>R verrouillé</span><span>${nf(suivi.lockedR, 2)} R</span></div>
    </div>` : ''}
    ${plan ? '<button type="button" class="link" data-gsb-copy>Copier le ticket</button>' : ''}
    <details class="tp-params"><summary>Paramètres du module</summary><div class="levels">${params}</div></details>
    <h4>Journal du module</h4>
    ${gsbStatsHtml()}`;
}

function renderGoldSniper() {
  const node = el('gsb-card');
  if (node) node.innerHTML = gsbCardHtml(state.gsb);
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
  if (!tp || !tp.blocks) return '<p class="muted tiny">Moteur Trend Pullback : en attente des données.</p>';
  const bias = tp.bias || {};
  const dir = tp.direction;
  const tone = dir === 'BUY' ? 'buy' : dir === 'SELL' ? 'sell' : 'idle';
  const titre = dir ? `${dir} · ${TP_LABEL}` : 'EN ATTENTE';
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
    <div class="tp-dir"><span>Direction retenue</span><strong>${bias.directionLabel || tp.directionLabel || '—'}</strong></div>
    <p class="tp-reason">${bias.reason || ''}</p>
    ${tp.veto ? `<p class="tiny bad">VETO · ${tp.veto.code} — ${tp.veto.text}</p>` : ''}
    ${tp.limitVeto ? `<p class="tiny bad" id="non-tradable">${LIMIT_TAGS[tp.limitVeto.veto] || 'NON TRADABLE'} — enregistré, résolution suivie, exécution bloquée.</p>` : ''}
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
    ${lotProHtml(tp)}
    ${signalConfirme(tp) ? checklistProHtml(tp) : ''}
    ${limitesHtml(tp)}
    <p class="muted tiny">${tp.session.text}</p>`;
}

function renderTrendPullback() {
  const html = tpCardHtml(state.tp);
  const node = el('tp-card');
  if (node) node.innerHTML = html;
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

/* ------------------------------------------------- pack pro · v29.6.4 */

/** Signal confirmé : score ≥ 75, état SIGNAL, aucun veto moteur. Une limite R
    n'enlève pas la confirmation : elle rend le signal non tradable. */
function signalConfirme(tp) {
  if (!tp || tp.veto) return false;
  const confirme = tp.state === TP_STATES.SIGNAL || tp.state === TP_STATES.SIGNAL_FORT;
  return confirme && Number(tp.scoreTotal) >= CONFIRMED_MIN_SCORE;
}

/** Limites Pro du jour et de la semaine, calculées sur les confirmés résolus. */
function limitePro() {
  const periode = rByPeriod(state.journal, now());
  return proLimits({
    dayR: periode.dayR,
    weekR: periode.weekR,
    dayLimit: state.settings.limitDayR ?? PRO_LIMITS.day,
    weekLimit: state.settings.limitWeekR ?? PRO_LIMITS.week,
  });
}

/** Calculateur de lot : part du risque, distance entrée-SL, contrat du compte. */
function lotProHtml(tp) {
  const plan = tp && tp.plan;
  if (!plan || plan.entry == null || plan.stopLoss == null) return '';
  const risque = proLot({
    capital: state.settings.capital,
    accountType: state.settings.accountType,
    riskPct: state.settings.riskPro ?? 2,
    entry: plan.entry,
    stop: plan.stopLoss,
  });
  const alerte = risque.minimum
    ? `<p class="tiny bad" id="lot-pro-alert">LOT MINIMUM 0,01 = RISQUE RÉEL ${nf(risque.realRiskPct, 1)} %</p>`
    : `<p class="muted tiny" id="lot-pro-text">${risque.text}</p>`;
  return `
  <div class="pro-block" id="lot-pro">
    <div class="card-head"><h4>CALCULATEUR DE LOT PRO</h4><span class="badge">${risque.accountType === 'cent' ? 'CENT' : 'STANDARD'}</span></div>
    ${row('Capital réel', `${nf(risque.capitalReal, 2)} $`)}
    ${row('Distance entrée-SL', `${nf(risque.stopUsd)} $`)}
    ${row('Contrat', `${risque.contractSize} once / lot`)}
    <label class="field">
      <span>Risque par trade (%)</span>
      <input id="risk-pro" type="text" inputmode="decimal" autocomplete="off" value="${nf(state.settings.riskPro ?? 2, 1)}" />
    </label>
    ${row('Lot calculé', risque.lot == null ? '—' : nf(risque.lot))}
    ${row('Risque réel', risque.riskDisplay, risque.minimum ? 'bad' : '')}
    ${alerte}
    <p class="muted tiny">Calcul seulement : aucun ordre n'est envoyé. Recopie le lot dans MT5 et vérifie le stop avant d'entrer.</p>
  </div>`;
}

/** Checklist d'exécution : elle encadre l'entrée, elle ne valide pas le signal. */
function checklistProHtml(tp) {
  const cle = confirmedKey(tp) || 'signal';
  const coche = state.checks[cle] || {};
  const bloque = Boolean(tp && tp.limitVeto);
  const etat = checklistState(coche, { blocked: bloque });
  const cases = CHECKLIST_ITEMS.map((item) => `
    <label class="switch">
      <span>${item.label}</span>
      <input type="checkbox" data-check="${item.key}" ${coche[item.key] ? 'checked' : ''} ${bloque ? 'disabled' : ''} />
    </label>`).join('');
  return `
  <div class="pro-block" id="checklist-pro">
    <div class="card-head"><h4>CHECKLIST D'EXÉCUTION</h4><span class="badge ${etat.ready ? 'ok' : 'bad'}">${etat.label}</span></div>
    ${cases}
    <p class="tiny ${etat.ready ? 'ok' : 'bad'}">${etat.done}/${etat.total}${etat.ready ? ' — tout est coché, le plan est prêt.' : etat.blocked ? ` — ${LIMIT_TAGS[tp.limitVeto.veto] || 'limite atteinte'} : entrée interdite.` : ` — ${etat.missing.join(' · ')}`}</p>
    <p class="muted tiny">La checklist ne crée ni ne valide un signal : elle encadre l'exécution.</p>
  </div>`;
}

/** État des limites, sur la carte comme dans les réglages. */
function limitesHtml(tp) {
  const limite = (tp && tp.limitVeto) || limitePro();
  return `
  <div class="pro-block" id="limites-pro">
    <div class="card-head"><h4>LIMITES PRO</h4><span class="badge ${limite.veto ? 'bad' : 'ok'}">${LIMIT_TAGS[limite.veto] || 'SOUS LES LIMITES'}</span></div>
    ${row('R du jour', `${nf(limite.dayR)} / ${nf(limite.dayLimit)} R`, limite.dayR <= limite.dayLimit ? 'bad' : '')}
    ${row('R de la semaine', `${nf(limite.weekR)} / ${nf(limite.weekLimit)} R`, limite.weekR <= limite.weekLimit ? 'bad' : '')}
    ${limite.veto ? `<p class="tiny bad" id="limite-veto">VETO · ${limite.text} — exécution bloquée, le signal reste enregistré et suivi.</p>` : ''}
  </div>`;
}

/** Même état des limites, en clair, dans les réglages. */
function renderLimitesReglages() {
  const box = el('limites-panel');
  if (!box) return;
  const limite = limitePro();
  box.innerHTML = [
    row('R du jour', `${nf(limite.dayR)} / ${nf(limite.dayLimit)} R`, limite.dayR <= limite.dayLimit ? 'bad' : ''),
    row('R de la semaine', `${nf(limite.weekR)} / ${nf(limite.weekLimit)} R`, limite.weekR <= limite.weekLimit ? 'bad' : ''),
    row('État', limite.veto || 'sous les limites', limite.veto ? 'bad' : 'ok'),
  ].join('');
}

/** Historique des confirmés : résumé en haut, une ligne par signal. */
function renderConfirmed() {
  const resume = el('confirmed-stats');
  const liste = el('confirmed-list');
  if (!resume || !liste) return;
  const stats = confirmedStats(state.journal);
  resume.innerHTML = [
    row('Confirmés', `${stats.count}`),
    row('Résolus', `${stats.resolved}`),
    row('Gains / pertes', `${stats.wins} / ${stats.losses}${stats.expired ? ` · ${stats.expired} expiré(s)` : ''}`),
    row('Total en R', stats.resolved ? `${nf(stats.totalR)} R` : '—'),
    row('Espérance par trade', stats.expectancyR === null ? '—' : `${nf(stats.expectancyR)} R`),
  ].join('');

  const lignes = confirmedHistory(state.journal);
  if (!lignes.length) {
    liste.innerHTML = `<p class="muted empty">Aucun signal confirmé pour l'instant. Un signal Trend Pullback à ${CONFIRMED_MIN_SCORE}/100 ou plus, sans veto, apparaît ici dès sa validation.</p>`;
    return;
  }
  liste.innerHTML = lignes.map((e) => {
    const ton = e.direction === 'BUY' ? 'buy' : 'sell';
    const resultat = e.r === undefined || e.r === null ? '' : e.r > 0 ? 'ok' : e.r < 0 ? 'bad' : '';
    return `
    <div class="confirmed-row ${ton}">
      <div class="card-head">
        <strong>${e.direction}</strong>
        <span class="muted tiny">${stamp(e.at)}</span>
        <span class="badge">${nf(e.score, 0)}/100</span>
      </div>
      ${row('Entrée', nf(e.entry))}
      ${row('SL', nf(e.stop))}
      ${row('TP1', nf(e.tp1))}
      ${row('TP2', nf(e.tp2))}
      ${row('Résultat', e.resultLabel, resultat)}
      ${nonTradableLabel(e) ? `<p class="tiny bad">${nonTradableLabel(e)}</p>` : ''}
      ${e.source === 'push' ? '<p class="muted tiny">reçu par push</p>' : ''}
    </div>`;
  }).join('');
}

/** Stats Pro : espérance, profit factor, drawdown, série, par session. */
function renderProStats() {
  const box = el('pro-stats');
  if (!box) return;
  const s = confirmedStats(state.journal);
  const session = (titre, b) => `
    <h4>${titre}</h4>
    ${row('Signaux', `${b.count}`)}
    ${row('Résolus', `${b.resolved}`)}
    ${row('Total en R', b.resolved ? `${nf(b.totalR)} R` : '—')}
    ${row('Espérance', b.expectancyR === null ? '—' : `${nf(b.expectancyR)} R`)}`;
  box.innerHTML = [
    row('Espérance R par trade', s.expectancyR === null ? '—' : `${nf(s.expectancyR)} R`, s.expectancyR > 0 ? 'ok' : s.expectancyR < 0 ? 'bad' : ''),
    row('Profit factor', s.profitFactor === null ? '—' : nf(s.profitFactor), s.profitFactor > 1 ? 'ok' : ''),
    row('Drawdown max', `${nf(s.maxDrawdownR)} R`),
    row('Pire série de pertes', `${s.worstLossStreak}`),
    session('LONDRES', s.sessions.londres),
    session('NEW YORK', s.sessions.newyork),
    s.enough ? '' : `<p class="warn-line">Moins de ${CONFIRMED_SAMPLE} trades résolus (${s.resolved}) : ces chiffres restent indicatifs.</p>`,
  ].join('');
}

/** Export du seul historique confirmé. */
function exportConfirmedCsv() {
  const lignes = confirmedHistory(state.journal);
  if (!lignes.length) {
    toast('Aucun confirmé à exporter.', 'warn');
    return;
  }
  const csv = confirmedCsv(state.journal);
  download(stampName('confirmes-csv'), 'text/csv;charset=utf-8', `\ufeff${csv}`, lignes.length);
}

/**
 * Signaux reçus par push pendant que l'app était fermée : le service worker les
 * dépose dans un cache, l'app les reprend ici à la réouverture.
 */
async function consumePushedSignals() {
  if (typeof caches === 'undefined') return;
  try {
    const cache = await caches.open(PUSH_STASH);
    const cles = await cache.keys();
    if (!cles.length) return;
    let ajoutes = 0;
    for (const requete of cles) {
      const reponse = await cache.match(requete);
      const charge = reponse ? await reponse.json().catch(() => null) : null;
      await cache.delete(requete);
      const entree = fromPushSignal(charge && charge.signal, now());
      if (!entree) continue;
      const limite = limitePro();
      const marque = markNonTradable(entree, limite);
      if (state.journal.some((e) => e && (e.id === marque.id || confirmedKey(e) === confirmedKey(marque)))) continue;
      state.journal.push(marque);
      ajoutes += 1;
      if (marque.nonTradable) log(`Push importé non tradable : ${marque.nonTradableLabel}.`);
    }
    if (ajoutes) {
      persist(STORAGE.journal, state.journal);
      toast(`${ajoutes} signal(s) push ajouté(s) à l'historique.`, 'ok');
      render();
    }
  } catch (error) {
    log(`Push en attente illisible : ${error.message}`);
  }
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
  updateEmaAvalement(nowSeconds);
  updateGoldSniper(nowSeconds);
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
    const dirRange = null;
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
        ${prCard()}`;
      return;
    }

  const trailingLevel = s.levels
    ? trailingStop(s.mode === 'M5' ? state.m5 : state.m15, {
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
      ${prCard()}`;
    return;
  }
  const analyse = state.analysis[state.mode] || state.analysis.M5;
  const analyseLabel = (analyse && analyse.mode && analyse.mode.entryLabel) || 'M5';
  const showDir = Boolean(analyse && analyse.direction !== 'NEUTRE' && analyse.state !== 'ATTENDRE');
  const potential = Boolean(analyse && analyse.state === 'POTENTIEL');
  const potentialLabel =
    analyse && analyse.potentialTier === 'risky'
      ? 'Potentiel · entrée possible mais risquée'
      : 'Potentiel · ne pas entrer';
  /* Un seul moteur : la note et les niveaux viennent du M5, quelle que soit la
     lecture affichee. On le dit plutot que de laisser croire a deux notes. */
  const lectureM15 = Boolean(analyse && analyse.mode && analyse.mode.entryLabel !== 'M5');
  const noteOrigine = lectureM15 ? ' · note moteur M5' : '';
  const dirLine = showDir
    ? `<div class="direction ${analyse.direction === 'BUY' ? 'buy' : 'sell'}" style="margin:10px 0 0">
         <strong>${analyse.direction}${potential ? ' potentiel' : ''}</strong>
         <span>${potential ? potentialLabel : 'Conditions réunies · non validé'} · score ${scoreLabel(analyse.score)}/100${noteOrigine}</span>
       </div>`
    : '';
  box.innerHTML = `
    <article class="card">
      <div class="card-head">
        <h3>AUCUN SIGNAL ${analyseLabel}</h3>
        <span class="badge warn">${refusalLabel(decision.code, state.mode)}</span>
      </div>
      <ul class="reasons">${tagReasons(decision.reasons, state.mode).map((r) => `<li>${r}</li>`).join('')}</ul>
      ${dirLine}
    </article>`;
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
  const tp = state.tp;
  if (!tp || !tp.direction || !tp.plan) return null;
  return {
    direction: tp.direction,
    levels: {
      entry: tp.plan.entry,
      entryLow: tp.plan.entry,
      entryHigh: tp.plan.entry,
      stopLoss: tp.plan.stopLoss,
      tp1: tp.plan.tp1,
      tp2: tp.plan.tp2,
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
  const signal = overlaySignal();
  if (!signal?.levels) return;
  const levels = signal.levels;
  drawBosZones(ctx, { levels, direction: signal.direction, width, y });
  const lines = [
    { price: levels.stopLoss, color: OVERLAY_COLORS.stop, label: 'SL' },
    { price: levels.entry ?? (levels.entryLow + levels.entryHigh) / 2, color: OVERLAY_COLORS.entry, label: 'ENTRÉE', dash: [3, 3] },
    { price: levels.tp1, color: OVERLAY_COLORS.target, label: 'TP1' },
    { price: levels.tp2, color: OVERLAY_COLORS.target, label: 'TP2' },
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
        limit: mode === 'M5' ? 200 : 300,
        horizon: mode === 'M5' ? 12 : 8,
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
    const jour = nyDayKey(now());
    const entrees = trendEntriesToday(jour);
    const losses = entrees.filter((e) => Number(e.r) <= -1).length;
    const max = state.settings.dailyMaxLosses ?? 2;
    const open = entrees.filter((e) => e.r === undefined).length;
    const wins = entrees.filter((e) => Number(e.r) >= 1).length;
  box.innerHTML = [
    row('Source', 'moteur TREND_PULLBACK uniquement', ''),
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

/**
 * Stats d'un moteur à partir de ses seules lignes de journal, résolues en R.
 *
 * Trend Pullback passe par `summarizeTracking` (suivi M5), mais EMA Avalement et
 * Gold Sniper écrivent `r` directement dans le journal : lire `tracking` pour eux
 * affichait toujours 0/50.
 */
function journalGroupStats(entries) {
  const resolues = (entries || []).filter((e) => e && e.r !== null && e.r !== undefined && Number.isFinite(Number(e.r)));
  const total = resolues.reduce((somme, e) => somme + Number(e.r), 0);
  return {
    resolved: resolues.length,
    wins: resolues.filter((e) => Number(e.r) > 0).length,
    losses: resolues.filter((e) => Number(e.r) < 0).length,
    totalManaged: Math.round(total * 100) / 100,
    expectancyManaged: resolues.length ? Math.round((total / resolues.length) * 100) / 100 : 0,
  };
}

function statsRows(stats) {
  const warn =
    stats.resolved < 50
      ? '<p class="muted small">Moins de 50 trades résolus : aucun verdict possible, les chiffres restent instables.</p>'
      : '';
  return [
    row('Trades résolus', `${stats.resolved}`),
    row('Gains / pertes', `${stats.wins} / ${stats.losses}`),
    row('Total en R', `${nf(stats.totalManaged, 2)} R`, stats.totalManaged > 0 ? 'ok' : 'bad'),
    row('Espérance par trade', `${nf(stats.expectancyManaged, 2)} R`),
    warn,
  ].join('');
}

function renderJournalStats() {
  const box = el('journal-stats');
  if (!box) return;
  /* Le risque journalisé est en dollars réels : le pourcentage doit l'être aussi. */
  const capitalReal = state.settings.accountType === 'cent' ? state.settings.capital / 100 : state.settings.capital;
  const { all, alertable } = summarizeTracking(state.tracking, { capital: capitalReal });
  /* Chaque moteur se lit seul : le Trend Pullback et l'historique ne se melangent pas. */
  const groups = new Map();
  for (const entry of state.journal) {
    const key = entry.engine === 'TREND_PULLBACK' ? 'TREND PULLBACK'
        : entry.engine === 'EMA_AVALEMENT' ? 'EMA AVALEMENT'
        : entry.engine === GSB_ENGINE ? 'GOLD SNIPER BREAKOUT' : 'ENTRÉES HISTORIQUES';
    if (!groups.has(key)) groups.set(key, new Set());
    groups.get(key).add(entry.id);
  }
  const perStrategy = [...groups.entries()]
    .map(([key, ids]) => {
      const lignes = state.journal.filter((e) => e && ids.has(e.id));
      const moteur = lignes.find((e) => e.engine === 'EMA_AVALEMENT' || e.engine === GSB_ENGINE);
      /* Ces deux modules résolvent leur R dans le journal : leurs stats se lisent
         sur leurs lignes, pas sur le suivi M5. Le Trend Pullback garde son suivi,
         inchangé. */
      const group = moteur
        ? journalGroupStats(lignes.filter((e) => e.engine === moteur.engine))
        : summarizeTracking(state.tracking.filter((t) => ids.has(t.id)), { capital: capitalReal }).all;
      return `<h4>${key}</h4>${statsRows(group)}`;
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
    row('Profil de risque', `${capitalLabel()} · ${nf(state.settings.risk, 1)} %`),
    row('Version', VERSION),
  ].join('');
  el('logs').innerHTML = state.logs.length
    ? state.logs.map((line) => `<div>${line}</div>`).join('')
    : '<div>aucun événement</div>';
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
          startedAt: Math.floor(new Date(run.run_started_at || run.created_at).getTime() / 1000),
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
  if (!state.robot || state.robot.status !== 'completed') return;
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

/**
 * Etat du robot en trois cas lisibles : run en cours, dernier run recent, silence.
 * `at` est la date `updated_at` de GitHub : elle ne bouge pas pendant un job long,
 * d'ou le test du statut avant celui de l'age.
 */
function robotStatus(robot, nowSec) {
  if (!robot) return { text: 'aucun passage enregistré', tone: 'bad' };
  const heure = (epochSeconds) =>
    new Date(epochSeconds * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (robot.status === 'queued') {
    return { text: `en attente de démarrage depuis ${heure(robot.startedAt || robot.at)}`, tone: 'warn' };
  }
  if (robot.status && robot.status !== 'completed') {
    return { text: `en surveillance depuis ${heure(robot.startedAt || robot.at)}`, tone: 'ok' };
  }
  const age = Math.max(0, nowSec - robot.at);
  const mode = robot.event === 'schedule' ? 'automatique' : 'manuel';
  if (age <= 7200) {
    const quand = age < 3600 ? `il y a ${Math.round(age / 60)} min` : `il y a ${Math.round(age / 3600)} h`;
    const bon = robot.conclusion === 'success';
    return { text: `${bon ? 'ok' : robot.conclusion} · terminé ${quand} · ${mode}`, tone: bon ? 'ok' : 'bad' };
  }
  return { text: `Aucun run depuis ${Math.round(age / 3600)} h`, tone: 'warn' };
}

function robotLine() {
  if (state.robotError && !state.robot) return row('Robot', `état illisible (${state.robotError})`, 'warn');
  const etat = robotStatus(state.robot, now());
  return row('Robot', etat.text, etat.tone);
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
    renderLimitesReglages();
    renderPushState();
    renderStorageState();
    renderDaily();
    refreshRobotState();
  }
  renderDecision();
  lotPanel();
  renderTrendPullback();
  renderEmaAvalement();
  renderGoldSniper();
  if (state.tab === 'graphique') renderChart();
  if (state.tab === 'journal') {
    renderConfirmed();
    renderProStats();
    renderStats();
    renderJournalStats();
    renderCounters();
    renderJournal();
  }
  if (state.tab === 'reglages') renderDiagno();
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
    const button = event.target.closest && event.target.closest('#pr-notif-on, #pr-notif-test');
    if (!button) return;
    if (button.id === 'pr-notif-on') enableNotifications();
    else testPrNotification();
  });
  document.addEventListener('click', (event) => {
    const bouton = event.target.closest && event.target.closest('[data-gsb-copy]');
    if (!bouton) return;
    const texte = state.gsb ? gsbTicket(state.gsb) : null;
    if (!texte) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(texte)
        .then(() => toast('Ticket Gold Sniper copié.', 'ok'))
        .catch(() => toast('Copie refusée par le navigateur.', 'warn'));
    } else {
      toast('Copie indisponible sur ce navigateur.', 'warn');
    }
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

  /* Calculateur de lot et checklist : tout se règle dans la carte signal. */
  const carteSignal = el('tp-card');
  if (carteSignal) {
    carteSignal.addEventListener('change', (event) => {
      const risque = event.target.closest('#risk-pro');
      if (risque) {
        const valeur = Number(String(risque.value || '').trim().replace(',', '.'));
        if (!Number.isFinite(valeur) || valeur <= 0 || valeur > 100) {
          toast('Risque : valeur ignorée (0 à 100 %).', 'warn');
          risque.value = nf(state.settings.riskPro ?? 2, 1);
          return;
        }
        state.settings.riskPro = valeur;
        persist(STORAGE.settings, state.settings);
        renderTrendPullback();
        return;
      }
      const coche = event.target.closest('input[data-check]');
      if (!coche) return;
      const cle = confirmedKey(state.tp || {});
      if (!cle) return;
      const courant = { ...(state.checks[cle] || {}), [coche.dataset.check]: coche.checked };
      state.checks[cle] = courant;
      /* Une checklist par signal : on ne garde que les 40 dernières. */
      const cles = Object.keys(state.checks);
      for (const vieille of cles.slice(0, Math.max(0, cles.length - 40))) delete state.checks[vieille];
      persist(STORAGE.checks, state.checks);
      renderTrendPullback();
    });
  }

  el('daily-stop').addEventListener('change', (event) => {
    state.settings.dailyStop = event.target.checked;
    persist(STORAGE.settings, state.settings);
    renderDaily();
  });

  el('alert-follow').addEventListener('change', (event) => {
    state.settings.alertFollowUp = event.target.checked;
    persist(STORAGE.settings, state.settings);
  });

  bindNumberField('limit-day', {
    label: 'Limite jour',
    min: -50,
    max: -0.5,
    current: () => state.settings.limitDayR ?? PRO_LIMITS.day,
    apply: (value) => {
      state.settings.limitDayR = value;
      persist(STORAGE.settings, state.settings);
      render();
    },
  });

  bindNumberField('limit-week', {
    label: 'Limite semaine',
    min: -50,
    max: -0.5,
    current: () => state.settings.limitWeekR ?? PRO_LIMITS.week,
    apply: (value) => {
      state.settings.limitWeekR = value;
      persist(STORAGE.settings, state.settings);
      render();
    },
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
  if (el('confirmed-csv')) el('confirmed-csv').addEventListener('click', exportConfirmedCsv);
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
  el('alert-voice').checked = state.settings.voice;
  el('wake-lock').checked = Boolean(state.settings.wakeLock);
  el('daily-stop').checked = state.settings.dailyStop !== false;
  el('alert-follow').checked = state.settings.alertFollowUp !== false;
  el('max-open').value = state.settings.maxOpenTrades ?? 1;
  if (el('limit-day')) el('limit-day').value = String(state.settings.limitDayR ?? PRO_LIMITS.day);
  if (el('limit-week')) el('limit-week').value = String(state.settings.limitWeekR ?? PRO_LIMITS.week);
  el('slippage').value = state.settings.slippageUsd ?? 0.2;
  el('voice').classList.toggle('on', state.settings.voice);
  el('version').textContent = `GoldSniperPro ${VERSION} — moteur identique à l'APK (mêmes seuils, mêmes refus).`;
  wire();
  render();
  consumePushedSignals();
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
