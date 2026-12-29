/**
 * Moteur unique : TREND PULLBACK.
 *
 * H4 filtre de fond (EMA200) → H1 biais (structure + EMA50) → M15 zone de
 * pullback → M5 rejet à la clôture. Un seul signal à la fois, score 0-100
 * détaillé en quatre blocs, vetos absolus prioritaires sur le score.
 *
 * Module pur : aucun DOM, aucun stockage, aucune écriture de journal.
 */

export const TP_DEFAULTS = {
  tfM5: 300,
  emaH4: 200,
  emaH1: 50,
  fractal: 2,
  zoneWidth: 1.5,
  midFraction: 0.35,
  rejectWick: 0.5,
  stopBuffer: 0.3,
  expiryCandles: 6,
  tp2R: 2,
  minScore: 60,
  signalScore: 75,
  strongScore: 85,
  maxSignalsPerDay: 2,
  spreadMax: 0.8,
  atrMin: 0.6,
  newsWindowMin: 10,
  lotDefaut: 0.01,
  riskWarnPct: 3,
  emaFlatPct: 0.0004,
};

export const TP_STATES = {
  RANGE: 'RANGE - AUCUN SIGNAL',
  ATTENTE: 'EN ATTENTE DE CLÔTURE',
  ZONE: 'ZONE ATTEINTE - ATTENTE DU REJET M5',
  EN_ATTENTE_SCORE: 'EN ATTENTE - SCORE 60-74',
  BLOC_INSUFFISANT: 'EN ATTENTE - BLOC INSUFFISANT',
  ALIGNEMENT_H1: 'EN ATTENTE - ALIGNEMENT H1',
  SIGNAL: 'SIGNAL',
  SIGNAL_FORT: 'SIGNAL FORT',
};

export const TP_VETO = {
  MILIEU: 'MILIEU DE RANGE',
  CLOTURE: 'CLÔTURE M5 NON FAITE',
  SPREAD: 'SPREAD AU-DESSUS DU SEUIL',
  NEWS: 'NEWS NFP/CPI/FOMC',
  SESSION: 'HORS SESSION LONDRES/NEW YORK',
  ATR: 'ATR TROP BAS - RANGE SERRÉ',
  RENTABLE: 'PAS RENTABLE - TP1 < 1R',
  QUOTA: '2 SIGNAUX DÉJÀ VALIDÉS AUJOURD’HUI',
  PERTE: 'PERTE JOURNALIÈRE ATTEINTE',
};

export const TP_LABEL = 'CONDITIONS RÉUNIES · NON VALIDÉ';

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
const fr = (v, digits = 2) => (Number.isFinite(Number(v)) ? Number(v).toFixed(digits).replace('.', ',') : '—');
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

const candleEpoch = (c) => num(c.epochSeconds ?? c.t);
const candleClose = (c) => num(c.close ?? c.c);
const candleHigh = (c) => num(c.high ?? c.h);
const candleLow = (c) => num(c.low ?? c.l);
const candleOpen = (c) => num(c.open ?? c.o);

/* ------------------------------------------------------------------ sessions */

const MADA_TZ = 'Indian/Antananarivo';
const LONDON_TZ = 'Europe/London';
const NY_TZ = 'America/New_York';
const formatters = new Map();

function clockParts(epochSeconds, timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat('en-GB', {
      timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
    }));
  }
  const parts = formatters.get(timeZone).formatToParts(new Date(epochSeconds * 1000));
  const read = (type) => parts.find((part) => part.type === type)?.value;
  return { weekday: read('weekday'), hour: Number(read('hour')) % 24, minute: Number(read('minute')) };
}

const minutesOf = (parts) => parts.hour * 60 + parts.minute;

/** Décalage du fuseau à cet instant, en minutes (heure d'été comprise). */
function offsetMinutes(epochSeconds, timeZone) {
  const date = new Date(epochSeconds * 1000);
  let diff = minutesOf(clockParts(epochSeconds, timeZone)) - (date.getUTCHours() * 60 + date.getUTCMinutes());
  if (diff > 720) diff -= 1440;
  if (diff <= -720) diff += 1440;
  return diff;
}

const hhmm = (minutes) => {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** Minimums par bloc, en plus du total de 75 : un bloc faible suffit à refuser. */
export const TP_MINIMUMS = { 'Biais H1': 20, 'Zone M15': 15, 'Rejet M5': 15, Contexte: 12 };

/** Fenêtres de signal : 2 h 30 après l'ouverture de Londres, 3 h après New York. */
const LONDON_WINDOW = { start: 8 * 60, end: 8 * 60 + 150 };
const NY_WINDOW = { start: 9 * 60 + 30, end: 9 * 60 + 30 + 180 };

/** Session en heure locale de chaque place, affichée en heure de Madagascar. */
export function sessionInfo(epochSeconds) {
  const paris = { london: clockParts(epochSeconds, LONDON_TZ), ny: clockParts(epochSeconds, NY_TZ) };
  const madaOffset = offsetMinutes(epochSeconds, MADA_TZ);
  const londonOffset = offsetMinutes(epochSeconds, LONDON_TZ);
  const nyOffset = offsetMinutes(epochSeconds, NY_TZ);
  const weekdayOk = paris.london.weekday !== 'Sat' && paris.london.weekday !== 'Sun';
  const londonMin = minutesOf(paris.london);
  const nyMin = minutesOf(paris.ny);
  const inLondon = weekdayOk && londonMin >= LONDON_WINDOW.start && londonMin < LONDON_WINDOW.end;
  const inNy = weekdayOk && nyMin >= NY_WINDOW.start && nyMin < NY_WINDOW.end;
  const label = inNy ? 'New York' : inLondon ? 'Londres' : 'Hors session';
  const fenetres = [
    `Londres ${hhmm(LONDON_WINDOW.start + (madaOffset - londonOffset))}–${hhmm(LONDON_WINDOW.end + (madaOffset - londonOffset))} Mada`,
    `New York ${hhmm(NY_WINDOW.start + (madaOffset - nyOffset))}–${hhmm(NY_WINDOW.end + (madaOffset - nyOffset))} Mada`,
  ];
  return {
    active: inLondon || inNy, label, inLondon, inNy,
    text: fenetres.join(' · '),
    madaClock: hhmm(minutesOf(clockParts(epochSeconds, MADA_TZ))),
  };
}

/* ---------------------------------------------------------------- techniques */

function emaSeries(candles, period) {
  const values = candles.map(candleClose);
  const out = new Array(values.length).fill(null);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

const lastValue = (list) => {
  for (let i = list.length - 1; i >= 0; i--) if (list[i] !== null) return { value: list[i], index: i };
  return null;
};

function trueRange(candles) {
  return candles.map((c, i) => {
    const h = candleHigh(c);
    const l = candleLow(c);
    if (i === 0) return h - l;
    const prevClose = candleClose(candles[i - 1]);
    return Math.max(h - l, Math.abs(h - prevClose), Math.abs(l - prevClose));
  });
}

export function atrSeries(candles, period = 14) {
  const out = new Array(candles.length).fill(null);
  if (candles.length < period) return out;
  const tr = trueRange(candles);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += tr[i];
  out[period - 1] = sum / period;
  for (let i = period; i < candles.length; i++) out[i] = (out[i - 1] * (period - 1) + tr[i]) / period;
  return out;
}

export function atrLast(candles, period = 14) {
  const series = atrSeries(candles, period);
  const last = lastValue(series);
  return last ? last.value : null;
}

/** Structure de swings : haussière, baissière ou mixte. */
export function swingStructure(candles, fractal = TP_DEFAULTS.fractal) {
  if (candles.length < 2 * fractal + 3) return 'MIXTE';
  const highs = [];
  const lows = [];
  for (let i = candles.length - 1 - fractal; i >= fractal && (highs.length < 2 || lows.length < 2); i--) {
    const h = candleHigh(candles[i]);
    const l = candleLow(candles[i]);
    let isHigh = true;
    let isLow = true;
    for (let d = 1; d <= fractal; d++) {
      if (candleHigh(candles[i - d]) >= h || candleHigh(candles[i + d]) >= h) isHigh = false;
      if (candleLow(candles[i - d]) <= l || candleLow(candles[i + d]) <= l) isLow = false;
    }
    if (isHigh) highs.push(h);
    if (isLow) lows.push(l);
  }
  if (highs.length < 2 || lows.length < 2) return 'MIXTE';
  if (highs[0] > highs[1] && lows[0] > lows[1]) return 'BUY';
  if (highs[0] < highs[1] && lows[0] < lows[1]) return 'SELL';
  return 'MIXTE';
}

/** Zones fractal M15 : support sous le prix, résistance au-dessus. */
export function zonesFor(m15, price, opt = TP_DEFAULTS) {
  const candles = (m15 || []).filter((c) => candleHigh(c) !== null && candleLow(c) !== null);
  if (candles.length < 2 * opt.fractal + 3) return null;
  let support = null;
  let resistance = null;
  for (let i = candles.length - 1 - opt.fractal; i >= opt.fractal; i--) {
    const h = candleHigh(candles[i]);
    const l = candleLow(candles[i]);
    let isHigh = true;
    let isLow = true;
    for (let d = 1; d <= opt.fractal; d++) {
      if (candleHigh(candles[i - d]) >= h || candleHigh(candles[i + d]) >= h) isHigh = false;
      if (candleLow(candles[i - d]) <= l || candleLow(candles[i + d]) <= l) isLow = false;
    }
    if (resistance === null && isHigh) resistance = h;
    if (support === null && isLow) support = l;
    if (support !== null && resistance !== null) break;
  }
  if (support === null || resistance === null || !(resistance > support)) return null;
  const p = num(price);
  const range = resistance - support;
  const midLo = support + opt.midFraction * range;
  const midHi = resistance - opt.midFraction * range;
  return {
    support,
    resistance,
    range,
    width: opt.zoneWidth,
    midLo,
    midHi,
    milieu: p !== null && p > midLo && p < midHi,
    zoneBuy: [support, support + opt.zoneWidth],
    zoneSell: [resistance - opt.zoneWidth, resistance],
    distanceSupport: p === null ? null : p - support,
    distanceResistance: p === null ? null : resistance - p,
  };
}

/** Rejet : mèche >= seuil dans le sens opposé ou englobement, clôture dans le sens. */
export function rejectionFor(last, prev, direction, wickMin = TP_DEFAULTS.rejectWick) {
  const o = candleOpen(last);
  const h = candleHigh(last);
  const l = candleLow(last);
  const c = candleClose(last);
  const range = h - l;
  if (!(range > 0)) return { ok: false, wick: 0, englobant: false, force: 0, details: [] };
  const lowerWick = (Math.min(o, c) - l) / range;
  const upperWick = (h - Math.max(o, c)) / range;
  const englobant = Boolean(prev)
    && (direction === 'BUY'
      ? candleClose(prev) < candleOpen(prev) && c > o && c >= candleOpen(prev) && o <= candleClose(prev)
      : candleClose(prev) > candleOpen(prev) && c < o && c <= candleOpen(prev) && o >= candleClose(prev));
  const wick = direction === 'BUY' ? lowerWick : upperWick;
  const force = direction === 'BUY' ? (c - l) / range : (h - c) / range;
  /* Clôture du bon côté du corps : la bougie referme dans le sens du biais. */
  const bonSensBuy = c > (h + l) / 2;
  const bonSens = direction === 'BUY' ? bonSensBuy : !bonSensBuy;
  const ok = bonSens && (wick >= wickMin || englobant);
  const details = [
    { label: `Mèche ${direction === 'BUY' ? 'basse' : 'haute'}`, value: `${Math.round(wick * 100)} %` },
    { label: 'Englobement', value: englobant ? 'oui' : 'non' },
    { label: 'Force de clôture', value: `${Math.round(force * 100)} %` },
  ];
  return { ok, wick, englobant, force, details };
}

/** Push de liquidité : mèche sous le support (BUY) ou au-dessus (SELL) puis retour. */
export function sweepFor(m5, zones, direction, opt = TP_DEFAULTS) {
  if (!zones || !m5.length) return false;
  const last = m5[m5.length - 1];
  if (direction === 'BUY') {
    return candleLow(last) < zones.support - 0.05 && candleClose(last) > zones.support;
  }
  return candleHigh(last) > zones.resistance + 0.05 && candleClose(last) < zones.resistance;
}

/* --------------------------------------------------------------------- score */

const scoreState = (score, opt = TP_DEFAULTS) => {
  if (!(score >= opt.minScore)) return 'PAS DE SIGNAL';
  if (score >= opt.strongScore) return 'SIGNAL FORT';
  if (score >= opt.signalScore) return 'SIGNAL';
  return 'EN ATTENTE';
};

export { scoreState };

function blocksFor({ bias, zones, rejection, sweep, contexte }) {
  /* 1. Tendance H1 — 30 points. */
  const biais = [
    { label: 'Filtre H4 (EMA200)', points: bias.h4Points, maxPoints: 8 },
    { label: 'Structure H1', points: bias.structurePoints, maxPoints: 10 },
    { label: 'Distance EMA50 H1', points: bias.distancePoints, maxPoints: 7 },
    { label: 'Pente EMA50', points: bias.slopePoints, maxPoints: 5 },
  ];
  /* 2. Zone + pullback M15 — 25 points. */
  const zone = [
    { label: 'Qualité de la zone', points: zones.qualityPoints, maxPoints: 6 },
    { label: 'Profondeur du pullback', points: zones.depthPoints, maxPoints: 9 },
    { label: 'Balayage de liquidité', points: sweep ? 5 : 0, maxPoints: 5 },
    { label: 'Proximité du bord', points: zones.proximityPoints, maxPoints: 5 },
  ];
  /* 3. Rejet M5 — 25 points. */
  const rejet = [
    { label: 'Taille de la mèche', points: clamp(Math.round(rejection.wick * 12), 0, 12), maxPoints: 12 },
    { label: 'Englobement', points: rejection.englobant ? 8 : 0, maxPoints: 8 },
    { label: 'Force de clôture', points: clamp(Math.round(rejection.force * 5), 0, 5), maxPoints: 5 },
  ];
  /* 4. Contexte — 20 points. */
  const ctx = [
    { label: 'Session Londres/New York', points: contexte.session ? 8 : 0, maxPoints: 8 },
    { label: 'ATR exploitable', points: contexte.atr ? 4 : 0, maxPoints: 4 },
    { label: 'Spread', points: contexte.spread, maxPoints: 4 },
    { label: 'Distance news', points: contexte.news, maxPoints: 4 },
  ];
  const total = (list) => list.reduce((sum, item) => sum + item.points, 0);
  const plafond = Number.isFinite(bias.cap) ? bias.cap : 30;
  const blocks = [
    { key: 'Biais H1', points: Math.min(plafond, total(biais)), maxPoints: 30, details: biais, plafond },
    { key: 'Zone M15', points: total(zone), maxPoints: 25, details: zone },
    { key: 'Rejet M5', points: total(rejet), maxPoints: 25, details: rejet },
    { key: 'Contexte', points: total(ctx), maxPoints: 20, details: ctx },
  ];
  return { blocks, total: blocks.reduce((sum, b) => sum + b.points, 0) };
}

/* ----------------------------------------------------------------------- lot */

/** Risque réel d'un lot saisi, en cent et en pourcentage du capital réel. */
export function lotRisk({ lots = TP_DEFAULTS.lotDefaut, stopUsd, contractSize = null, capital = 200, accountType = 'cent', warnPct = TP_DEFAULTS.riskWarnPct } = {}) {
  const volume = Number(lots);
  const stop = Number(stopUsd);
  const contrat = Number(contractSize) > 0 ? Number(contractSize) : accountType === 'cent' ? 1 : 100;
  const capitalDisplay = Number(capital) || 0;
  const capitalReal = accountType === 'cent' ? capitalDisplay / 100 : capitalDisplay;
  if (!(volume > 0) || !(stop > 0) || !(capitalReal > 0)) {
    return { valid: false, lots: volume || null, riskReal: null, riskPct: null, warn: false, text: 'Lot ou stop invalide.' };
  }
  const riskReal = volume * stop * contrat;
  const riskPct = (riskReal / capitalReal) * 100;
  const enCent = accountType === 'cent';
  const affichage = enCent ? `${fr(riskReal * 100, 0)} cent` : `${fr(riskReal)} $`;
  return {
    valid: true,
    lots: volume,
    contractSize: contrat,
    capitalReal,
    riskReal,
    riskPct,
    warn: riskPct > warnPct,
    text: `lot ${fr(volume)} · risque ${affichage} = ${fr(riskPct, 1)} % du capital réel`,
    warnText: riskPct > warnPct
      ? `RISQUE TROP ÉLEVÉ : lot ${fr(volume)} = ${affichage}, soit ${fr(riskPct, 1)} % du capital (maximum ${warnPct} %).`
      : '',
  };
}

/* ------------------------------------------------------------------- journal */

/** Lecture tolérante : aucune entrée perdue, champs manquants complétés. */
export function normalizeJournal(entries) {
  if (!Array.isArray(entries)) return [];
  return entries.map((entry) => ({
    engine: 'HISTORIQUE',
    ...entry,
    /* Champs ajoutés par la refonte, valeur par défaut si absents. */
    direction: entry && entry.direction ? entry.direction : null,
    score: Number.isFinite(Number(entry && entry.score)) ? Number(entry.score) : null,
    lot: Number.isFinite(Number(entry && entry.lot)) ? Number(entry.lot) : null,
  }));
}

/* --------------------------------------------------------------- mode labo */

export const LABO_MODULES = {
  A: 'Trend Pullback',
  B: 'H4 Breakout',
  C: 'London Sweep',
};

/**
 * Signal labo silencieux, journalisé en R, jamais affiché comme à trader.
 * Retourne null si le module ne voit rien.
 */
export function laboModuleSignal(module, { h4 = [], h1 = [], m15 = [], m5 = [], nowSec } = {}) {
  const at = num(nowSec);
  if (!h4.length || !m5.length) return null;
  const last = m5[m5.length - 1];
  const close = candleClose(last);
  if (close === null) return null;

  if (module === 'B') {
    /* Cassure H4 : clôture au-delà du dernier extrême fractal. */
    const prev = h4[h4.length - 2];
    if (!prev) return null;
    const hi = candleHigh(prev);
    const lo = candleLow(prev);
    if (close > hi) return { module, at, direction: 'BUY', entry: close, stop: lo, reason: 'Cassure H4 haussière' };
    if (close < lo) return { module, at, direction: 'SELL', entry: close, stop: hi, reason: 'Cassure H4 baissière' };
    return null;
  }

  if (module === 'C') {
    /* Balayage London : extrême de la veille balayé puis retour. */
    const session = sessionInfo(at ?? Math.floor(Date.now() / 1000));
    if (!session.inLondon) return null;
    const previousDay = (h4.length >= 2 ? h4.slice(-7, -1) : h1.slice(-24, -1));
    if (!previousDay.length) return null;
    const high = Math.max(...previousDay.map(candleHigh));
    const low = Math.min(...previousDay.map(candleLow));
    if (candleLow(last) < low && close > low) return { module, at, direction: 'BUY', entry: close, stop: low, reason: 'Balayage du plus bas de la veille' };
    if (candleHigh(last) > high && close < high) return { module, at, direction: 'SELL', entry: close, stop: high, reason: 'Balayage du plus haut de la veille' };
    return null;
  }

  if (module === 'A') {
    const result = evaluateTrendPullback({ h4, h1, m15, m5, nowSec: at });
    if (result.direction && result.plan) {
      return {
        module, at, direction: result.direction, entry: result.plan.entry,
        stop: result.plan.stopLoss, reason: `Score ${result.scoreTotal}`,
      };
    }
    return null;
  }

  return null;
}

/** Résultat en R : +1 si TP1 touché avant le SL, -1 si SL d'abord, 0 sinon. */
export function laboResolve(signal, m5 = []) {
  if (!signal) return null;
  const signe = signal.direction === 'BUY' ? 1 : -1;
  const risque = Math.abs(signal.entry - signal.stop);
  if (!(risque > 0)) return { r: 0, issue: 'stop invalide' };
  const tp1 = signal.entry + signe * risque;
  const after = m5.filter((c) => candleEpoch(c) >= (signal.at ?? 0));
  for (const candle of after) {
    const toucheStop = signal.direction === 'BUY' ? candleLow(candle) <= signal.stop : candleHigh(candle) >= signal.stop;
    const toucheTp1 = signal.direction === 'BUY' ? candleHigh(candle) >= tp1 : candleLow(candle) <= tp1;
    if (toucheStop) return { r: -1, issue: 'SL' };
    if (toucheTp1) return { r: 1, issue: 'TP1' };
  }
  return { r: 0, issue: 'en cours' };
}

/** Statistiques en R par module : win rate TP1, expectancy, profit factor, drawdown. */
export function laboStats(entries) {
  const out = {};
  for (const [key, label] of Object.entries(LABO_MODULES)) {
    out[key] = { module: key, label, count: 0, wins: 0, winRate: 0, expectancyR: 0, profitFactor: null, drawdownR: 0 };
  }
  const list = Array.isArray(entries) ? entries.filter((e) => e && out[e.module]) : [];
  for (const key of Object.keys(out)) {
    const rows = list.filter((e) => e.module === key).map((e) => Number(e.r) || 0);
    if (!rows.length) continue;
    const gains = rows.filter((r) => r > 0).reduce((a, b) => a + b, 0);
    const pertes = rows.filter((r) => r < 0).reduce((a, b) => a + b, 0);
    let cumul = 0;
    let pic = 0;
    let drawdown = 0;
    for (const r of rows) {
      cumul += r;
      pic = Math.max(pic, cumul);
      drawdown = Math.max(drawdown, pic - cumul);
    }
    out[key] = {
      module: key,
      label: out[key].label,
      count: rows.length,
      wins: rows.filter((r) => r > 0).length,
      winRate: (rows.filter((r) => r > 0).length / rows.length) * 100,
      expectancyR: cumul / rows.length,
      profitFactor: pertes === 0 ? (gains > 0 ? Infinity : null) : gains / Math.abs(pertes),
      drawdownR: drawdown,
    };
  }
  return out;
}

/* -------------------------------------------------------------- moteur unique */

export function evaluateTrendPullback({
  h4 = [], h1 = [], m15 = [], m5 = [],
  nowSec = Math.floor(Date.now() / 1000),
  price = null, spread = null, settings = {},
  signalsToday = 0, dailyLossReached = false,
  newsKnown = true, newsBlackout = false, newsText = '',
} = {}) {
  const opt = { ...TP_DEFAULTS, ...(settings.tp || {}) };
  const spreadMax = num(settings.spreadMax) ?? opt.spreadMax;

  const closedM5 = m5.filter((c) => candleEpoch(c) + opt.tfM5 <= nowSec);
  const closedH1 = h1.filter((c) => candleEpoch(c) + 3600 <= nowSec);
  const closedH4 = h4.filter((c) => candleEpoch(c) + 14400 <= nowSec);
  const last = closedM5[closedM5.length - 1] || null;
  const prev = closedM5[closedM5.length - 2] || null;
  const atrM5 = atrLast(closedM5, 14);
  const session = sessionInfo(nowSec);
  const p = num(price) ?? (last ? candleClose(last) : null);
  const zones = zonesFor(m15, p, opt);

  const restant = (() => {
    const debut = Math.floor(nowSec / opt.tfM5) * opt.tfM5 + opt.tfM5;
    const secondes = debut - nowSec;
    return { seconds: secondes, label: `${String(Math.floor(secondes / 60)).padStart(2, '0')}:${String(secondes % 60).padStart(2, '0')}` };
  })();

  /* --- biais H4 / H1 : H4 commande la direction, H1 doit confirmer */
  const ema200 = lastValue(emaSeries(closedH4, opt.emaH4));
  const ema50 = lastValue(emaSeries(closedH1, opt.emaH1));
  const structure = swingStructure(closedH1, opt.fractal);
  const closH1 = closedH1.length ? candleClose(closedH1[closedH1.length - 1]) : null;
  let surprise = null;
  if (closH1 === null || !ema50 || !ema200) surprise = 'Données H1/H4 insuffisantes';
  const h4OkBuy = Boolean(ema200 && closH1 !== null && closH1 > ema200.value);
  const h4OkSell = Boolean(ema200 && closH1 !== null && closH1 < ema200.value);
  const h4Side = h4OkBuy ? 'BUY' : h4OkSell ? 'SELL' : null;
  const h1Side = structure === 'BUY' || structure === 'SELL' ? structure : null;
  const emaSide = ema50 && closH1 !== null ? (closH1 > ema50.value ? 'BUY' : 'SELL') : null;
  /* Hiérarchie : H4 autorise une seule direction. H1 la confirme par sa structure
     ET par sa position face à l'EMA50 ; sinon le bloc Biais est plafonné et aucun
     signal n'est produit. Aucun signal ne peut donc partir contre H4. */
  const aligneH1 = h4Side !== null && h1Side === h4Side && emaSide === h4Side;
  const contradictionH1 = h4Side !== null && h1Side !== null && h1Side !== h4Side;
  const structurePartielle = h4Side !== null && h1Side === h4Side;
  const direction = h4Side;
  const capBiais = h4Side === null || aligneH1 ? 30 : 12;

  const atrH1 = atrLast(closedH1, 14);
  const distanceEma = ema50 && closH1 !== null && atrH1 ? Math.abs(closH1 - ema50.value) / atrH1 : 0;
  const points50 = emaSeries(closedH1, opt.emaH1);
  const emaNow = lastValue(points50);
  const emaBefore = emaNow ? points50[Math.max(0, emaNow.index - 5)] : null;
  const pente = emaNow && emaBefore ? (emaNow.value - emaBefore) / emaNow.value : 0;
  const penteOk = h4Side === 'BUY' ? pente > 0 : h4Side === 'SELL' ? pente < 0 : false;
  const h4Texte = h4Side === 'BUY' ? 'au-dessus' : h4Side === 'SELL' ? 'sous' : 'indécis';
  const structureTexte = String(structure || 'indécise').toLowerCase();

  const bias = {
    direction,
    directionAutorisee: h4Side,
    structure,
    ema50: ema50 ? ema50.value : null,
    ema200: ema200 ? ema200.value : null,
    h4Side,
    h1Side,
    aligne: aligneH1,
    coherent: aligneH1,
    contradictoire: contradictionH1,
    cap: capBiais,
    h4Ok: Boolean(h4Side),
    structureClear: structure === 'BUY' || structure === 'SELL',
    h4Points: h4Side ? 8 : 0,
    structurePoints: aligneH1 ? 10 : structurePartielle ? 4 : h4Side === null && h1Side ? 5 : 0,
    distancePoints: aligneH1 ? (distanceEma >= 0.3 ? 7 : distanceEma >= 0.15 ? 4 : 0) : 0,
    slopePoints: aligneH1 && penteOk && Math.abs(pente) > opt.emaFlatPct ? 5 : 0,
    directionLabel: !h4Side ? 'AUCUNE' : aligneH1 ? `${h4Side} ONLY` : `${h4Side} ONLY · SURVEILLANCE`,
    reason: !h4Side
      ? 'EMA200 H4 indisponible ou clôture H1 égale : aucune direction autorisée'
      : aligneH1
        ? `H4 ${h4Texte} EMA200, structure H1 ${h1Side === 'BUY' ? 'haussière' : 'baissière'} et EMA50 alignées`
        : contradictionH1
          ? `H4 ${h4Texte} EMA200 : ${h4Side} only · structure H1 ${h1Side === 'BUY' ? 'haussière' : 'baissière'} contre H4, aucun signal`
          : `H4 ${h4Texte} EMA200 : ${h4Side} only · H1 pas encore aligné (EMA50), bloc plafonné à ${capBiais}/30`,
    text: ema50 && ema200
      ? `H4 ${h4Texte} EMA200 · H1 structure ${structureTexte} · EMA50 ${fr(ema50.value)}`
      : 'Historique insuffisant pour le biais',
  };

  /* --- zone et pullback */
  const zone = {
    qualityPoints: 0,
    depthPoints: 0,
    proximityPoints: 0,
  };
  let pullbackLow = null;
  let pullbackHigh = null;
  const sweep = direction ? sweepFor(closedM5, zones, direction, opt) : false;
  if (zones && direction && last) {
    const largeurAtr = atrM5 ? zones.width / atrM5 : 0;
    zone.qualityPoints = largeurAtr <= 1 ? 6 : largeurAtr <= 2 ? 3 : 0;
    if (direction === 'BUY') {
      const recent = closedM5.slice(-3);
      const touche = recent.some((c) => candleLow(c) <= zones.support + zones.width);
      const profondeur = (zones.support + zones.width - (Math.min(...recent.map(candleLow)))) / Math.max(zones.width * 2, 0.01);
      zone.depthPoints = touche ? clamp(Math.round(9 * Math.min(1, profondeur + 0.4)), 0, 9) : 0;
      zone.proximityPoints = p !== null && p - zones.support <= zones.width ? 5 : 0;
      pullbackLow = Math.min(...recent.map(candleLow));
    } else if (direction === 'SELL') {
      const recent = closedM5.slice(-3);
      const touche = recent.some((c) => candleHigh(c) >= zones.resistance - zones.width);
      const profondeur = (Math.max(...recent.map(candleHigh)) - (zones.resistance - zones.width)) / Math.max(zones.width * 2, 0.01);
      zone.depthPoints = touche ? clamp(Math.round(9 * Math.min(1, profondeur + 0.4)), 0, 9) : 0;
      zone.proximityPoints = p !== null && zones.resistance - p <= zones.width ? 5 : 0;
      pullbackHigh = Math.max(...recent.map(candleHigh));
    }
  }
  const dansZone = direction === 'BUY'
    ? Boolean(zones && pullbackLow !== null && pullbackLow <= zones.support + zones.width)
    : direction === 'SELL'
      ? Boolean(zones && pullbackHigh !== null && pullbackHigh >= zones.resistance - zones.width)
      : false;

  /* --- rejet M5 */
  const rejection = direction && last
    ? rejectionFor(last, prev, direction, opt.rejectWick)
    : { ok: false, wick: 0, englobant: false, force: 0, details: [] };
  const bonCote = direction === 'BUY'
    ? Boolean(zones && candleClose(last) > zones.support)
    : direction === 'SELL'
      ? Boolean(zones && candleClose(last) < zones.resistance)
      : false;

  /* --- contexte */
  const atrOk = Boolean(atrM5 && atrM5 >= opt.atrMin);
  const spreadOk = spread === null || spread === undefined ? null : Number(spread) <= spreadMax;
  const contexte = {
    session: session.active,
    atr: atrOk,
    spread: spreadOk === null ? 2 : spreadOk ? 4 : 0,
    news: newsBlackout ? 0 : newsKnown ? 4 : 1,
  };

  const { blocks, total } = blocksFor({ bias, zones: zone, rejection, sweep, contexte });
  const score = clamp(total, 0, 100);

  /* Minimums par bloc, en plus du total : un score porté par un seul bloc ne suffit pas. */
  const insuffisants = [];
  const manque = (key, points, maxPoints, min, raison) => insuffisants.push({ key, points, maxPoints, min, raison });
  const min = TP_MINIMUMS;
  if (blocks[0].points < min['Biais H1']) {
    manque('Biais H1', blocks[0].points, 30, min['Biais H1'],
      !aligneH1 && h4Side ? `alignement H1 absent (plafond ${capBiais}/30)` : 'biais trop faible');
  }
  if (blocks[1].points < min['Zone M15']) manque('Zone M15', blocks[1].points, 25, min['Zone M15'], 'zone trop faible');
  else if (zone.proximityPoints === 0) manque('Zone M15', blocks[1].points, 25, min['Zone M15'], 'proximité du bord nulle');
  if (blocks[2].points < min['Rejet M5']) manque('Rejet M5', blocks[2].points, 25, min['Rejet M5'], 'rejet trop faible');
  if (blocks[3].points < min.Contexte) manque('Contexte', blocks[3].points, 20, min.Contexte, 'contexte trop faible');

  /* --- plan (toujours calculé si direction connue) */
  let plan = null;
  if (aligneH1 && last && zones) {
    const entry = candleClose(last);
    const buffer = (atrM5 || 0) * opt.stopBuffer;
    const extreme = direction === 'BUY'
      ? Math.min(pullbackLow ?? candleLow(last), candleLow(last))
      : Math.max(pullbackHigh ?? candleHigh(last), candleHigh(last));
    const stopLoss = direction === 'BUY' ? extreme - buffer : extreme + buffer;
    const risque = Math.abs(entry - stopLoss);
    const signe = direction === 'BUY' ? 1 : -1;
    const zoneOpposee = direction === 'BUY' ? zones.resistance : zones.support;
    const distanceZone = Math.abs(zoneOpposee - entry);
    const tp1 = entry + signe * risque;
    /* TP2 : 2 R si la zone est plus loin, sinon la zone elle-même. L'extension
       de zone reste affichée à part, en R. */
    const zonePlusLoin = distanceZone > opt.tp2R * risque;
    const tp2 = zonePlusLoin ? entry + signe * opt.tp2R * risque : zoneOpposee;
    plan = {
      entry,
      stopLoss,
      risk: risque,
      tp1,
      tp1R: risque > 0 ? 1 : null,
      tp2,
      tp2R: risque > 0 ? Math.abs(tp2 - entry) / risque : null,
      zoneOpposee,
      extensionZone: zonePlusLoin && risque > 0
        ? { price: zoneOpposee, r: distanceZone / risque }
        : null,
      rentable: Boolean(risque > 0 && distanceZone > risque),
      breakeven: `Breakeven conseillé après +1 R : SL à ${fr(entry)}`,
      invalidation: direction === 'BUY'
        ? `Annulé si clôture M5 < ${fr(stopLoss)}`
        : `Annulé si clôture M5 > ${fr(stopLoss)}`,
      expirationCandles: opt.expiryCandles,
    };
  }

  /* --- vetos absolus, prioritaires sur le score */
  const vetoes = [];
  const push = (code, text) => vetoes.push({ code, text });
  if (!last) push(TP_VETO.CLOTURE, 'Aucune bougie M5 clôturée : décision impossible.');
  if (zones && zones.milieu) push(TP_VETO.MILIEU, `Prix ${fr(p)} entre ${fr(zones.midLo)} et ${fr(zones.midHi)} : milieu du range.`);
  if (spreadOk === false) push(TP_VETO.SPREAD, `Spread ${fr(spread)} > ${fr(spreadMax)}.`);
  if (newsBlackout) push(TP_VETO.NEWS, newsText || 'Fenêtre NFP/CPI/FOMC à ±10 min.');
  if (!session.active) push(TP_VETO.SESSION, `${session.label} · ${session.text}.`);
  if (!atrOk) push(TP_VETO.ATR, `ATR M5 ${fr(atrM5)} < ${fr(opt.atrMin)} : range trop serré.`);
  if (plan && !plan.rentable) push(TP_VETO.RENTABLE, `TP1 à 1 R (${fr(plan.tp1)}) au-delà de la zone opposée (${fr(plan.zoneOpposee)}).`);
  if (signalsToday >= opt.maxSignalsPerDay) push(TP_VETO.QUOTA, `${signalsToday} signaux validés aujourd’hui : maximum ${opt.maxSignalsPerDay}.`);
  if (dailyLossReached) push(TP_VETO.PERTE, 'Perte journalière journalisée atteinte : arrêt de la journée.');

  /* --- état et libellé */
  const scoreKey = direction ? scoreState(score, opt) : 'PAS DE SIGNAL';
  const signalOk = Boolean(direction) && aligneH1 && periodeOk(score, opt) && plan && plan.rentable
    && !insuffisants.length && !vetoes.length;
  const enAttenteScore = Boolean(direction) && aligneH1 && !signalOk && !vetoes.length && score >= opt.minScore && score < opt.signalScore;

  let state;
  if (vetoes.length) state = `VETO - ${vetoes[0].code}`;
  else if (!h4Side) state = TP_STATES.RANGE;
  else if (!aligneH1) state = TP_STATES.ALIGNEMENT_H1;
  else if (!dansZone || !rejection.ok) state = TP_STATES.ZONE;
  else if (insuffisants.length) state = TP_STATES.BLOC_INSUFFISANT;
  else if (enAttenteScore) state = TP_STATES.EN_ATTENTE_SCORE;
  else if (score < opt.minScore) state = 'PAS DE SIGNAL';
  else if (scoreKey === 'SIGNAL FORT') state = TP_STATES.SIGNAL_FORT;
  else if (signalOk) state = TP_STATES.SIGNAL;
  else state = TP_STATES.ZONE;

  const blocFautif = insuffisants
    .map((b) => `${b.key} ${b.points}/${b.maxPoints} (min ${b.min})`)
    .join(' · ');
  const label = signalOk
    ? `${state} · ${TP_LABEL}`
    : insuffisants.length ? `${state} · ${blocFautif}` : state;
  const directionAffichee = signalOk ? direction : null;

  return {
    at: nowSec,
    engine: 'TREND_PULLBACK',
    direction: directionAffichee,
    directionLabel: directionAffichee || 'PAS DE SIGNAL',
    biasDirection: direction,
    alignementH1: aligneH1,
    state,
    label,
    scoreTotal: score,
    scoreKey,
    blocks,
    insuffisants,
    blocFautif,
    veto: vetoes[0] || null,
    vetoes,
    bias,
    zones,
    rejection,
    sweep,
    dansZone,
    bonCote,
    session,
    spread,
    spreadMax,
    news: { known: newsKnown, blackout: newsBlackout, text: newsText },
    atrM5,
    plan,
    waitLine: `${TP_STATES.ATTENTE} - ${restant.label}`,
    countdown: restant,
    remaining: plan ? opt.expiryCandles : null,
    expirationCandles: opt.expiryCandles,
    prix: p,
    lot: plan ? lotRisk({ lots: settings.lot ?? opt.lotDefaut, stopUsd: plan.risk, capital: settings.capital, accountType: settings.accountType, warnPct: opt.riskWarnPct }) : null,
    message: surprise || '',
  };
}

const periodeOk = (score, opt) => score >= opt.signalScore;

/** Suivi : invalidation, TP1, expiration (6 bougies M5). */
export function advanceTrendPlan(result, closedM5, opt = TP_DEFAULTS) {
  if (!result || !result.plan || result.direction === null) return result;
  const max = opt.expiryCandles;
  const apres = (closedM5 || []).filter((c) => candleEpoch(c) >= (result.at || 0) + opt.tfM5);
  const last = apres[apres.length - 1];
  if (last) {
    const close = candleClose(last);
    const stop = result.plan.stopLoss;
    const invalide = result.direction === 'BUY' ? close < stop : close > stop;
    if (invalide) return { ...result, state: 'INVALIDÉ', label: 'INVALIDÉ', direction: null, remaining: 0 };
  }
  if (apres.length >= max) return { ...result, state: 'EXPIRÉ', label: 'EXPIRÉ', direction: null, remaining: 0 };
  return { ...result, remaining: max - apres.length };
}
