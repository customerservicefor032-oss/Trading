/**
 * Module indépendant « GOLD SNIPER BREAKOUT » — XAUUSD, M15 clôturé.
 *
 * Portage du moteur `goldsniper/shared/` (indicateurs, règles, trailing,
 * résolution en R) dans le contexte de cette PWA : flux Deriv, bougies M15
 * **clôturées** uniquement, séance 11:00–19:00 EAT, lot Cent/Standard existant.
 *
 * Rien d'autre n'est touché : ni le Trend Pullback, ni le Pullback + Rejet, ni
 * Scalp, ni lot_pro.js, ni engine.js / plan.js. Ce fichier est pur : aucun accès
 * au DOM, aucun stockage — l'app le branche sur son état et son journal.
 *
 * Cinq conditions, toutes obligatoires :
 *   1. Tendance    : clôture > EMA200 (BUY) ou < EMA200 (SELL).
 *   2. Alignement  : EMA21 > EMA55 (BUY) ou EMA21 < EMA55 (SELL).
 *   3. RSI(14)     : >= 52 (BUY) ou <= 48 (SELL).
 *   4. ADX(14)     : >= 22.
 *   5. Cassure     : clôture > plus haut des 5 bougies précédentes (BUY) ou
 *                    < plus bas des 5 bougies précédentes (SELL), strictement.
 *
 * Refus (jamais un signal) : hors séance EAT, distance de stop sous 1,2 $
 * (bruit) ou au-dessus de 20 $ (marché en panique), lot calculé sous 0,01
 * (capital insuffisant : on ne force jamais le lot minimum), quota de 2 signaux
 * par jour EAT, pause de 45 min après un SL, un seul signal du module ouvert à
 * la fois, doublon `GSB|direction|timestamp M15`.
 *
 * Le stop n'est jamais raboté et le lot n'est jamais forcé : si le capital ne
 * couvre pas 1,8 × ATR au lot minimum, le module refuse le signal.
 *
 * Plan : entrée à la clôture de la bougie de cassure, stop à 1,8 × ATR14,
 * TP à 3,0 × ATR14 (R:R = 1,67). Lot par proLot (Cent/Standard), aucun calcul
 * de profit en dur.
 *
 * Suiveurs, ATR figé à l'entrée, recalculés seulement à la clôture M15 :
 *   SL : armé à 1,2 ATR de profit, se place à 1,2 ATR du meilleur prix, avance
 *        par pas de 0,3 ATR, ne recule jamais.
 *   TP : armé à 1,5 ATR de profit, candidat = meilleur prix + 0,8 ATR, et il ne
 *        remplace le TP courant que s'il le dépasse. Conséquence : il ne descend
 *        jamais sous le TP initial de 3,0 ATR et ne fait que laisser courir.
 *
 * Résolution en R sur les bougies clôturées suivantes : TP initial +1,67 R,
 * SL initial −1 R, R réel des suiveurs arrondi à 2 décimales. Pire cas
 * intra-bougie : le SL est testé avant le TP. Aucune expiration.
 */

/* ------------------------------------------------------------------ défauts */

export const GSB_ENGINE = 'GOLD_SNIPER_BREAKOUT';
export const GSB_LABEL = 'GOLD SNIPER BREAKOUT';
export const GSB_TZ = 'Africa/Nairobi';
export const GSB_POINT = 0.01;

export const GSB_DEFAULTS = {
  symbol: 'XAUUSD',
  tfM15: 900,
  emaFast: 21,
  emaSlow: 55,
  emaTrend: 200,
  rsiPeriod: 14,
  rsiBuyMin: 52,
  rsiSellMax: 48,
  adxPeriod: 14,
  adxMin: 22,
  atrPeriod: 14,
  breakoutBars: 5,
  slAtr: 1.8,
  tpAtr: 3.0,
  minCandles: 260,
  sessionStartMin: 11 * 60,
  sessionEndMin: 19 * 60,
  slMinUsd: 1.2,
  slMaxUsd: 20,
  maxPerDay: 2,
  cooldownMin: 45,
  trailing: {
    sl: { enabled: true, distanceAtr: 1.2, stepAtr: 0.3, activateAtr: 1.2 },
    tp: { enabled: true, triggerAtr: 1.5, stepAtr: 0.8 },
  },
};

export const GSB_STATES = {
  DONNEES: 'DONNÉES INSUFFISANTES',
  TENDANCE: 'PAS DE SIGNAL · TENDANCE EMA200',
  ALIGNEMENT: 'PAS DE SIGNAL · EMA21/EMA55',
  RSI: 'PAS DE SIGNAL · RSI',
  ADX: 'PAS DE SIGNAL · ADX',
  CASSURE: 'PAS DE SIGNAL · CASSURE 5 BOUGIES',
  CONDITIONS: 'CONDITIONS RÉUNIES · NON VALIDÉ',
  SIGNAL: 'SIGNAL 5/5 · VALIDÉ',
  HORS_SEANCE: 'HORS SÉANCE EAT',
  RISQUE: 'DISTANCE SL HORS BANDE',
  CAPITAL: 'CAPITAL INSUFFISANT POUR CE SL',
  QUOTA: '2 SIGNAUX DÉJÀ PRIS AUJOURD’HUI',
  COOLDOWN: 'PAUSE APRÈS SL',
  OUVERT: 'SIGNAL DÉJÀ OUVERT',
  DOUBLON: 'BOUGIE DÉJÀ TRAITÉE',
};

export const GSB_CONDITIONS = [
  { key: 'Tendance EMA200', short: 'tendance' },
  { key: 'EMA21 / EMA55', short: 'alignement' },
  { key: 'RSI 14', short: 'rsi' },
  { key: 'ADX 14', short: 'adx' },
  { key: 'Cassure 5 bougies', short: 'cassure' },
];

const EPS = 1e-9;

import { CONTRACTS, LOT_MIN, proLot } from './lot_pro.js';

/* ------------------------------------------------------------------ lecture */

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const epoch = (c) => num(c && c.epochSeconds) ?? num(c && c.time);
const high = (c) => num(c && c.high);
const low = (c) => num(c && c.low);
const closeOf = (c) => num(c && c.close);
const round2 = (v) => (num(v) === null ? null : Math.round(v * 100) / 100);
const fr = (v, digits = 2) => (num(v) === null ? '—' : v.toFixed(digits));
const frL = (v, digits = 2) => fr(v, digits).replace('.', ',');

let eatFormatter = null;

export function eatClock(epochSeconds) {
  if (!eatFormatter) {
    eatFormatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: GSB_TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
    });
  }
  const parts = eatFormatter.formatToParts(new Date(epochSeconds * 1000));
  const lire = (type) => parts.find((part) => part.type === type)?.value;
  const hour = Number(lire('hour')) % 24;
  const minute = Number(lire('minute'));
  const weekday = lire('weekday');
  return {
    weekday,
    hour,
    minute,
    minutes: hour * 60 + minute,
    weekEnd: weekday === 'Sat' || weekday === 'Sun',
  };
}

export function eatDayKey(epochSeconds) {
  return new Date((epochSeconds + 3 * 3600) * 1000).toISOString().slice(0, 10);
}

export function eatLabel(epochSeconds) {
  const clock = eatClock(epochSeconds);
  return `${String(clock.hour).padStart(2, '0')}:${String(clock.minute).padStart(2, '0')} EAT`;
}

/** Séance 11:00–19:00 EAT, du lundi au vendredi (comme EMA Avalement). */
export function inGsbSession(epochSeconds, opt = GSB_DEFAULTS) {
  const clock = eatClock(epochSeconds);
  const ok = !clock.weekEnd
    && clock.minutes >= opt.sessionStartMin
    && clock.minutes < opt.sessionEndMin;
  return {
    ok,
    clock,
    label: `${ok ? 'séance' : 'hors séance'} · ${eatLabel(epochSeconds)}`,
  };
}

/* --------------------------------------------------------------- indicateurs */

/**
 * EMA séquentielle (MODE_EMA, PRICE_CLOSE) : amorcée par la moyenne simple des
 * `period` premières clôtures, puis `ema = close * k + ema * (1 - k)`.
 */
export function emaSeries(candles, period) {
  const p = Math.max(1, Math.round(Number(period) || 1));
  const k = 2 / (p + 1);
  const out = [];
  let prev = null;
  let sum = 0;
  let seen = 0;
  for (let i = 0; i < candles.length; i += 1) {
    const value = closeOf(candles[i]);
    if (value === null) continue;
    if (prev === null) {
      sum += value;
      seen += 1;
      if (seen < p) continue;
      prev = sum / p;
      out.push({ index: i, value: prev });
      continue;
    }
    prev = value * k + prev * (1 - k);
    out.push({ index: i, value: prev });
  }
  return out;
}

/** RSI de Wilder, amorcé par la moyenne simple des `period` variations. */
export function rsiSeries(candles, period) {
  const p = Math.max(1, Math.round(Number(period) || 1));
  const out = [];
  let sumGain = 0;
  let sumLoss = 0;
  let seen = 0;
  let avgGain = null;
  let avgLoss = null;
  for (let i = 1; i < candles.length; i += 1) {
    const avant = closeOf(candles[i - 1]);
    const apres = closeOf(candles[i]);
    if (avant === null || apres === null) continue;
    const diff = apres - avant;
    const gain = diff > 0 ? diff : 0;
    const perte = diff < 0 ? -diff : 0;
    if (avgGain === null) {
      sumGain += gain;
      sumLoss += perte;
      seen += 1;
      if (seen < p) continue;
      avgGain = sumGain / p;
      avgLoss = sumLoss / p;
    } else {
      avgGain = (avgGain * (p - 1) + gain) / p;
      avgLoss = (avgLoss * (p - 1) + perte) / p;
    }
    const value = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    out.push({ index: i, value });
  }
  return out;
}

/** ATR de Wilder : TR[0] = high − low, puis max des trois écarts. */
export function atrSeries(candles, period) {
  const p = Math.max(1, Math.round(Number(period) || 1));
  const out = [];
  let sum = 0;
  let seen = 0;
  let prev = null;
  let prevClose = null;
  for (let i = 0; i < candles.length; i += 1) {
    const h = high(candles[i]);
    const l = low(candles[i]);
    const c = closeOf(candles[i]);
    if (h === null || l === null || c === null) continue;
    const tr = prevClose === null
      ? h - l
      : Math.max(h - l, Math.abs(h - prevClose), Math.abs(l - prevClose));
    prevClose = c;
    if (prev === null) {
      sum += tr;
      seen += 1;
      if (seen < p) continue;
      prev = sum / p;
      out.push({ index: i, value: prev });
      continue;
    }
    prev = (prev * (p - 1) + tr) / p;
    out.push({ index: i, value: prev });
  }
  return out;
}

/** ADX, +DI, −DI de Wilder (DM lissés, DX lissé par Wilder). */
export function adxSeries(candles, period) {
  const p = Math.max(1, Math.round(Number(period) || 1));
  const adx = [];
  const plusDI = [];
  const minusDI = [];
  let trSum = 0;
  let plusSum = 0;
  let minusSum = 0;
  let seen = 0;
  let dxSum = 0;
  let dxSeen = 0;
  let smTR = null;
  let smPlus = null;
  let smMinus = null;
  let adxPrev = null;
  let prevHigh = null;
  let prevLow = null;
  let prevClose = null;

  for (let i = 0; i < candles.length; i += 1) {
    const h = high(candles[i]);
    const l = low(candles[i]);
    const c = closeOf(candles[i]);
    if (h === null || l === null || c === null) continue;
    if (prevHigh === null) {
      prevHigh = h;
      prevLow = l;
      prevClose = c;
      continue;
    }
    const upMove = h - prevHigh;
    const downMove = prevLow - l;
    const plusDM = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDM = downMove > upMove && downMove > 0 ? downMove : 0;
    const tr = Math.max(h - l, Math.abs(h - prevClose), Math.abs(l - prevClose));
    prevHigh = h;
    prevLow = l;
    prevClose = c;

    if (smTR === null) {
      trSum += tr;
      plusSum += plusDM;
      minusSum += minusDM;
      seen += 1;
      if (seen < p) continue;
      smTR = trSum;
      smPlus = plusSum;
      smMinus = minusSum;
    } else {
      smTR = smTR - smTR / p + tr;
      smPlus = smPlus - smPlus / p + plusDM;
      smMinus = smMinus - smMinus / p + minusDM;
    }

    const pdi = smTR === 0 ? 0 : (100 * smPlus) / smTR;
    const mdi = smTR === 0 ? 0 : (100 * smMinus) / smTR;
    plusDI.push({ index: i, value: pdi });
    minusDI.push({ index: i, value: mdi });

    const somme = pdi + mdi;
    const dx = somme === 0 ? 0 : (100 * Math.abs(pdi - mdi)) / somme;
    if (adxPrev === null) {
      dxSum += dx;
      dxSeen += 1;
      if (dxSeen < p) continue;
      adxPrev = dxSum / p;
    } else {
      adxPrev = (adxPrev * (p - 1) + dx) / p;
    }
    adx.push({ index: i, value: adxPrev });
  }
  return { adx, plusDI, minusDI };
}

/** Dernière valeur d'une série indexée (ou null). */
export function lastValue(serie) {
  if (!Array.isArray(serie) || !serie.length) return null;
  return num(serie[serie.length - 1].value) === null ? null : serie[serie.length - 1].value;
}

/** Valeur d'une série à un indice donné (ou null). */
function valueAt(serie, index) {
  const point = serie.find((p) => p.index === index);
  return point ? point.value : null;
}

/* ------------------------------------------------------------ 5 conditions */

/**
 * Application des cinq conditions à des valeurs déjà calculées. Exportée pour
 * vérifier les seuils exacts (RSI 52 / 48, ADX 22, cassure stricte) sans série.
 */
export function gsbChecks(values, extremes, opt = GSB_DEFAULTS) {
  const close = num(values.close);
  const checks = {
    trendUp: close !== null && close > (num(values.emaTrend) ?? Infinity),
    trendDown: close !== null && close < (num(values.emaTrend) ?? -Infinity),
    alignUp: num(values.emaFast) !== null && num(values.emaSlow) !== null && values.emaFast > values.emaSlow,
    alignDown: num(values.emaFast) !== null && num(values.emaSlow) !== null && values.emaFast < values.emaSlow,
    rsiBuy: num(values.rsi) !== null && values.rsi >= opt.rsiBuyMin,
    rsiSell: num(values.rsi) !== null && values.rsi <= opt.rsiSellMax,
    adxOk: num(values.adx) !== null && values.adx >= opt.adxMin,
    breakUp: close !== null && num(extremes.highest) !== null && close > extremes.highest,
    breakDown: close !== null && num(extremes.lowest) !== null && close < extremes.lowest,
  };

  const buyOk = checks.trendUp && checks.alignUp && checks.rsiBuy && checks.adxOk && checks.breakUp;
  const sellOk = checks.trendDown && checks.alignDown && checks.rsiSell && checks.adxOk && checks.breakDown;
  const direction = buyOk ? 'BUY' : sellOk ? 'SELL' : null;

  let raison = null;
  if (!direction) {
    const haussier = checks.trendUp || !checks.trendDown;
    if (haussier ? !checks.trendUp : !checks.trendDown) raison = 'tendance';
    else if (haussier ? !checks.alignUp : !checks.alignDown) raison = 'alignement';
    else if (haussier ? !checks.rsiBuy : !checks.rsiSell) raison = 'rsi';
    else if (!checks.adxOk) raison = 'adx';
    else raison = 'cassure';
  }

  return { checks, direction, buyOk, sellOk, raison };
}

/* ---------------------------------------------------------------- évaluation */

/**
 * Évalue le module. `m15` peut contenir la bougie en cours : elle est écartée.
 * `nowSec` est l'horloge de l'app, `journal` sert aux garde-fous persistés.
 */
export function evaluateGoldSniper({ m15, nowSec, journal = [], settings = {} } = {}, opt = GSB_DEFAULTS) {
  const base = {
    engine: GSB_ENGINE,
    label: GSB_LABEL,
    at: nowSec,
    opt,
    conditions: GSB_CONDITIONS.map((c) => ({ ...c, ok: false, text: '—' })),
    refus: [],
    conditionsOk: false,
    signalOk: false,
    state: GSB_STATES.DONNEES,
    direction: null,
    plan: null,
    lot: null,
    trigger: null,
    m15Count: 0,
    minCandles: opt.minCandles,
    spread: {
      available: false,
      value: null,
      label: 'Spread : non disponible',
      filter: `filtre désactivé (le flux Deriv ne donne pas de spread en points broker)`,
    },
  };

  const closed = (m15 || [])
    .filter((c) => {
      const t = epoch(c);
      return t !== null && t + opt.tfM15 <= nowSec
        && high(c) !== null && low(c) !== null && closeOf(c) !== null;
    })
    .sort((a, b) => epoch(a) - epoch(b))
    .map((c) => ({ epochSeconds: epoch(c), open: num(c.open), high: high(c), low: low(c), close: closeOf(c) }));

  base.m15Count = closed.length;
  if (closed.length < opt.minCandles) {
    return {
      ...base,
      state: `${GSB_STATES.DONNEES} (${closed.length}/${opt.minCandles})`,
      text: `${closed.length} bougies M15 clôturées sur ${opt.minCandles} requises`,
    };
  }

  const derniere = closed[closed.length - 1];
  const index = closed.length - 1;
  const emaFast = valueAt(emaSeries(closed, opt.emaFast), index);
  const emaSlow = valueAt(emaSeries(closed, opt.emaSlow), index);
  const emaTrend = valueAt(emaSeries(closed, opt.emaTrend), index);
  const rsi = valueAt(rsiSeries(closed, opt.rsiPeriod), index);
  const atr = valueAt(atrSeries(closed, opt.atrPeriod), index);
  const adx = valueAt(adxSeries(closed, opt.adxPeriod).adx, index);

  const fenetre = closed.slice(-(opt.breakoutBars + 1), -1);
  const highest = fenetre.length ? Math.max(...fenetre.map((c) => c.high)) : null;
  const lowest = fenetre.length ? Math.min(...fenetre.map((c) => c.low)) : null;

  const manqueIndicateur = emaFast === null || emaSlow === null || emaTrend === null
    || rsi === null || atr === null || adx === null || !fenetre.length;
  if (manqueIndicateur) {
    return { ...base, state: `${GSB_STATES.DONNEES} (indicateurs)`, text: 'indicateurs M15 non stabilisés' };
  }

  const closeValue = derniere.close;
  const { checks, direction } = gsbChecks(
    { close: closeValue, emaFast, emaSlow, emaTrend, rsi, adx },
    { highest, lowest },
    opt,
  );

  const trigger = derniere.epochSeconds;
  const at = trigger + opt.tfM15;
  const session = inGsbSession(at, opt);

  base.trigger = trigger;
  base.candleAt = at;
  base.close = closeValue;
  base.session = session;
  base.indicators = { emaFast, emaSlow, emaTrend, rsi, adx, atr, highest, lowest };
  base.atrM15 = atr;
  base.conditions = [
    {
      ...GSB_CONDITIONS[0],
      ok: direction ? (direction === 'BUY' ? checks.trendUp : checks.trendDown) : checks.trendUp || checks.trendDown,
      text: `close ${fr(closeValue)} · EMA${opt.emaTrend} ${fr(emaTrend)}`,
    },
    {
      ...GSB_CONDITIONS[1],
      ok: direction ? (direction === 'BUY' ? checks.alignUp : checks.alignDown) : checks.alignUp || checks.alignDown,
      text: `EMA${opt.emaFast} ${fr(emaFast)} · EMA${opt.emaSlow} ${fr(emaSlow)}`,
    },
    {
      ...GSB_CONDITIONS[2],
      ok: direction ? (direction === 'BUY' ? checks.rsiBuy : checks.rsiSell) : checks.rsiBuy || checks.rsiSell,
      text: `RSI ${fr(rsi, 1)} · seuil ${fr(direction === 'SELL' ? opt.rsiSellMax : opt.rsiBuyMin, 0)}`,
    },
    {
      ...GSB_CONDITIONS[3],
      ok: checks.adxOk,
      text: `ADX ${fr(adx, 1)} · seuil ${fr(opt.adxMin, 0)}`,
    },
    {
      ...GSB_CONDITIONS[4],
      ok: direction ? (direction === 'BUY' ? checks.breakUp : checks.breakDown) : checks.breakUp || checks.breakDown,
      text: `close ${fr(closeValue)} · ${fr(opt.breakoutBars, 0)} bougies ${direction === 'SELL' ? 'plus bas ' : 'plus haut '}${fr(direction === 'SELL' ? lowest : highest)}`,
    },
  ];
  /* Sans direction, l'affichage suit le sens « le plus avancé » pour rester lisible. */
  if (!direction) {
    const haussier = checks.trendUp || !checks.trendDown;
    base.conditions[0].ok = haussier ? checks.trendUp : checks.trendDown;
    base.conditions[1].ok = haussier ? checks.alignUp : checks.alignDown;
    /* Sans direction, le RSI se lit sur les deux seuils et la cassure sur les deux bords. */
    base.conditions[2].ok = checks.rsiBuy || checks.rsiSell;
    base.conditions[2].text = `RSI ${fr(rsi, 1)} · seuil ≥ ${fr(opt.rsiBuyMin, 0)} ou ≤ ${fr(opt.rsiSellMax, 0)}`;
    base.conditions[4].ok = haussier ? checks.breakUp : checks.breakDown;
    base.conditions[4].text = `close ${fr(closeValue)} · plus haut ${fr(highest)} / plus bas ${fr(lowest)}`;
  }

  const conditionsOk = base.conditions.every((c) => c.ok);
  base.conditionsOk = conditionsOk;

  /* --- plan indicatif : entrée à la clôture, stop 1,8 ATR, TP 3,0 ATR */
  const sens = direction || 'BUY';
  const entry = closeValue;
  const stop = sens === 'BUY' ? entry - opt.slAtr * atr : entry + opt.slAtr * atr;
  const tp = sens === 'BUY' ? entry + opt.tpAtr * atr : entry - opt.tpAtr * atr;
  const risk = Math.abs(entry - stop);
  const plan = direction ? {
    direction,
    entry: round2(entry),
    stopLoss: round2(stop),
    tp: round2(tp),
    tpR: opt.tpAtr / opt.slAtr,
    risk: round2(risk),
  } : null;

  const lot = plan
    ? proLotGsb({
      capital: settings.capital,
      accountType: settings.accountType,
      riskPct: settings.riskPct,
      entry: plan.entry,
      stop: plan.stopLoss,
    })
    : null;

  /* --- garde-fous persistés */
  const jour = eatDayKey(at);
  const lignes = (journal || []).filter((e) => e && e.engine === GSB_ENGINE);
  const duJour = lignes.filter((e) => e.at && eatDayKey(e.at) === jour);
  const enCours = lignes.find((e) => e.r === undefined || e.r === null);
  const dernierSl = lignes
    .filter((e) => Number(e.r) === -1 && (e.exitAt || e.at))
    .sort((a, b) => (b.exitAt || b.at) - (a.exitAt || a.at))[0];
  const depuisSl = dernierSl ? (at - (dernierSl.exitAt || dernierSl.at)) / 60 : Infinity;
  const cooldown = Boolean(dernierSl) && depuisSl < opt.cooldownMin;
  const doublon = Boolean(trigger) && lignes.some((e) => Number(e.trigger) === Number(trigger));

  const refus = [];
  if (!session.ok) {
    refus.push({ code: 'SEANCE', text: `HORS SÉANCE · ${eatLabel(at)} (11:00–19:00 EAT, lundi-vendredi)` });
  }
  const stopTropPetit = Boolean(direction) && risk < opt.slMinUsd;
  const stopTropGrand = Boolean(direction) && risk > opt.slMaxUsd;
  if (stopTropPetit) {
    refus.push({
      code: 'RISQUE',
      text: `SL trop petit, bruit · ${fr(risk)} $ < ${fr(opt.slMinUsd, 1)} $`,
    });
  }
  if (stopTropGrand) {
    refus.push({
      code: 'RISQUE',
      text: `SL trop grand, marché en panique · ${fr(risk)} $ > ${fr(opt.slMaxUsd, 0)} $`,
    });
  }
  /* Le risque est borné par le lot, jamais par un stop raboté ni par un lot forcé.
     Un stop déjà refusé pour sa taille ne reçoit pas en plus une leçon de capital. */
  if (direction && !stopTropPetit && !stopTropGrand && (!lot || !lot.valid || lot.minimum)) {
    const cent = settings.accountType !== 'standard';
    const contrat = cent ? CONTRACTS.cent : CONTRACTS.standard;
    const risqueMiniReel = LOT_MIN * contrat * risk;
    const montant = cent
      ? `${frL(risqueMiniReel * 100)} cent en Cent`
      : `${fr(risqueMiniReel)} $ en Standard`;
    refus.push({
      code: 'CAPITAL',
      text: `Capital insuffisant pour ce SL · lot minimum ${frL(LOT_MIN)} = ${montant}`,
    });
  }
  if (duJour.length >= opt.maxPerDay) {
    refus.push({ code: 'QUOTA', text: `${GSB_STATES.QUOTA} (${duJour.length}/${opt.maxPerDay})` });
  }
  if (cooldown) {
    refus.push({
      code: 'COOLDOWN',
      text: `${GSB_STATES.COOLDOWN} · ${Math.ceil(opt.cooldownMin - depuisSl)} min restantes`,
    });
  }
  if (enCours) {
    refus.push({ code: 'OUVERT', text: `Signal déjà ouvert · ${eatLabel(enCours.at)}` });
  }
  if (doublon) {
    refus.push({ code: 'DOUBLON', text: GSB_STATES.DOUBLON });
  }

  const signalOk = conditionsOk && refus.length === 0 && Boolean(direction);

  let state;
  if (!conditionsOk) {
    const premier = base.conditions.find((c) => !c.ok);
    const map = {
      tendance: GSB_STATES.TENDANCE,
      alignement: GSB_STATES.ALIGNEMENT,
      rsi: GSB_STATES.RSI,
      adx: GSB_STATES.ADX,
      cassure: GSB_STATES.CASSURE,
    };
    state = map[premier ? premier.short : 'cassure'] || GSB_STATES.CONDITIONS;
  } else if (refus.length) {
    const code = refus[0].code;
    state = code === 'SEANCE' ? GSB_STATES.HORS_SEANCE
      : code === 'RISQUE' ? GSB_STATES.RISQUE
        : code === 'CAPITAL' ? GSB_STATES.CAPITAL
        : code === 'QUOTA' ? GSB_STATES.QUOTA
          : code === 'COOLDOWN' ? GSB_STATES.COOLDOWN
            : code === 'OUVERT' ? GSB_STATES.OUVERT : GSB_STATES.DOUBLON;
  } else {
    state = signalOk ? GSB_STATES.SIGNAL : GSB_STATES.CONDITIONS;
  }

  return {
    ...base,
    direction: signalOk ? direction : null,
    directionLabel: signalOk ? `${direction} · ${GSB_LABEL}` : 'PAS DE SIGNAL',
    tendanceDirection: direction,
    state,
    signalOk,
    conditionsOk,
    plan,
    riskUsd: plan ? plan.risk : null,
    lot,
    refus,
    veto: refus[0] || null,
    quota: { used: duJour.length, max: opt.maxPerDay },
    cooldown: { active: cooldown, resteMin: cooldown ? Math.ceil(opt.cooldownMin - depuisSl) : 0 },
    key: direction ? gsbKey(direction, trigger) : null,
    text: signalOk ? `${direction} · ${GSB_LABEL}` : state,
  };
}

/* ----------------------------------------------------------------------- lot */

/** Lot Cent/Standard : proLot existant, réutilisé tel quel. */
function proLotGsb({ capital, accountType, riskPct, entry, stop }) {
  const resultat = proLot({ capital, accountType, riskPct, entry, stop });
  return { ...resultat, riskUsd: resultat.riskRealUsd };
}


/* ------------------------------------------------------- suiveurs et en R */

/**
 * Suiveurs sur bougies clôturées, ATR figé à l'entrée.
 *
 * `bars` : bougies clôturées postérieures au déclencheur. Les niveaux utilisés
 * pour une bougie sont ceux fixés à la clôture précédente ; le suiveur se met à
 * jour avec l'extrême de la bougie seulement si elle n'a rien touché.
 */
export function gsbTrailing(entry, bars = [], opt = GSB_DEFAULTS) {
  const direction = entry && entry.direction === 'SELL' ? 'SELL' : 'BUY';
  const dir = direction === 'SELL' ? -1 : 1;
  const atr = num(entry && entry.atr) ?? num(entry && entry.atrM15);
  const entryPrice = num(entry && entry.entry) ?? num(entry && entry.plan && entry.plan.entry);
  /* Un signal frais vient du plan, une ligne de journal vient du journal. */
  const stop = num(entry && (entry.stop ?? entry.stopLoss ?? entry.plan?.stopLoss));
  const tp = num(entry && (entry.tp1 ?? entry.tp ?? entry.plan?.tp));
  const slCfg = opt.trailing.sl;
  const tpCfg = opt.trailing.tp;

  const state = {
    direction,
    dir,
    entry: entryPrice,
    atr,
    sl: stop,
    tp,
    initialSl: stop,
    initialTp: tp,
    slDistance: Math.abs(entryPrice - stop),
    best: entryPrice,
    slActive: false,
    tpActive: false,
  };

  if (atr === null || atr <= 0 || entryPrice === null || stop === null || tp === null) {
    return { state, exit: null, bars: 0 };
  }

  const liste = (bars || [])
    .map((c) => ({ epochSeconds: epoch(c), high: high(c), low: low(c) }))
    .filter((c) => c.epochSeconds !== null && c.high !== null && c.low !== null)
    .filter((c) => c.epochSeconds > (num(entry && entry.trigger) ?? -Infinity))
    .sort((a, b) => a.epochSeconds - b.epochSeconds);

  for (const bar of liste) {
    const hitSl = dir > 0 ? bar.low <= state.sl : bar.high >= state.sl;
    if (hitSl) {
      return {
        state,
        exit: {
          issue: 'sl',
          price: round2(state.sl),
          exitAt: bar.epochSeconds + opt.tfM15,
          r: round2(((state.sl - entryPrice) * dir) / state.slDistance),
        },
        bars: liste.length,
      };
    }
    const hitTp = dir > 0 ? bar.high >= state.tp : bar.low <= state.tp;
    if (hitTp) {
      return {
        state,
        exit: {
          issue: 'tp',
          price: round2(state.tp),
          exitAt: bar.epochSeconds + opt.tfM15,
          r: round2(((state.tp - entryPrice) * dir) / state.slDistance),
        },
        bars: liste.length,
      };
    }

    /* --- clôture de la bougie : mise à jour des suiveurs */
    state.best = dir > 0 ? Math.max(state.best, bar.high) : Math.min(state.best, bar.low);
    const profitAtr = ((state.best - entryPrice) * dir) / atr;

    if (slCfg.enabled && profitAtr >= slCfg.activateAtr - EPS) {
      const cible = state.best - dir * slCfg.distanceAtr * atr;
      const pas = slCfg.stepAtr * atr;
      if ((cible - state.sl) * dir >= pas - EPS) {
        state.sl = cible;
        state.slActive = true;
      }
    }

    if (tpCfg.enabled && profitAtr >= tpCfg.triggerAtr - EPS) {
      const candidat = state.best + dir * tpCfg.stepAtr * atr;
      /* Le TP ne bouge que s'il dépasse le TP courant : il ne peut donc jamais
         descendre sous le TP initial de 3,0 ATR. */
      if ((candidat - state.tp) * dir > EPS) {
        state.tp = candidat;
        state.tpActive = true;
      }
    }
  }

  return { state, exit: null, bars: liste.length };
}

/** Résolution en R : `null` tant qu'aucun niveau n'est touché (pas d'expiration). */
export function resolveGsbSignal(entry, bars = [], opt = GSB_DEFAULTS) {
  const { exit } = gsbTrailing(entry, bars, opt);
  return exit || null;
}

/** Vue prête à afficher pour un signal ouvert ou fermé. */
export function gsbTrailingView(entry, bars = [], opt = GSB_DEFAULTS) {
  const { state, exit } = gsbTrailing(entry, bars, opt);
  if (!state || state.entry === null || !state.slDistance) {
    return null;
  }
  const rOf = (level) => (num(level) === null ? null : round2(((level - state.entry) * state.dir) / state.slDistance));
  const profitAtr = state.atr ? ((state.best - state.entry) * state.dir) / state.atr : null;
  return {
    direction: state.direction,
    sl: round2(state.sl),
    tp: round2(state.tp),
    initialTp: round2(state.initialTp),
    best: round2(state.best),
    slActive: state.slActive,
    tpActive: state.tpActive,
    lockedR: rOf(state.sl),
    targetR: rOf(state.tp),
    profitAtr: profitAtr === null ? null : Number(profitAtr.toFixed(2)),
    nextTpStep: round2(state.tp + state.dir * opt.trailing.tp.stepAtr * state.atr),
    tpHeldByInitial: num(state.tp) !== null && num(state.initialTp) !== null
      && (state.tp - state.initialTp) * state.dir <= EPS,
    exit,
  };
}

/* --------------------------------------------------- journal, stats, ticket */

export function gsbKey(direction, trigger) {
  if (!direction || trigger === null || trigger === undefined) return null;
  return `GSB|${direction}|${Number(trigger)}`;
}

/** Une ligne de journal par signal 5/5 validé : jamais pour un refus. */
export function gsbJournalEntry(sig, nowSec) {
  if (!sig || !sig.signalOk || !sig.plan) return null;
  const plan = sig.plan;
  const lot = sig.lot || null;
  return {
    id: sig.key,
    engine: GSB_ENGINE,
    engineMode: GSB_LABEL,
    mode: 'CONDITIONS RÉUNIES',
    direction: sig.direction,
    at: nowSec,
    candleAt: sig.candleAt,
    trigger: sig.trigger,
    state: sig.state,
    entry: plan.entry,
    stop: plan.stopLoss,
    tp1: plan.tp,
    tp2: null,
    tp3: null,
    tpR: plan.tpR,
    riskUsd: lot ? lot.riskRealUsd : null,
    stopUsd: plan.risk,
    lot: lot ? lot.lot : null,
    accountType: sig.lot ? sig.lot.accountType : null,
    atr: sig.atrM15,
    conditions: sig.conditions.map((c) => ({ key: c.key, ok: c.ok })),
  };
}

/**
 * Statistiques du module, calculées sur ses seules lignes de journal :
 * N/50, total en R, winrate, gains/pertes.
 */
export function gsbStats(journal = [], opt = GSB_DEFAULTS) {
  const lignes = (journal || []).filter((e) => e && e.engine === GSB_ENGINE);
  const resolues = lignes.filter((e) => num(e.r) !== null);
  const recentes = [...lignes].sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 50);
  const resolues50 = recentes.filter((e) => num(e.r) !== null);
  const gagnants = resolues.filter((e) => e.r > 0);
  const perdants = resolues.filter((e) => e.r < 0);
  const totalR = resolues.reduce((somme, e) => somme + Number(e.r), 0);
  const totalR50 = resolues50.reduce((somme, e) => somme + Number(e.r), 0);
  return {
    engine: GSB_ENGINE,
    label: GSB_LABEL,
    signals: lignes.length,
    open: lignes.filter((e) => num(e.r) === null).length,
    resolved: resolues.length,
    resolved50: resolues50.length,
    window: 50,
    wins: gagnants.length,
    losses: perdants.length,
    totalR: round2(totalR),
    totalR50: round2(totalR50),
    winrate: resolues.length ? round2((100 * gagnants.length) / resolues.length) : null,
    winrate50: resolues50.length
      ? round2((100 * resolues50.filter((e) => Number(e.r) > 0).length) / resolues50.length)
      : null,
    maxPerDay: opt.maxPerDay,
  };
}


export function gsbParamsRows(opt = GSB_DEFAULTS) {
  return [
    ['Bougies M15', `${opt.minCandles} clôturées minimum`],
    ['EMA', `${opt.emaFast} / ${opt.emaSlow} / ${opt.emaTrend}`],
    ['RSI', `${opt.rsiPeriod} · BUY ≥ ${frL(opt.rsiBuyMin, 0)} · SELL ≤ ${frL(opt.rsiSellMax, 0)}`],
    ['ADX', `${opt.adxPeriod} ≥ ${frL(opt.adxMin, 0)}`],
    ['Cassure', `${opt.breakoutBars} bougies, comparaison stricte`],
    ['Stop / TP', `${frL(opt.slAtr, 1)} ATR / ${frL(opt.tpAtr, 1)} ATR`],
    ['Bande de stop', `refus < ${frL(opt.slMinUsd, 1)} $ (bruit) · refus > ${frL(opt.slMaxUsd, 0)} $ (panique)`],
    ['Lot minimum', 'lot calculé < 0,01 → refus capital, jamais forcé'],
    ['Séance', '11:00–19:00 EAT, lundi-vendredi'],
    ['TP suiveur', `déclenché à ${frL(opt.trailing.tp.triggerAtr, 1)} ATR · paliers ${frL(opt.trailing.tp.stepAtr, 1)} ATR · jamais sous le TP initial`],
    ['SL suiveur', `armé à ${frL(opt.trailing.sl.activateAtr, 1)} ATR · distance ${frL(opt.trailing.sl.distanceAtr, 1)} ATR · pas ${frL(opt.trailing.sl.stepAtr, 1)} ATR`],
    ['Max par jour', `${opt.maxPerDay} · pause ${opt.cooldownMin} min après SL`],
    ['Spread', 'non disponible dans le flux · filtre désactivé'],
    ['Exécution', 'aucune · affichage et journal seulement'],
  ];
}

/** Ticket prêt à recopier dans MT5. Aucune exécution automatique. */
export function gsbTicket(sig) {
  if (!sig || !sig.plan) return null;
  const plan = sig.plan;
  const lot = sig.lot || null;
  const etat = sig.signalOk ? '5/5 · CONDITIONS RÉUNIES' : sig.state;
  const lignes = [
    `${plan.direction} ${GSB_DEFAULTS.symbol} M15`,
    `Entrée ${fr(plan.entry)}  SL ${fr(plan.stopLoss)}  TP ${fr(plan.tp)}`,
    `ATR ${fr(sig.atrM15)} · R:R ${frL(plan.tpR)} : 1 · stop ${fr(plan.risk)} $`,
  ];
  /* Le risque en argent dépend du mode : 1 once en Cent, 100 onces en Standard. */
  if (lot && lot.valid) lignes.push(`Lot ${fr(lot.lot)} · risque ${lot.riskDisplay}`);
  lignes.push(`${etat} · aucune exécution automatique`);
  lignes.push(`Bougie M15 ${eatLabel(sig.candleAt)}`);
  return lignes.join('\n');
}
