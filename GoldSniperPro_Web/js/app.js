import { DerivClient, GOLD_SYMBOL } from './deriv.js';
import {
  DEFAULT_SETTINGS,
  REFUSAL_LABELS,
  ema,
  evaluate,
  fmt,
  planPosition,
} from './engine.js';

const STORAGE = {
  settings: 'gsp.settings.v1',
  signals: 'gsp.signals.v1',
  journal: 'gsp.journal.v1',
};

const state = {
  status: 'IDLE',
  statusDetail: '',
  symbol: null,
  quote: null,
  m5: [],
  m15: [],
  outcome: null,
  lastEvaluatedCandle: null,
  signals: [],
  journal: [],
  settings: { capital: 50, riskPercent: 0.5, notifications: false },
  error: '',
  tab: 'dashboard',
};

const el = (id) => document.getElementById(id);
const now = () => Math.floor(Date.now() / 1000);

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE.settings) || 'null');
    if (s) state.settings = { ...state.settings, ...s };
    state.signals = JSON.parse(localStorage.getItem(STORAGE.signals) || '[]');
    state.journal = JSON.parse(localStorage.getItem(STORAGE.journal) || '[]');
  } catch {
    /* stockage indisponible : on repart des valeurs par défaut */
  }
}

function persist(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* quota ou mode privé : l'app continue sans persistance */
  }
}

/* ------------------------------------------------------------------ notifications */

async function notify(title, body, tag) {
  if (!state.settings.notifications) return;
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration?.showNotification) {
      await registration.showNotification(title, {
        body,
        tag,
        icon: 'icons/icon-192.png',
        badge: 'icons/icon-192.png',
        vibrate: [120, 60, 120],
      });
      return;
    }
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body, icon: 'icons/icon-192.png' });
    }
  } catch {
    /* notification refusée : l'affichage dans l'app suffit */
  }
}

async function requestNotifications() {
  if (!('Notification' in window)) {
    state.error = "Ce navigateur n'expose pas les notifications.";
    render();
    return;
  }
  const permission = await Notification.requestPermission();
  state.settings.notifications = permission === 'granted';
  persist(STORAGE.settings, state.settings);
  if (!state.settings.notifications) {
    state.error = 'Notifications refusées. Sur iPhone : Réglages > Safari > Notifications.';
  } else {
    state.error = '';
    await notify('GoldSniperPro', 'Notifications activées. Un signal déclenchera une alerte.', 'test');
  }
  render();
}

/* ------------------------------------------------------------------------- journal */

function logJournal(entry) {
  state.journal.unshift(entry);
  state.journal = state.journal.slice(0, 200);
  persist(STORAGE.journal, state.journal);
}

/* ------------------------------------------------------------------------- signaux */

function trackSignals(quote) {
  if (!quote) return;
  let changed = false;
  for (const signal of state.signals) {
    if (signal.status !== 'OPEN') continue;
    const hitStop = signal.direction === 'BUY' ? quote.price <= signal.levels.stopLoss : quote.price >= signal.levels.stopLoss;
    const hitTp1 = signal.direction === 'BUY' ? quote.price >= signal.levels.tp1 : quote.price <= signal.levels.tp1;
    if (hitStop) {
      signal.status = 'STOP';
      signal.closedAt = now();
      changed = true;
      logJournal({ at: now(), type: 'SORTIE', text: `Stop touché sur ${signal.direction} @ ${fmt(quote.price)}.` });
      notify('GoldSniperPro — stop', `Le ${signal.direction} a touché son stop à ${fmt(quote.price)} USD.`, `stop-${signal.id}`);
    } else if (hitTp1) {
      signal.status = 'TP1';
      signal.closedAt = now();
      changed = true;
      logJournal({ at: now(), type: 'SORTIE', text: `TP1 atteint sur ${signal.direction} @ ${fmt(quote.price)}.` });
      notify('GoldSniperPro — TP1', `Le ${signal.direction} a atteint TP1 à ${fmt(quote.price)} USD.`, `tp1-${signal.id}`);
    }
  }
  if (changed) persist(STORAGE.signals, state.signals);
}

function recordSignal(signal) {
  const id = `${signal.triggerCandleEpochSeconds}-${signal.direction}`;
  if (state.signals.some((s) => s.id === id)) return;
  const entry = { ...signal, id, status: 'OPEN' };
  state.signals.unshift(entry);
  state.signals = state.signals.slice(0, 50);
  persist(STORAGE.signals, state.signals);
  logJournal({ at: signal.createdAtEpochSeconds, type: 'SIGNAL', text: `${signal.direction} @ ${fmt(signal.levels.entry)} — score ${signal.score.total}/100.` });
  notify(
    `GoldSniperPro — ${signal.direction} XAUUSD`,
    `Entrée ${fmt(signal.levels.entry)} · SL ${fmt(signal.levels.stopLoss)} · TP1 ${fmt(signal.levels.tp1)} · score ${signal.score.total}/100`,
    `signal-${id}`,
  );
}

/* ---------------------------------------------------------------------- évaluation */

let lastRun = 0;
function runEngine(force = false) {
  if (!state.m5.length || !state.m15.length) return;
  const ts = now();
  if (!force && ts - lastRun < 2) return;
  lastRun = ts;
  const outcome = evaluate({
    symbol: state.symbol?.symbol || GOLD_SYMBOL,
    m5: state.m5,
    m15: state.m15,
    quote: state.quote,
    now: ts,
    settings: DEFAULT_SETTINGS,
  });
  state.outcome = outcome;
  if (outcome.type === 'signal') recordSignal(outcome.signal);
  render();
}

/* ------------------------------------------------------------------------- graphique */

function drawChart() {
  const canvas = el('chart');
  if (!canvas || !state.m5.length) return;
  const candles = state.m5.slice(-60);
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth || 320;
  const height = 150;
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
  const top = 8;
  const bottom = height - 8;
  const y = (value) => bottom - ((value - min) / span) * (bottom - top);
  const slot = width / candles.length;
  const bodyWidth = Math.max(1.5, slot * 0.6);

  ctx.strokeStyle = 'rgba(29, 58, 95, 0.7)';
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
    ctx.strokeStyle = up ? '#16a06a' : '#d24545';
    ctx.fillStyle = up ? '#16a06a' : '#d24545';
    ctx.beginPath();
    ctx.moveTo(x, y(c.high));
    ctx.lineTo(x, y(c.low));
    ctx.stroke();
    const bodyTop = y(Math.max(c.open, c.close));
    const bodyHeight = Math.max(1, Math.abs(y(c.open) - y(c.close)));
    ctx.fillRect(x - bodyWidth / 2, bodyTop, bodyWidth, bodyHeight);
  });

  const closes = state.m5.map((c) => c.close);
  const fast = ema(closes, 9).slice(-60);
  const mid = ema(closes, 21).slice(-60);
  const line = (series, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    let started = false;
    series.forEach((value, i) => {
      if (value === null) return;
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
  line(fast, '#4d9bf0');
  line(mid, '#e0a83c');
}

/* ---------------------------------------------------------------------------- rendu */

const STATUS_LABELS = {
  IDLE: 'HORS LIGNE',
  CONNECTING: 'CONNEXION…',
  CONNECTED: 'CONNECTÉ',
  RECONNECTING: 'RECONNEXION…',
  RETRYING: 'NOUVELLE TENTATIVE…',
  DISCONNECTED: 'DÉCONNECTÉ',
};

function render() {
  const { outcome, quote, symbol } = state;
  const snap = outcome?.snapshot;

  el('statusPill').textContent = STATUS_LABELS[state.status] || state.status;
  el('statusPill').dataset.state = state.status;
  el('symbolLabel').textContent = symbol ? `${symbol.displayName} · ${symbol.symbol}` : 'XAUUSD · frxXAUUSD';
  el('price').textContent = quote ? fmt(quote.price) : '—';
  el('priceSub').textContent = quote
    ? `bid ${fmt(quote.bid)} · ask ${fmt(quote.ask)} · spread ${fmt(quote.spread)}`
    : 'en attente du flux';

  const trendText = snap?.trend?.message || 'Analyse en attente des bougies.';
  el('trendText').textContent = trendText;

  el('metrics').innerHTML = [
    ['ATR M5', snap ? fmt(snap.atr) : '—'],
    ['ADX', snap ? fmt(snap.adx) : '—'],
    ['RSI', snap ? fmt(snap.rsi) : '—'],
    ['MACD', snap ? fmt(snap.macdHist, 3) : '—'],
    ['EMA50 − EMA200', snap ? fmt(snap.emaSlow - snap.emaTrend) : '—'],
    ['Bougies M5', snap ? String(snap.closedM5) : '—'],
  ]
    .map(([label, value]) => `<div class="metric"><span>${label}</span><strong>${value}</strong></div>`)
    .join('');

  const decision = el('decision');
  if (!outcome) {
    decision.className = 'card decision';
    decision.innerHTML = '<p class="muted">Connexion au flux Deriv en cours…</p>';
  } else if (outcome.type === 'signal') {
    const s = outcome.signal;
    const plan = planPosition(state.settings.capital, state.settings.riskPercent, Math.abs(s.levels.entry - s.levels.stopLoss));
    decision.className = `card decision ${s.direction === 'BUY' ? 'buy' : 'sell'}`;
    decision.innerHTML = `
      <div class="decision-head">
        <span class="badge ${s.direction === 'BUY' ? 'buy' : 'sell'}">${s.direction}</span>
        <span class="score">Score ${s.score.total}/100</span>
      </div>
      <div class="levels">
        <div><span>Entrée</span><strong>${fmt(s.levels.entry)}</strong></div>
        <div><span>Stop</span><strong>${fmt(s.levels.stopLoss)}</strong></div>
        <div><span>TP1</span><strong>${fmt(s.levels.tp1)}</strong></div>
        <div><span>TP2</span><strong>${fmt(s.levels.tp2)}</strong></div>
        <div><span>TP3</span><strong>${fmt(s.levels.tp3)}</strong></div>
      </div>
      <p class="plan">${plan.message}</p>
      <ul class="reasons">${s.reasons.map((r) => `<li>${r}</li>`).join('')}</ul>
    `;
  } else {
    decision.className = 'card decision';
    decision.innerHTML = `
      <div class="decision-head">
        <span class="badge neutral">AUCUN SIGNAL</span>
        <span class="score">${REFUSAL_LABELS[outcome.code] || outcome.code}</span>
      </div>
      <ul class="reasons">${outcome.reasons.map((r) => `<li>${r}</li>`).join('')}</ul>
    `;
  }

  el('signals').innerHTML = state.signals.length
    ? state.signals
        .map(
          (s) => `
        <article class="row ${s.direction === 'BUY' ? 'buy' : 'sell'}">
          <header>
            <span class="badge ${s.direction === 'BUY' ? 'buy' : 'sell'}">${s.direction}</span>
            <time>${new Date(s.createdAtEpochSeconds * 1000).toLocaleString('fr-FR')}</time>
            <span class="status ${s.status.toLowerCase()}">${s.status}</span>
          </header>
          <p>Entrée ${fmt(s.levels.entry)} · SL ${fmt(s.levels.stopLoss)} · TP1 ${fmt(s.levels.tp1)} · score ${s.score.total}</p>
        </article>`,
        )
        .join('')
    : '<p class="muted">Aucun signal enregistré pour le moment.</p>';

  el('journal').innerHTML = state.journal.length
    ? state.journal
        .map(
          (j) => `<li><time>${new Date(j.at * 1000).toLocaleTimeString('fr-FR')}</time>
            <span class="tag">${j.type}</span> ${j.text}</li>`,
        )
        .join('')
    : '<li class="muted">Journal vide.</li>';

  el('capital').value = state.settings.capital;
  el('risk').value = state.settings.riskPercent;
  el('notifState').textContent = state.settings.notifications ? 'Activées' : 'Désactivées';
  el('notifState').className = state.settings.notifications ? 'ok' : 'off';
  el('error').textContent = state.error;
  el('error').hidden = !state.error;

  drawChart();

  for (const section of document.querySelectorAll('[data-tab]')) {
    section.hidden = section.dataset.tab !== state.tab;
  }
  for (const button of document.querySelectorAll('nav button')) {
    button.classList.toggle('active', button.dataset.target === state.tab);
  }
}

/* --------------------------------------------------------------------------- démarrage */

function boot() {
  load();
  const client = new DerivClient({
    onStatus: (status, detail) => {
      state.status = status;
      state.statusDetail = detail;
      render();
    },
    onSymbol: (symbol) => {
      state.symbol = symbol;
      render();
    },
    onCandles: (tag, candles) => {
      if (tag === 'M15') state.m15 = candles;
      else state.m5 = candles;
      runEngine(true);
    },
    onQuote: (quote) => {
      state.quote = quote;
      trackSignals(quote);
      runEngine();
    },
    onError: (message) => {
      state.error = message;
      render();
    },
  });

  for (const button of document.querySelectorAll('nav button')) {
    button.addEventListener('click', () => {
      state.tab = button.dataset.target;
      render();
    });
  }

  el('capital').addEventListener('change', (event) => {
    state.settings.capital = Number(event.target.value) || 0;
    persist(STORAGE.settings, state.settings);
    render();
  });
  el('risk').addEventListener('change', (event) => {
    state.settings.riskPercent = Number(event.target.value) || 0;
    persist(STORAGE.settings, state.settings);
    render();
  });
  el('enableNotifs').addEventListener('click', requestNotifications);
  el('testNotif').addEventListener('click', () =>
    notify('GoldSniperPro', 'Notification de test : le canal fonctionne.', 'test'),
  );
  el('clearSignals').addEventListener('click', () => {
    state.signals = [];
    persist(STORAGE.signals, state.signals);
    render();
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  client.start();
  setInterval(() => runEngine(true), 15000);
  render();
}

document.addEventListener('DOMContentLoaded', boot);
