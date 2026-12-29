/**
 * Plan de trade « analyse manuelle » — biais, zone, clôture, rejet, plan.
 *
 * Module pur : aucune lecture du DOM, aucun accès au journal, aucun réglage du
 * moteur. Il répond à une seul question : à la clôture de la bougie M5 (ou de
 * la timeframe d'entrée), y a-t-il un plan à afficher, et lequel ?
 *
 * Règles appliquées :
 *   1. décision à la clôture seulement — la bougie en cours ne produit rien ;
 *   2. zone support / résistance / milieu : au milieu, aucune entrée ;
 *   3. SELL pullback : biais baissier, pullback dans la résistance, clôture
 *      sous la zone, puis mèche haute ou englobement baissier ;
 *   4. BUY reprise (scalp) : clôture au-dessus du niveau de reprise calculé ;
 *   5. plan complet : entrée, SL, TP1, TP2, invalidation, R, heure.
 *
 * Les niveaux de SL reprennent la marge 0,3 × ATR du module Pullback + Rejet ;
 * aucun seuil existant n'est modifié ici.
 */

export const PLAN_STATES = {
  ATTENTE: 'EN ATTENTE DE CLÔTURE',
  MILIEU: "PAS D'ENTRÉE - MILIEU DE RANGE",
  PULLBACK: 'PULLBACK EN COURS - PAS ENCORE DE REJET',
  REPRISE: 'ATTENTE DE REPRISE',
  SIGNAL_SELL_PR: 'SELL PULLBACK + REJET',
  SIGNAL_BUY_PR: 'BUY PULLBACK + REJET',
  SIGNAL_BUY_SCALP: 'BUY SCALP DE REPRISE',
  SIGNAL_SELL_SCALP: 'SELL SCALP DE REJET',
  INVALIDE: 'INVALIDÉ',
  EXPIRE: 'EXPIRÉ',
  PAS_RENTABLE: 'PAS RENTABLE - TP1 < 1R',
  RIEN: 'RIEN À FAIRE',
};

/** Réglages propres au plan. Aucun ne touche aux seuils de la stratégie. */
export const PLAN_DEFAULTS = {
  tfSec: 300,
  fractal: 2,
  zoneWidth: 1.5,
  midFraction: 0.35,
  rejectWick: 0.5,
  stopBuffer: 0.3,
  pullbackLookback: 3,
  scalpCandles: 3,
  prCandles: 6,
  maxRiskPct: 10,
};

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
/** Nombre au format francais : virgule decimale, comme le reste de l'ecran. */
const fr = (v, digits = 2) => (Number.isFinite(Number(v)) ? Number(v).toFixed(digits).replace('.', ',') : '—');
const candleEpoch = (c) => num(c.epochSeconds ?? c.t);
const candleClose = (c) => num(c.close ?? c.c);

/** Part de mèche haute et basse, 0 quand le corps occupe tout. */
export function wickShares(candle) {
  const high = num(candle.high);
  const low = num(candle.low);
  const open = num(candle.open);
  const close = num(candle.close);
  const range = high - low;
  if (!(range > 0)) return { bottom: 0, top: 0 };
  const bodyLow = Math.min(open, close);
  const bodyHigh = Math.max(open, close);
  return { bottom: (bodyLow - low) / range, top: (high - bodyHigh) / range };
}

/** Englobement baissier : la bougie rouge avale le corps de la verte précédente. */
export function isBearishEngulfing(candle, previous) {
  if (!candle || !previous) return false;
  const rouge = num(candle.close) < num(candle.open);
  const verte = num(previous.close) > num(previous.open);
  return rouge && verte
    && num(candle.open) >= num(previous.close)
    && num(candle.close) <= num(previous.open);
}

/** Englobement haussier : la bougie verte avale le corps de la rouge précédente. */
export function isBullishEngulfing(candle, previous) {
  if (!candle || !previous) return false;
  const verte = num(candle.close) > num(candle.open);
  const rouge = num(previous.close) < num(previous.open);
  return verte && rouge
    && num(candle.open) <= num(previous.close)
    && num(candle.close) >= num(previous.open);
}

export const rejectionSell = (candle, previous, minWick = PLAN_DEFAULTS.rejectWick) =>
  Boolean(candle) && (wickShares(candle).top >= minWick || isBearishEngulfing(candle, previous));

export const rejectionBuy = (candle, previous, minWick = PLAN_DEFAULTS.rejectWick) =>
  Boolean(candle) && (wickShares(candle).bottom >= minWick || isBullishEngulfing(candle, previous));

/** Horloge de clôture : secondes restantes et dernière bougie réellement close. */
export function closeClock(nowSec, tfSec = PLAN_DEFAULTS.tfSec) {
  const t = Math.floor(Number(nowSec) || 0);
  const tf = Math.max(1, Math.floor(Number(tfSec) || PLAN_DEFAULTS.tfSec));
  const formingStart = Math.floor(t / tf) * tf;
  const closesIn = formingStart + tf - t;
  return {
    tfSec: tf,
    formingStart,
    nextCloseEpoch: formingStart + tf,
    lastClosedEpoch: formingStart - tf,
    closesIn,
    secondsLabel: `${String(Math.floor(closesIn / 60)).padStart(2, '0')}:${String(closesIn % 60).padStart(2, '0')}`,
  };
}

/** Bougies strictement closes avant `nowSec`, triées. */
export function closedCandles(candles, nowSec, tfSec = PLAN_DEFAULTS.tfSec) {
  const t = Math.floor(Number(nowSec) || 0);
  const tf = Math.max(1, Math.floor(Number(tfSec) || PLAN_DEFAULTS.tfSec));
  return (candles || [])
    .filter((c) => candleEpoch(c) !== null && candleEpoch(c) + tf <= t)
    .sort((a, b) => candleEpoch(a) - candleEpoch(b));
}

/**
 * Découpe le range M15 en trois : support, milieu, résistance.
 * Le milieu est la bande centrale : aucune entrée n'y est autorisée.
 */
export function planZones(m15, price, { fractal = PLAN_DEFAULTS.fractal, width = PLAN_DEFAULTS.zoneWidth, midFraction = PLAN_DEFAULTS.midFraction } = {}) {
  const candles = (m15 || []).filter((c) => num(c.high) !== null && num(c.low) !== null);
  if (candles.length < 2 * fractal + 3) return null;

  let support = null;
  let resistance = null;
  for (let i = candles.length - 1 - fractal; i >= fractal; i--) {
    const h = num(candles[i].high);
    const l = num(candles[i].low);
    let isHigh = true;
    let isLow = true;
    for (let d = 1; d <= fractal; d++) {
      if (num(candles[i - d].high) >= h || num(candles[i + d].high) >= h) isHigh = false;
      if (num(candles[i - d].low) <= l || num(candles[i + d].low) <= l) isLow = false;
    }
    if (resistance === null && isHigh) resistance = h;
    if (support === null && isLow) support = l;
    if (support !== null && resistance !== null) break;
  }
  if (support === null || resistance === null || !(resistance > support)) return null;

  const range = resistance - support;
  const midLo = support + midFraction * range;
  const midHi = resistance - midFraction * range;
  const p = num(price);
  const zone = p === null
    ? 'milieu'
    : p <= midLo ? 'support' : p >= midHi ? 'resistance' : 'milieu';

  return {
    support,
    resistance,
    range,
    width,
    belowSupport: p !== null && p < support,
    aboveResistance: p !== null && p > resistance,
    buyBand: [support, support + width],
    sellBand: [resistance - width, resistance],
    midLo,
    midHi,
    zone,
    distanceSupport: p === null ? null : p - support,
    distanceResistance: p === null ? null : resistance - p,
  };
}

/**
 * Un plan à la clôture. `module` vaut 'PR' (pullback + rejet) ou 'SCALP'
 * (reprise). Renvoie toujours l'attente de clôture, puis l'état du module.
 */
export function evaluatePlan({
  h1 = [],
  m15 = [],
  m5 = [],
  nowSec,
  price = null,
  module = 'PR',
  settings = {},
  }) {
  const opt = { ...PLAN_DEFAULTS, ...settings };
  const clock = closeClock(nowSec, opt.tfSec);
  const waitLine = `${PLAN_STATES.ATTENTE} - ${clock.secondsLabel}`;

  const closedM5 = closedCandles(m5, nowSec, opt.tfSec);
  const closedM15 = closedCandles(m15, nowSec, 15 * 60);
  const closedH1 = closedCandles(h1, nowSec, 60 * 60);

  const last = closedM5.at(-1) || null;
  const prev = closedM5.at(-2) || null;
  const zones = planZones(closedM15, last ? candleClose(last) : price, opt);

  const vie = module === 'SCALP' ? opt.scalpCandles : opt.prCandles;

  const base = {
    module,
    waitLine,
    clock,
    zones,
    entryPrice: last ? candleClose(last) : num(price),
    validatedAt: last ? candleEpoch(last) + opt.tfSec : null,
    phase: PLAN_STATES.RIEN,
    label: PLAN_STATES.RIEN,
    direction: null,
    levels: null,
    level: null,
    reason: '',
    maxCandles: vie,
    remaining: vie,
  };

  if (!last || !zones) {
    return { ...base, phase: 'DONNEES', label: PLAN_STATES.ATTENTE, reason: 'Pas assez de bougies closes pour délimiter la zone.' };
  }

  const close = candleClose(last);
  const bias = h1Bias(closedH1, opt.fractal);
  /* Un plan n'est valide que si TP1 a 1 R reste avant la zone opposée. */
  const emit = (direction, label, levels, reason, extra = {}) => (levels.profitable
    ? { ...base, ...extra, phase: 'SIGNAL', direction, label, levels, reason }
    : {
      ...base,
      ...extra,
      ...base,
      phase: 'PAS_RENTABLE',
      direction,
      label: PLAN_STATES.PAS_RENTABLE,
      levels,
      reason: `TP1 à 1 R vaut ${fr(levels.tp1)} et la zone opposée ${fr(levels.tp2)} : le trajet ne paye pas 1 R.`,
    });
  const atrM5 = averageRange(closedM5.slice(-14));
  const buffer = opt.stopBuffer * atrM5;

  const recent = closedM5.slice(-opt.pullbackLookback);
  const touchedResistance = recent.some((c) => num(c.high) >= zones.resistance - zones.width);
  const touchedSupport = recent.some((c) => num(c.low) <= zones.support + zones.width);
  /* Stop scalp serre : extreme du pullback APRES la bougie de touche, pas tout
     le swing. */
  const extremeAfter = (test, pick) => {
    const from = Math.max(0, closedM5.length - opt.pullbackLookback - 1);
    let index = -1;
    for (let i = closedM5.length - 1; i >= from; i--) {
      if (test(closedM5[i])) { index = i; break; }
    }
    const values = (index >= 0 ? closedM5.slice(index + 1) : []).map(pick).filter((v) => v !== null);
    return values.length ? Math.min(...values) : null;
  };
  const pullbackLowSinceTouch = extremeAfter((c) => num(c.low) <= zones.support + zones.width, (c) => num(c.low));
  const pullbackHighSinceTouch = extremeAfter((c) => num(c.high) >= zones.resistance - zones.width, (c) => -num(c.high));
  const nearResistance = zones.zone === 'resistance';
  const nearSupport = zones.zone === 'support';

  /* Niveau de reprise : la clôture doit dépasser le haut (ou le bas) de la
     bougie précédente, c'est-à-dire le micro-swings formé par le rebond. */
  const repriseUp = num(prev?.high);
  const repriseDown = num(prev?.low);

  /* 2. Milieu de range : aucune entrée, sauf reprise déjà confirmée au contact
     d'une zone dans les dernières bougies (règle 4, « après clôture de reprise
     confirmée »). */
  const repriseBuyReady = touchedSupport && repriseUp !== null && close > repriseUp;
  const repriseSellReady = touchedResistance && repriseDown !== null && close < repriseDown;
  if (zones.zone === 'milieu' && !repriseBuyReady && !repriseSellReady) {
    return {
      ...base,
      phase: 'MILIEU',
      label: PLAN_STATES.MILIEU,
      reason: `Prix ${close.toFixed(2)} entre ${zones.midLo.toFixed(2)} et ${zones.midHi.toFixed(2)} : trop loin du support ${zones.support.toFixed(2)} (−${Math.abs(zones.distanceSupport).toFixed(2)} $) et de la résistance ${zones.resistance.toFixed(2)} (+${Math.abs(zones.distanceResistance ?? 0).toFixed(2)} $).`,
    };
  }

  if (module === 'PR') {
    /* 3. SELL pullback : biais baissier + pullback dans la résistance +
       clôture sous la zone + rejet (mèche haute ou englobement baissier). */
    if (nearResistance && bias === 'SELL') {
      if (!touchedResistance) {
        return { ...base, phase: 'PULLBACK', direction: 'SELL', label: PLAN_STATES.PULLBACK, reason: "Biais baissier, mais le prix n'est pas encore revenu dans la résistance." };
      }
      if (!(close < zones.resistance)) {
        return { ...base, phase: 'PULLBACK', direction: 'SELL', label: PLAN_STATES.PULLBACK, reason: `Clôture ${close.toFixed(2)} au-dessus de la résistance ${zones.resistance.toFixed(2)} : pas de rejet.` };
      }
      if (!rejectionSell(last, prev, opt.rejectWick)) {
        return { ...base, phase: 'PULLBACK', direction: 'SELL', label: PLAN_STATES.PULLBACK, reason: 'Clôture sous la zone, mais sans mèche haute ni englobement baissier.' };
      }
      return emit('SELL', PLAN_STATES.SIGNAL_SELL_PR,
        buildLevels({ direction: 'SELL', entry: close, stop: Math.max(num(last.high), zones.resistance) + buffer, target: zones.support }),
        `Biais baissier, pullback dans la résistance, clôture ${close.toFixed(2)} sous la zone et rejet confirmé.`);
    }

    /* BUY pullback : même logique inversée. */
    if (nearSupport && bias === 'BUY') {
      if (!touchedSupport) {
        return { ...base, phase: 'PULLBACK', direction: 'BUY', label: PLAN_STATES.PULLBACK, reason: "Biais haussier, mais le prix n'est pas encore revenu dans le support." };
      }
      if (!(close > zones.support)) {
        return { ...base, phase: 'PULLBACK', direction: 'BUY', label: PLAN_STATES.PULLBACK, reason: `Clôture ${close.toFixed(2)} sous le support ${zones.support.toFixed(2)} : pas de reprise.` };
      }
      if (!rejectionBuy(last, prev, opt.rejectWick)) {
        return { ...base, phase: 'PULLBACK', direction: 'BUY', label: PLAN_STATES.PULLBACK, reason: 'Clôture au-dessus du support, mais sans mèche basse ni englobement haussier.' };
      }
      return emit('BUY', PLAN_STATES.SIGNAL_BUY_PR,
        buildLevels({ direction: 'BUY', entry: close, stop: Math.min(num(last.low), zones.support) - buffer, target: zones.resistance }),
        `Biais haussier, pullback dans le support, clôture ${close.toFixed(2)} au-dessus de la zone et rejet confirmé.`);
    }

    if (touchedResistance && bias === 'SELL') {
      return { ...base, phase: 'PULLBACK', direction: 'SELL', label: PLAN_STATES.PULLBACK, reason: 'Rejet en cours mais prix revenu au milieu : attendre un nouveau pullback dans la résistance.' };
    }
    if (touchedSupport && bias === 'BUY') {
      return { ...base, phase: 'PULLBACK', direction: 'BUY', label: PLAN_STATES.PULLBACK, reason: 'Rebond en cours mais prix revenu au milieu : attendre un nouveau pullback dans le support.' };
    }

    return {
      ...base,
      phase: 'ATTENTE_SENS',
      label: PLAN_STATES.RIEN,
      reason: nearResistance
        ? 'Prix près de la résistance : il faut un biais H1 baissier pour un SELL.'
        : 'Prix près du support : il faut un biais H1 haussier pour un BUY.',
    };
  }

  /* 4. Scalp : la clôture doit dépasser le niveau de reprise, jamais un simple
     rebond en cours de bougie. */
  if (touchedSupport) {
    const level = repriseUp === null ? zones.support : repriseUp;
    if (close <= level) {
      return {
        ...base,
        phase: 'REPRISE',
        direction: 'BUY',
        label: PLAN_STATES.REPRISE,
        level,
        reason: `${zones.belowSupport ? 'Prix sous le support' : 'Support touché'} : il faut une clôture M5 au-dessus de ${level.toFixed(2)} (dernière clôture ${close.toFixed(2)}).`,
      };
    }
    const pullbackLow = pullbackLowSinceTouch ?? num(last.low);
    const stop = pullbackLow - buffer;
    return emit('BUY', PLAN_STATES.SIGNAL_BUY_SCALP,
      buildLevels({ direction: 'BUY', entry: close, stop, target: zones.resistance }),
      `Support ${zones.support.toFixed(2)} tenu, clôture M5 ${close.toFixed(2)} au-dessus du niveau de reprise ${level.toFixed(2)}, stop sous le pullback ${fr(pullbackLow)}.`,
      { level });
  }

  if (touchedResistance) {
    const level = repriseDown === null ? zones.resistance : repriseDown;
    if (close >= level) {
      return {
        ...base,
        phase: 'REPRISE',
        direction: 'SELL',
        label: PLAN_STATES.REPRISE,
        level,
        reason: `${zones.aboveResistance ? 'Prix au-dessus de la résistance' : 'Résistance touchée'} : il faut une clôture M5 sous ${level.toFixed(2)} (dernière clôture ${close.toFixed(2)}).`,
      };
    }
    const pullbackHigh = pullbackHighSinceTouch === null ? num(last.high) : -pullbackHighSinceTouch;
    const stop = pullbackHigh + buffer;
    return emit('SELL', PLAN_STATES.SIGNAL_SELL_SCALP,
      buildLevels({ direction: 'SELL', entry: close, stop, target: zones.support }),
      `Résistance ${zones.resistance.toFixed(2)} tenue, clôture M5 ${close.toFixed(2)} sous le niveau de reprise ${level.toFixed(2)}, stop au-dessus du pullback ${fr(pullbackHigh)}.`,
      { level });
  }

  return {
    ...base,
    phase: 'ATTENTE_ZONE',
    reason: nearSupport
      ? `Prix près du support ${zones.support.toFixed(2)} : attendre une clôture de reprise.`
      : `Prix près de la résistance ${zones.resistance.toFixed(2)} : attendre une clôture de rejet.`,
  };
  }
/** Biais H1 par fractales, même logique que le module Pullback + Rejet. */
export function h1Bias(h1, fractal = PLAN_DEFAULTS.fractal) {
  const candles = (h1 || []).filter((c) => num(c.high) !== null && num(c.low) !== null);
  if (candles.length < 2 * fractal + 3) return 'RANGE';
  const highs = [];
  const lows = [];
  for (let i = candles.length - 1 - fractal; i >= fractal && (highs.length < 2 || lows.length < 2); i--) {
    const h = num(candles[i].high);
    const l = num(candles[i].low);
    let isHigh = true;
    let isLow = true;
    for (let d = 1; d <= fractal; d++) {
      if (num(candles[i - d].high) >= h || num(candles[i + d].high) >= h) isHigh = false;
      if (num(candles[i - d].low) <= l || num(candles[i + d].low) <= l) isLow = false;
    }
    if (isHigh) highs.push(h);
    if (isLow) lows.push(l);
  }
  if (highs.length < 2 || lows.length < 2) return 'RANGE';
  const up = highs[0] > highs[1] && lows[0] > lows[1];
  const down = highs[0] < highs[1] && lows[0] < lows[1];
  return up ? 'BUY' : down ? 'SELL' : 'RANGE';
}

export function averageRange(candles) {
  const ranges = (candles || [])
    .map((c) => num(c.high) - num(c.low))
    .filter((v) => Number.isFinite(v) && v > 0);
  if (!ranges.length) return 0;
  return ranges.reduce((a, b) => a + b, 0) / ranges.length;
}

/** Plan complet : entrée de référence, SL, TP1 = 1 R, TP2 = zone opposée. */
export function buildLevels({ direction, entry, stop, target }) {
  const e = num(entry);
  const st = num(stop);
  const t = num(target);
  const signe = direction === 'BUY' ? 1 : -1;
  const risk = e !== null && st !== null ? Math.abs(e - st) : null;
  const distance = e !== null && t !== null ? Math.abs(t - e) : null;
  const bonSens = e !== null && t !== null ? (direction === 'BUY' ? t > e : t < e) : false;
  /* TP1 = 1 R. Il doit rester avant la zone opposee, sinon le trade ne paye pas. */
  const profitable = Boolean(risk > 0 && distance > risk && bonSens);
  return {
    entry: e,
    stopLoss: st,
    tp1: risk ? e + signe * risk : null,
    tp2: t,
    risk,
    tp1R: risk > 0 ? 1 : null,
    tp2R: risk > 0 && distance !== null ? distance / risk : null,
    profitable,
    invalidation: direction === 'BUY'
      ? `Annulé si clôture M5 < ${fr(st)}`
      : `Annulé si clôture M5 > ${fr(st)}`,
  };
}

/**
 * Suivi d'un plan déjà validé : il reste affiché jusqu'à invalidation
 * (clôture au-delà de l'invalidation) ou expiration (trop de bougies).
 */
export function advancePlan(plan, closedM5, opt = PLAN_DEFAULTS) {
  if (!plan || !plan.levels) return plan;
  const max = num(opt.maxCandles ?? plan.maxCandles) ?? PLAN_DEFAULTS.prCandles;
  /* La bougie qui ouvre a l'heure de validation est la premiere du plan. */
  const candles = (closedM5 || []).filter((c) => candleEpoch(c) >= (plan.validatedAt || 0));
  const last = candles.at(-1);
  if (last) {
    const close = candleClose(last);
    const invalid = plan.direction === 'BUY'
      ? close < plan.levels.stopLoss
      : close > plan.levels.stopLoss;
    if (invalid) {
      return { ...plan, phase: 'INVALIDE', label: PLAN_STATES.INVALIDE, remaining: 0, reason: `Clôture ${fr(close)} au-delà du stop ${fr(plan.levels.stopLoss)}.` };
    }
  }
  if (candles.length >= max) {
    return { ...plan, phase: 'EXPIRE', label: PLAN_STATES.EXPIRE, remaining: 0, reason: `${candles.length} bougies M5 écoulées sans exécution (limite ${max}).` };
  }
  return { ...plan, remaining: max - candles.length };
}

/** Risque réel d'un lot saisi à la main, avec l'avertissement des 10 %. */
export function manualLotRisk({ lots, stopUsd, contractSize = 1, capital = 200, accountType = 'cent', maxPct = PLAN_DEFAULTS.maxRiskPct }) {
  const volume = Number(lots);
  const stop = Number(stopUsd);
  const contrat = Number(contractSize) > 0 ? Number(contractSize) : accountType === 'cent' ? 1 : 100;
  const capitalDisplay = Number(capital) || 0;
  const capitalReal = accountType === 'cent' ? capitalDisplay / 100 : capitalDisplay;
  if (!(volume > 0) || !(stop > 0) || !(capitalReal > 0)) {
    return { valid: false, riskReal: null, riskPct: null, tooBig: false, message: 'Lot ou stop invalide.' };
  }
  const riskReal = volume * stop * contrat;
  const riskPct = (riskReal / capitalReal) * 100;
  const tooBig = riskPct > maxPct;
  return {
    valid: true,
    contractSize: contrat,
    capitalReal,
    riskReal,
    riskPct,
    tooBig,
    message: tooBig
      ? `LOT TROP GROS : ${fr(volume)} lot risque ${fr(riskReal)} $, soit ${fr(riskPct, 0)} % du capital réel (maximum ${maxPct} %).`
      : `${fr(volume)} lot risque ${fr(riskReal)} $, soit ${fr(riskPct, 1)} % du capital réel.`,
  };
}

/** Ligne de calcul affichable : risque réel ÷ (stop × taille du contrat). */
export function lotCalculation({ lots, stopUsd, contractSize, capital, accountType = 'cent', riskPct = 10 }) {
  const contrat = Number(contractSize) > 0 ? Number(contractSize) : accountType === 'cent' ? 1 : 100;
  const capitalDisplay = Number(capital) || 0;
  const budgetDisplay = (capitalDisplay * Number(riskPct)) / 100;
  const budgetReal = accountType === 'cent' ? budgetDisplay / 100 : budgetDisplay;
  const stop = Number(stopUsd);
  return {
    contractSize: contrat,
    budgetDisplay,
    budgetReal,
    stopUsd: stop,
    text: `${Number.isFinite(stop) && stop > 0
      ? `${fr(budgetReal)} $ ÷ (${fr(stop)} $ × ${contrat} once${contrat > 1 ? 's' : ''}) = ${fr(budgetReal / (stop * contrat), 3)} lot`
      : '—'}${accountType === 'cent' ? ` · budget ${fr(budgetDisplay)} cent = ${fr(budgetReal)} $ réel` : ''}`,
  };
}
