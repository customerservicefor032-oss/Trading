/**
 * Moteur unique « OR MOMENTUM » — XAUUSD, M15 clôturé, tendance H1.
 *
 * Règles mesurées sur deux ans d'or (H1) puis soixante jours de M15, sans
 * information future : cassure des 3 dernières M15, ADX(14) > 22, tendance de
 * la dernière H1 clôturée, séance 08:00–17:00 UTC, stop 1,5 ATR, objectif
 * 3 ATR, expiration 24 bougies.
 *
 * Fichier pur : aucun DOM, aucun stockage, aucun réseau. L'app le nourrit en
 * bougies clôturées ; le robot et les tests s'en servent tels quels.
 */

export const OM_LABEL = 'OR MOMENTUM';

/* Deux unités de temps, mesurées séparément sur l'or.
   M15 : la référence tradée. Séance 04h–17h UTC, soit 07h–20h à Madagascar.
   M5  : observation seule, aucun envoi. Sans filtre serré le spread mange
   l'avantage (3,5 signaux par jour mais +0,06 R et −22 R de pire série) ; avec
   le filtre il tombe sous le M15 (1,9 signaux par jour, +0,13 R) et son gain
   vient presque d'un seul mois. Il informe, il ne déclenche rien. */
export const OM_UNITES = {
  M5: {
    step: 300,
    cassure: 5,
    adxMin: 28,
    slAtr: 2,
    tpAtr: 4,
    expireBars: 48,
    sessionDebut: 4,
    sessionFin: 17,
  },
  M15: {
    step: 900,
    cassure: 2,
    adxMin: 22,
    slAtr: 1.5,
    tpAtr: 3,
    expireBars: 24,
    sessionDebut: 4,
    sessionFin: 17,
  },
};

export const OM_DEFAULTS = {
  cassure: 3,
  adxMin: 22,
  emaH1: 200,
  slAtr: 1.5,
  tpAtr: 3,
  expireBars: 24,
  sessionDebut: 8,
  sessionFin: 17,
  stopMin: 2,
  stopMax: 25,
  atrMin: 1,
};

const H1 = 3600;

const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);
const round2 = (value) => (value === null ? null : Math.round(value * 100) / 100);

/** Bougies closes à `nowSec` : la bougie en formation n'est jamais lue. */
export function closedSeries(candles, step, nowSec) {
  return (candles || [])
    .filter((c) => c && num(c.epochSeconds) !== null && num(c.epochSeconds) + step <= nowSec)
    .sort((a, b) => a.epochSeconds - b.epochSeconds);
}

/** Moyenne mobile exponentielle, alignée sur l'entrée, `null` avant `period`. */
export function emaSeries(values, period) {
  const out = new Array(values.length).fill(null);
  if (!values.length || period < 1) return out;
  const k = 2 / (period + 1);
  let seed = 0;
  for (let i = 0; i < values.length; i += 1) {
    seed += values[i];
    if (i + 1 < period) continue;
    if (i + 1 === period) {
      out[i] = seed / period;
      continue;
    }
    out[i] = values[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

/** ATR de Wilder, aligné, `null` avant `period`. */
export function atrSeries(candles, period = 14) {
  const out = new Array(candles.length).fill(null);
  if (candles.length < 2) return out;
  const tr = candles.map((c, i) => (i === 0
    ? c.high - c.low
    : Math.max(c.high - c.low, Math.abs(c.high - candles[i - 1].close), Math.abs(c.low - candles[i - 1].close))));
  let somme = 0;
  for (let i = 0; i < candles.length; i += 1) {
    if (i < period) {
      somme += tr[i];
      if (i + 1 === period) out[i] = somme / period;
      continue;
    }
    out[i] = (out[i - 1] * (period - 1) + tr[i]) / period;
  }
  return out;
}

/** ADX de Wilder (14), aligné, `null` avant 2 × period. */
export function adxSeries(candles, period = 14) {
  const n = candles.length;
  const out = new Array(n).fill(null);
  if (n < period * 2) return out;
  const tr = new Array(n).fill(0);
  const plus = new Array(n).fill(0);
  const minus = new Array(n).fill(0);
  for (let i = 1; i < n; i += 1) {
    const haut = candles[i].high - candles[i - 1].high;
    const bas = candles[i - 1].low - candles[i].low;
    plus[i] = haut > bas && haut > 0 ? haut : 0;
    minus[i] = bas > haut && bas > 0 ? bas : 0;
    tr[i] = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close),
    );
  }
  let trS = 0;
  let plusS = 0;
  let minusS = 0;
  for (let i = 1; i <= period; i += 1) {
    trS += tr[i];
    plusS += plus[i];
    minusS += minus[i];
  }
  const dx = new Array(n).fill(null);
  for (let i = period; i < n; i += 1) {
    if (i > period) {
      trS = trS - trS / period + tr[i];
      plusS = plusS - plusS / period + plus[i];
      minusS = minusS - minusS / period + minus[i];
    }
    const diPlus = trS === 0 ? 0 : (100 * plusS) / trS;
    const diMinus = trS === 0 ? 0 : (100 * minusS) / trS;
    const somme = diPlus + diMinus;
    dx[i] = somme === 0 ? 0 : (100 * Math.abs(diPlus - diMinus)) / somme;
  }
  let adx = null;
  let compte = 0;
  let sommeDx = 0;
  for (let i = period; i < n; i += 1) {
    if (dx[i] === null) continue;
    if (adx === null) {
      sommeDx += dx[i];
      compte += 1;
      if (compte === period) adx = sommeDx / period;
      continue;
    }
    adx = (adx * (period - 1) + dx[i]) / period;
    out[i] = adx;
  }
  return out;
}

export function orMomentumKey(unite, direction, trigger) {
  if (!direction || trigger === null || trigger === undefined) return null;
  return `OM|${unite}|${direction}|${Number(trigger)}`;
}

const heureUtc = (epochSeconds) => new Date(Number(epochSeconds) * 1000).getUTCHours();

/**
 * Évalue la dernière M15 clôturée. Retourne toujours un objet : `direction` et
 * `plan` ne valent que si les cinq conditions sont réunies.
 */
export function evaluateOrMomentum({ unite = 'M15', bougies = [], m15, h1 = [], nowSec = 0, settings = {} } = {}) {
  const reglage = OM_UNITES[unite] || OM_UNITES.M15;
  const o = { ...OM_DEFAULTS, ...reglage, ...settings };
  const serie = bougies.length ? bougies : m15 || [];
  const closes = closedSeries(serie, reglage.step, nowSec);
  const heures = closedSeries(h1, H1, nowSec);
  const manque = (libelle) => ({
    unite,
    direction: null,
    conditionsOk: false,
    conditions: [],
    state: `DONNÉES · ${libelle}`,
    plan: null,
    trigger: null,
    atr: null,
    adx: null,
    score: 0,
  });

  if (closes.length < o.cassure + 2 || heures.length < o.emaH1 + 1) return manque('en attente du flux');

  const signal = closes[closes.length - 1];
  const precedentes = closes.slice(closes.length - 1 - o.cassure, closes.length - 1);
  const haut = Math.max(...precedentes.map((c) => c.high));
  const bas = Math.min(...precedentes.map((c) => c.low));

  const atr = atrSeries(closes, 14)[closes.length - 1];
  const adx = adxSeries(closes, 14)[closes.length - 1];
  const emaH1 = emaSeries(heures.map((c) => c.close), o.emaH1)[heures.length - 1];
  const h1Close = heures[heures.length - 1].close;

  const haussier = signal.close > haut;
  const baissier = signal.close < bas;
  const direction = haussier ? 'BUY' : baissier ? 'SELL' : null;

  const seanceOk = heureUtc(signal.epochSeconds) >= o.sessionDebut
    && heureUtc(signal.epochSeconds) < o.sessionFin;
  const tendanceOk = emaH1 === null
    ? false
    : direction === 'BUY'
      ? h1Close > emaH1
      : direction === 'SELL'
        ? h1Close < emaH1
        : false;
  const adxOk = adx !== null && adx > o.adxMin;
  const cassureOk = direction !== null;
  const stop = atr === null ? null : o.slAtr * atr;
  const risqueOk = atr !== null && atr > o.atrMin && stop >= o.stopMin && stop <= o.stopMax;

  const conditions = [
    { key: 'seance', label: `Séance ${String(o.sessionDebut).padStart(2, '0')}h–${o.sessionFin}h UTC`, ok: seanceOk },
    { key: 'tendance', label: `Tendance H1 ${direction === 'SELL' ? 'baissière' : 'haussière'} (EMA${o.emaH1})`, ok: tendanceOk },
    { key: 'adx', label: `ADX ${unite} > ${o.adxMin}`, ok: adxOk },
    { key: 'cassure', label: `Cassure des ${o.cassure} dernières ${unite}`, ok: cassureOk },
    { key: 'risque', label: `Stop ${o.slAtr} × ATR dans ${o.stopMin}–${o.stopMax} $`, ok: risqueOk },
  ];
  const score = conditions.filter((c) => c.ok).length;
  const conditionsOk = score === conditions.length;

  const plan = conditionsOk
    ? {
      direction,
      entry: round2(signal.close),
      stopLoss: round2(direction === 'BUY' ? signal.close - stop : signal.close + stop),
      tp: round2(direction === 'BUY' ? signal.close + o.tpAtr * atr : signal.close - o.tpAtr * atr),
      risk: round2(stop),
      tpR: round2(o.tpAtr / o.slAtr),
      atr: round2(atr),
      expireAt: Number(signal.epochSeconds) + o.expireBars * reglage.step,
      expireBars: o.expireBars,
    }
    : null;

  let state;
  if (conditionsOk) state = 'SIGNAL';
  else if (!seanceOk) state = 'HORS SÉANCE';
  else if (!cassureOk) state = 'PAS DE CASSURE';
  else {
    const manquantes = conditions.filter((c) => !c.ok).map((c) => c.key);
    state = `REFUS · ${manquantes.join(', ')}`;
  }

  return {
    unite,
    direction: conditionsOk ? direction : null,
    conditionsOk,
    conditions,
    state,
    plan,
    trigger: Number(signal.epochSeconds),
    atr: round2(atr),
    adx: adx === null ? null : Number(adx.toFixed(1)),
    score,
  };
}
