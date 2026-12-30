/**
 * Module indépendant « EMA AVALEMENT » — XAUUSD, H1 tendance, M15 exécution.
 *
 * Aucun lien avec les autres moteurs : ce fichier ne touche ni au Trend
 * Pullback, ni au Pullback + Rejet, ni à leurs seuils, ni au calcul du lot.
 * Il ne lit que des bougies H1 et M15 **clôturées** et rend un état à afficher.
 *
 * Quatre conditions, toutes obligatoires :
 *   1. Tendance H1   : clôture H1 au-dessus (BUY) ou sous (SELL) l'EMA50 H1,
 *                      pente de l'EMA50 dans le sens de la tendance.
 *   2. Pullback M15  : contact avec l'EMA20 M15 sur une des 5 bougies M15 qui
 *                      précèdent la bougie d'avalement, tolérance 0,15 × ATR14
 *                      M15 ; la bougie d'avalement clôture du bon côté de
 *                      l'EMA50 M15.
 *   3. Avalement M15 : bougie haussière (BUY) ou baissière (SELL) dont le corps
 *                      englobe le corps de la bougie précédente, elle-même de
 *                      sens opposé.
 *   4. Filtre range/session : séance 11:00–19:00 EAT, |EMA20 − EMA50| M15
 *                      > 0,25 × ATR14 M15 (marché qui respire) et ATR14 M15
 *                      >= 0,6 $ (pas de marché mort).
 *
 * Ensuite, refus (jamais un signal) : bande de risque, quota du jour, pause
 * après SL, doublon de bougie M15.
 *
 * Plan : entrée à la clôture de la bougie d'avalement, stop = swingLow/swingHigh
 * des 5 bougies du pullback ∓ 0,3 × ATR14 M15, TP à 2 R, stop ramené à l'entrée
 * à 1 R.
 *
 * Résolution en R : TP +2 R, SL −1 R, breakeven 0 R. Aucune expiration.
 * Pire cas intra-bougie : le stop est testé avant le TP et avant le breakeven.
 *
 * Module pur : aucun DOM, aucun stockage, aucune écriture de journal.
 */

import { proLot } from './lot_pro.js';

export const EA_DEFAULTS = {
  tfH1: 3600,
  tfM15: 900,
  emaH1: 50,
  emaM15: 20,
  emaM15Ref: 50,
  atrPeriod: 14,
  atrMin: 0.6,
  slopeLookback: 5,
  pullbackLookback: 5,
  pullbackTolAtr: 0.15,
  pullbackMaxAtr: 0.5,
  rangeAtrRatio: 0.25,
  stopBufferAtr: 0.3,
  minH1: 60,
  minM15: 60,
  tpR: 2,
  beR: 1,
  riskMinUsd: 1.2,
  riskMaxUsd: 5,
  sessionStartMin: 11 * 60,
  sessionEndMin: 19 * 60,
  maxPerDay: 2,
  cooldownMin: 45,
  lotDefaut: 0.01,
};

/** Libellé unique du module : le motif est décrit, jamais présenté comme validé. */
export const EA_LABEL = 'CONDITIONS RÉUNIES · NON VALIDÉ';

export const EA_STATES = {
  DONNEES: 'DONNÉES INSUFFISANTES',
  HORS_SESSION: 'HORS SÉANCE 11:00–19:00 EAT',
  RANGE: 'RANGE M15 - EMA20/EMA50 TROP PROCHES',
  TENDANCE: 'EN ATTENTE - TENDANCE H1',
  PULLBACK: 'EN ATTENTE - PULLBACK EMA20 M15',
  AVALEMENT: 'EN ATTENTE - AVALEMENT M15',
  RISQUE: 'REFUS - RISQUE HORS BANDE',
  COOLDOWN: 'PAUSE APRÈS SL (45 MIN)',
  QUOTA: '2 SIGNAUX DÉJÀ PRIS AUJOURD’HUI',
  OUVERT: 'SIGNAL DÉJÀ OUVERT',
  DOUBLON: 'BOUGIE M15 DÉJÀ ENREGISTRÉE',
  SIGNAL: 'SIGNAL',
};

export const EA_CONDITIONS = [
  { key: 'Tendance H1', short: 'Tendance H1 EMA50' },
  { key: 'Pullback M15', short: 'Pullback EMA20 M15' },
  { key: 'Avalement M15', short: 'Avalement M15' },
  { key: 'Filtre range/session', short: 'Filtre range/session' },
];

const num = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const fr = (v, digits = 2) => (num(v) === null ? '—' : Number(v).toFixed(digits).replace('.', ','));
const frL = (v) => (num(v) === null ? '—' : String(Number(v)).replace('.', ','));

const epoch = (c) => num(c && (c.epochSeconds ?? c.t));
const open = (c) => num(c && (c.open ?? c.o));
const high = (c) => num(c && (c.high ?? c.h));
const low = (c) => num(c && (c.low ?? c.l));
const close = (c) => num(c && (c.close ?? c.c));

/* ------------------------------------------------------------- séance EAT */

const EAT_TZ = 'Indian/Antananarivo';
let eatFormatter = null;

/** Heure de Antananarivo (UTC+3, sans heure d'été) pour un instant donné. */
export function eatClock(epochSeconds) {
  if (!eatFormatter) {
    eatFormatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: EAT_TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
    });
  }
  const parts = eatFormatter.formatToParts(new Date(epochSeconds * 1000));
  const lire = (type) => parts.find((part) => part.type === type)?.value;
  const hour = Number(lire('hour')) % 24;
  const minute = Number(lire('minute'));
  const weekday = lire('weekday');
  return { weekday, hour, minute, minutes: hour * 60 + minute, weekEnd: weekday === 'Sat' || weekday === 'Sun' };
}

/** Journée EAT, clé de quota (« 2026-12-29 »). */
export function eatDayKey(epochSeconds) {
  const date = new Date((epochSeconds + 3 * 3600) * 1000);
  return date.toISOString().slice(0, 10);
}

export function eatLabel(epochSeconds) {
  const clock = eatClock(epochSeconds);
  return `${String(clock.hour).padStart(2, '0')}:${String(clock.minute).padStart(2, '0')} EAT`;
}

/** Séance 11:00–19:00 EAT, du lundi au vendredi. */
export function inEaSession(epochSeconds, opt = EA_DEFAULTS) {
  const clock = eatClock(epochSeconds);
  const ok = !clock.weekEnd && clock.minutes >= opt.sessionStartMin && clock.minutes < opt.sessionEndMin;
  return { ok, clock, label: `${ok ? 'séance' : 'hors séance'} · ${eatLabel(epochSeconds)}` };
}

/* ------------------------------------------------------------- indicateurs */

export function emaSeries(candles, period) {
  const p = Math.max(1, Math.round(Number(period) || 1));
  const k = 2 / (p + 1);
  const out = [];
  let prev = null;
  for (let i = 0; i < candles.length; i += 1) {
    const c = close(candles[i]);
    if (c === null) continue;
    prev = prev === null ? c : c * k + prev * (1 - k);
    out.push({ index: i, value: prev });
  }
  return out;
}

export function atrSeries(candles, period = EA_DEFAULTS.atrPeriod) {
  const p = Math.max(1, Math.round(Number(period) || 1));
  const out = [];
  let prev = null;
  for (let i = 1; i < candles.length; i += 1) {
    const h = high(candles[i]);
    const l = low(candles[i]);
    const pc = close(candles[i - 1]);
    if (h === null || l === null || pc === null) continue;
    const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    prev = prev === null ? tr : (prev * (p - 1) + tr) / p;
    out.push({ index: i, value: prev });
  }
  return out;
}

const lastValue = (series) => (series.length ? series[series.length - 1] : null);

/** Bougies strictement clôturées à `nowSec`. */
export function closedCandles(candles, tf, nowSec) {
  return (candles || []).filter((c) => {
    const debut = epoch(c);
    return debut !== null && debut + tf <= nowSec;
  });
}

/**
 * Les N bougies M15 qui précèdent la bougie d'avalement. Le pullback et le stop
 * lisent exactement la même fenêtre : c'est la définition du « swing du pullback ».
 */
export function pullbackWindow(closedM15, opt = EA_DEFAULTS) {
  const total = (closedM15 || []).length;
  const taille = Math.max(1, Math.round(Number(opt.pullbackLookback) || 1));
  if (total < taille + 1) return [];
  return closedM15.slice(total - 1 - taille, total - 1);
}

/* ------------------------------------------------------------------ règles */

/** Condition 1 — tendance H1 : clôture face à l'EMA50 H1, pente dans le sens. */
export function h1Trend(closedH1, opt = EA_DEFAULTS) {
  const serie = emaSeries(closedH1, opt.emaH1);
  const ema = lastValue(serie);
  const derniere = closedH1[closedH1.length - 1] || null;
  const cl = derniere ? close(derniere) : null;
  if (!ema || cl === null) {
    return { ok: false, direction: null, ema50: null, close: cl, slope: null, slopeOk: false, text: 'EMA50 H1 indisponible.' };
  }
  const direction = cl > ema.value ? 'BUY' : cl < ema.value ? 'SELL' : null;
  const avant = serie[Math.max(0, ema.index - opt.slopeLookback)] || null;
  const slope = avant && avant.value ? (ema.value - avant.value) / avant.value : null;
  const slopeOk = direction === 'BUY' ? slope > 0 : direction === 'SELL' ? slope < 0 : false;
  const text = direction
    ? `clôture H1 ${direction === 'BUY' ? 'au-dessus de' : 'sous'} l'EMA50 (${fr(ema.value)}), pente ${slopeOk ? 'dans le sens' : 'plate'}`
    : `clôture H1 sur l'EMA50 (${fr(ema.value)}) : pas de tendance`;
  return { ok: Boolean(direction), direction, ema50: ema.value, close: cl, slope, slopeOk, text };
}

/**
 * Condition 2 — pullback : contact avec l'EMA20 M15 sur une des 5 bougies qui
 * précèdent l'avalement (tolérance 0,15 × ATR14 M15), puis clôture de la bougie
 * d'avalement du bon côté de l'EMA50 M15.
 */
export function pullbackEma20(closedM15, direction, opt = EA_DEFAULTS) {
  const serie20 = emaSeries(closedM15, opt.emaM15);
  const serie50 = emaSeries(closedM15, opt.emaM15Ref);
  const atr = lastValue(atrSeries(closedM15, opt.atrPeriod));
  const fenetre = pullbackWindow(closedM15, opt);
  const derniere = closedM15[closedM15.length - 1] || null;
  const ema20Fin = lastValue(serie20);
  const ema50Fin = lastValue(serie50);
  const vide = {
    ok: false,
    ema20: ema20Fin ? ema20Fin.value : null,
    ema50: ema50Fin ? ema50Fin.value : null,
    tolerance: null,
    plafond: null,
    contact: null,
    touched: false,
    reclaimed: false,
    window: fenetre.length,
    text: 'EMA20/EMA50 M15 indisponibles.',
  };
  if (!direction || !derniere || !atr || !fenetre.length) return vide;

  const valeurs20 = new Map(serie20.map((point) => [point.index, point.value]));
  const valeurs50 = new Map(serie50.map((point) => [point.index, point.value]));
  const tolerance = opt.pullbackTolAtr * atr.value;
  const plafond = opt.pullbackMaxAtr * atr.value;
  const achete = direction === 'BUY';
  const debut = closedM15.length - fenetre.length - 1;

  let contact = null;
  for (let k = fenetre.length - 1; k >= 0; k -= 1) {
    const bougie = fenetre[k];
    const index = debut + k;
    const ema20 = valeurs20.get(index);
    if (ema20 === undefined) continue;
    const extreme = achete ? low(bougie) : high(bougie);
    if (extreme === null) continue;
    /* Distance signée : positive quand l'extrême dépasse l'EMA20, négative quand il
       s'en approche sans la toucher. Les deux côtés sont bornés : une mèche qui
       traverse l'EMA20 de plus de 0,5 ATR n'est pas un pullback. */
    const distance = achete ? ema20 - extreme : extreme - ema20;
    if (distance >= -tolerance && distance <= plafond) {
      contact = {
        index,
        at: epoch(bougie),
        ema20,
        ema50: valeurs50.get(index) ?? null,
        extreme,
        distance,
        close: close(bougie),
      };
      break;
    }
  }

  /* Le filtre EMA50 porte sur la bougie de contact, avec l'EMA50 de cette bougie. */
  const reclaimed = Boolean(contact)
    && Number.isFinite(contact.close)
    && Number.isFinite(contact.ema50)
    && (achete ? contact.close > contact.ema50 : contact.close < contact.ema50);
  const ok = Boolean(contact) && reclaimed;
  const cote = achete ? 'au-dessus' : 'sous';
  const text = !contact
    ? `pas de contact avec l'EMA20 M15 (${fr(ema20Fin && ema20Fin.value)}) sur les ${fenetre.length} bougies précédentes (écart attendu entre −${fr(tolerance)} $ et ${fr(plafond)} $)`
    : reclaimed
      ? `contact EMA20 M15 (${fr(contact.ema20)}) sur la bougie ${eatLabel(contact.at)} · clôture ${cote} son EMA50 M15 (${fr(contact.ema50)})`
      : `contact EMA20 M15 (${fr(contact.ema20)}) sur la bougie ${eatLabel(contact.at)} mais clôture du mauvais côté de son EMA50 M15 (${fr(contact.ema50)})`;
  return {
    ok,
    ema20: ema20Fin ? ema20Fin.value : null,
    ema50: ema50Fin ? ema50Fin.value : null,
    tolerance,
    plafond,
    contact,
    touched: Boolean(contact),
    reclaimed,
    window: fenetre.length,
    text,
  };
}

/** Condition 3 — avalement M15 : corps haussier/baissier qui englobe le précédent. */
export function engulfingM15(closedM15, direction) {
  const derniere = closedM15[closedM15.length - 1] || null;
  const precedente = closedM15[closedM15.length - 2] || null;
  if (!derniere || !precedente || !direction) {
    return { ok: false, text: 'Pas assez de bougies M15 clôturées.' };
  }
  const [o1, c1, o2, c2] = [open(precedente), close(precedente), open(derniere), close(derniere)];
  if ([o1, c1, o2, c2].some((v) => v === null)) return { ok: false, text: 'Bougies M15 incomplètes.' };
  const achete = direction === 'BUY';
  const precedenteOpposee = achete ? c1 < o1 : c1 > o1;
  const derniereDansLeSens = achete ? c2 > o2 : c2 < o2;
  const corpsEnglobe = achete ? o2 <= c1 && c2 >= o1 : o2 >= c1 && c2 <= o1;
  const ok = precedenteOpposee && derniereDansLeSens && corpsEnglobe;
  const text = ok
    ? `avalement ${achete ? 'haussier' : 'baissier'} : ${fr(o2)}–${fr(c2)} englobe ${fr(o1)}–${fr(c1)}`
    : `pas d'avalement ${achete ? 'haussier' : 'baissier'} sur les deux dernières bougies`;
  return { ok, previous: { open: o1, close: c1 }, last: { open: o2, close: c2 }, text };
}

/**
 * Condition 4 — filtre range/session : séance EAT ouverte, écart EMA20/EMA50 M15
 * supérieur à 0,25 × ATR14 M15, et ATR14 M15 au moins 0,6 $.
 */
export function rangeSessionFilter(closedM15, at, opt = EA_DEFAULTS) {
  const session = inEaSession(at, opt);
  const atr = lastValue(atrSeries(closedM15, opt.atrPeriod));
  const ema20 = lastValue(emaSeries(closedM15, opt.emaM15));
  const ema50 = lastValue(emaSeries(closedM15, opt.emaM15Ref));
  const atrOk = Boolean(atr) && atr.value >= opt.atrMin;
  const ecart = ema20 && ema50 ? Math.abs(ema20.value - ema50.value) : null;
  const seuil = atr ? opt.rangeAtrRatio * atr.value : null;
  const rangeOk = ecart !== null && seuil !== null && ecart > seuil;
  const ok = session.ok && atrOk && rangeOk;
  const text = `${session.label} · écart EMA20/EMA50 ${fr(ecart)} $ ${rangeOk ? '>' : '≤'} ${fr(seuil)} $ · ATR M15 ${fr(atr ? atr.value : null)} ${atrOk ? '≥' : '<'} ${fr(opt.atrMin)} $`;
  return {
    ok,
    session,
    atr: atr ? atr.value : null,
    atrOk,
    ecart,
    seuil,
    rangeOk,
    ema20: ema20 ? ema20.value : null,
    ema50: ema50 ? ema50.value : null,
    text,
  };
}

/**
 * Plan : entrée à la clôture de l'avalement, stop au swingLow/swingHigh des 5
 * bougies du pullback ∓ 0,3 × ATR14 M15, TP à 2 R, stop à l'entrée à 1 R.
 */
export function eaPlan(closedM15, direction, opt = EA_DEFAULTS, atrValue = null) {
  const fenetre = pullbackWindow(closedM15, opt);
  const derniere = closedM15[closedM15.length - 1] || null;
  const atr = num(atrValue) ?? (lastValue(atrSeries(closedM15, opt.atrPeriod)) || {}).value ?? null;
  if (!derniere || !fenetre.length || !direction || atr === null) return null;
  const entree = close(derniere);
  const lows = fenetre.map((c) => low(c)).filter((v) => v !== null);
  const highs = fenetre.map((c) => high(c)).filter((v) => v !== null);
  if (entree === null || !lows.length || !highs.length) return null;

  const achete = direction === 'BUY';
  const swing = achete ? Math.min(...lows) : Math.max(...highs);
  const marge = opt.stopBufferAtr * atr;
  const stopLoss = achete ? swing - marge : swing + marge;
  if (achete ? !(stopLoss < entree) : !(stopLoss > entree)) return null;

  const distance = Math.abs(entree - stopLoss);
  const tp = achete ? entree + opt.tpR * distance : entree - opt.tpR * distance;
  const beTrigger = achete ? entree + opt.beR * distance : entree - opt.beR * distance;
  return {
    entry: entree,
    stopLoss,
    swing,
    marge,
    atr,
    tp,
    tpR: opt.tpR,
    beR: opt.beR,
    beTrigger,
    risk: distance,
    invalidation: achete ? `clôture M15 < ${fr(stopLoss)}` : `clôture M15 > ${fr(stopLoss)}`,
    breakeven: `à ${fr(opt.beR)} R → stop à l'entrée`,
  };
}

/* ------------------------------------------------------------------ évaluer */

/**
 * État complet du module. `journal` sert au quota du jour, à la pause après SL
 * et à l'anti-doublon par timestamp M15.
 */
export function evaluateEmaAvalement({
  h1 = [], m15 = [], nowSec = Math.floor(Date.now() / 1000), journal = [], settings = {},
} = {}) {
  const opt = { ...EA_DEFAULTS, ...(settings.emaAvalement || {}) };
  const closedH1 = closedCandles(h1, opt.tfH1, nowSec);
  const closedM15 = closedCandles(m15, opt.tfM15, nowSec);
  const derniereM15 = closedM15[closedM15.length - 1] || null;
  const at = derniereM15 ? epoch(derniereM15) + opt.tfM15 : nowSec;
  const trigger = derniereM15 ? epoch(derniereM15) : null;

  const base = {
    at: nowSec,
    engine: 'EMA_AVALEMENT',
    engineMode: 'EMA AVALEMENT',
    label: EA_LABEL,
    params: opt,
    trigger,
    candleAt: at,
    h1Count: closedH1.length,
    m15Count: closedM15.length,
    conditions: EA_CONDITIONS.map((c) => ({ ...c, ok: false, text: 'en attente' })),
    refus: [],
  };

  if (closedH1.length < opt.minH1 || closedM15.length < opt.minM15) {
    return {
      ...base,
      direction: null,
      directionLabel: 'PAS DE SIGNAL',
      state: EA_STATES.DONNEES,
      plan: null,
      riskUsd: null,
      lot: null,
      text: `Bougies insuffisantes : ${closedH1.length} H1, ${closedM15.length} M15.`,
      session: inEaSession(at, opt),
      quota: { used: 0, max: opt.maxPerDay },
      cooldown: { active: false, resteMin: 0 },
    };
  }

  const trend = h1Trend(closedH1, opt);
  const direction = trend.direction;
  const filter = rangeSessionFilter(closedM15, at, opt);
  const pullback = pullbackEma20(closedM15, direction, opt);
  const engulf = engulfingM15(closedM15, direction);
  const plan = direction ? eaPlan(closedM15, direction, opt, filter.atr) : null;
  const risque = plan ? plan.risk : null;

  base.conditions = [
    { ...EA_CONDITIONS[0], ok: trend.ok, text: trend.text },
    { ...EA_CONDITIONS[1], ok: pullback.ok, text: pullback.text },
    { ...EA_CONDITIONS[2], ok: engulf.ok, text: engulf.text },
    { ...EA_CONDITIONS[3], ok: filter.ok, text: filter.text },
  ];

  const conditionsOk = base.conditions.every((c) => c.ok);

  /* --- garde-fous du jour, affichés en permanence, refus seulement si motif */
  const jour = eatDayKey(at);
  const duJour = (journal || []).filter(
    (e) => e && e.engine === 'EMA_AVALEMENT' && e.at && eatDayKey(e.at) === jour,
  );
  const dernierSl = (journal || [])
    .filter((e) => e && e.engine === 'EMA_AVALEMENT' && Number(e.r) === -1 && (e.exitAt || e.at))
    .sort((a, b) => (b.exitAt || b.at) - (a.exitAt || a.at))[0];
  const depuisSl = dernierSl ? (at - (dernierSl.exitAt || dernierSl.at)) / 60 : Infinity;
  const cooldownActif = Boolean(dernierSl) && depuisSl < opt.cooldownMin;
  const doublon = Boolean(trigger) && (journal || []).some(
    (e) => e && e.engine === 'EMA_AVALEMENT' && Number(e.trigger) === Number(trigger),
  );
  /* Une entrée sans R est encore ouverte : un seul signal du module à la fois. */
  const enCours = (journal || []).find(
    (e) => e && e.engine === 'EMA_AVALEMENT' && (e.r === undefined || e.r === null),
  );

  const refus = [];
  if (conditionsOk) {
    if (enCours) {
      refus.push({ code: 'OUVERT', text: `Signal déjà ouvert · ${eatLabel(enCours.at)}` });
    }
    if (plan && (risque < opt.riskMinUsd || risque > opt.riskMaxUsd)) {
      refus.push({
        code: 'RISQUE',
        text: `RISQUE HORS BANDE · ${fr(risque)} $ (attendu ${fr(opt.riskMinUsd)}–${fr(opt.riskMaxUsd)} $)`,
      });
    }
    if (duJour.length >= opt.maxPerDay) {
      refus.push({ code: 'QUOTA', text: `${EA_STATES.QUOTA} (${duJour.length}/${opt.maxPerDay})` });
    }
    if (cooldownActif) {
      refus.push({
        code: 'COOLDOWN',
        text: `${EA_STATES.COOLDOWN} · ${Math.ceil(opt.cooldownMin - depuisSl)} min restantes`,
      });
    }
    if (doublon) refus.push({ code: 'DOUBLON', text: EA_STATES.DOUBLON });
  }

  const signalOk = conditionsOk && refus.length === 0;

  let state;
  if (!trend.ok) state = filter.session.ok ? EA_STATES.TENDANCE : EA_STATES.HORS_SESSION;
  else if (!pullback.ok) state = EA_STATES.PULLBACK;
  else if (!engulf.ok) state = EA_STATES.AVALEMENT;
  else if (!filter.ok) state = filter.session.ok ? EA_STATES.RANGE : EA_STATES.HORS_SESSION;
  else if (refus.length) state = refus[0].code === 'RISQUE' ? EA_STATES.RISQUE
    : refus[0].code === 'QUOTA' ? EA_STATES.QUOTA
        : refus[0].code === 'COOLDOWN' ? EA_STATES.COOLDOWN
        : refus[0].code === 'OUVERT' ? EA_STATES.OUVERT : EA_STATES.DOUBLON;
  else state = EA_STATES.SIGNAL;

  const lot = plan
    ? proLotEa({
      capital: settings.capital,
      accountType: settings.accountType,
      riskPct: settings.riskPct,
      entry: plan.entry,
      stop: plan.stopLoss,
    })
    : null;

  return {
    ...base,
    direction: signalOk ? direction : null,
    directionLabel: signalOk ? `${direction} · ${EA_LABEL}` : 'PAS DE SIGNAL',
    tendanceDirection: direction,
    state,
    signalOk,
    conditionsOk,
    trend,
    pullback,
    engulf,
    filter,
    session: filter.session,
    atrM15: filter.atr,
    plan,
    riskUsd: risque,
    lot,
    refus,
    veto: refus[0] || null,
    quota: { used: duJour.length, max: opt.maxPerDay },
    cooldown: { active: cooldownActif, resteMin: cooldownActif ? Math.ceil(opt.cooldownMin - depuisSl) : 0 },
    key: trigger ? `EA|${direction}|${trigger}` : null,
    text: signalOk ? `${direction} · ${EA_LABEL}` : state,
  };
}

/* -------------------------------------------------------------------- lot */

/** Lot Cent/Standard : le calcul existant est réutilisé tel quel. */
function proLotEa({ capital, accountType, riskPct, entry, stop }) {
  const resultat = proLot({ capital, accountType, riskPct, entry, stop });
  return { ...resultat, riskUsd: resultat.riskRealUsd };
}

/* --------------------------------------------------------------- résolution */

/**
 * Résolution en R sur les bougies M15 clôturées après l'entrée.
 *
 * Pire cas intra-bougie : le stop est testé en premier, donc une bougie qui
 * touche le stop et le TP donne −1 R (0 R si le breakeven était déjà armé sur
 * une bougie précédente). Une bougie qui touche 1 R puis revient à l'entrée
 * donne 0 R. Le TP reste prioritaire sur le breakeven de la même bougie :
 * toute bougie qui atteint 2 R a forcément traversé 1 R, sinon le TP serait
 * inatteignable. Aucune expiration : une position non résolue reste ouverte.
 */
export function resolveEmaAvalement(entry, closedM15 = [], opt = EA_DEFAULTS) {
  if (!entry || !entry.plan || !entry.direction) return null;
  const achete = entry.direction === 'BUY';
  const debut = Number(entry.trigger);
  const apres = (closedM15 || [])
    .filter((c) => epoch(c) !== null && epoch(c) > debut)
    .sort((a, b) => epoch(a) - epoch(b));
  if (!apres.length) return null;

  let stop = entry.plan.stopLoss;
  const cible = entry.plan.tp;
  const be = entry.plan.beTrigger;
  let arme = false;

  for (const c of apres) {
    const h = high(c);
    const l = low(c);
    if (h === null || l === null) continue;
    if (achete ? l <= stop : h >= stop) {
      return { r: arme ? 0 : -1, exitAt: epoch(c) + opt.tfM15, issue: arme ? 'breakeven' : 'stop' };
    }
    if (achete ? h >= cible : l <= cible) {
      return { r: opt.tpR, exitAt: epoch(c) + opt.tfM15, issue: 'tp' };
    }
    if (!arme && (achete ? h >= be : l <= be)) {
      arme = true;
      stop = entry.plan.entry;
      if (achete ? l <= stop : h >= stop) {
        return { r: 0, exitAt: epoch(c) + opt.tfM15, issue: 'breakeven' };
      }
    }
  }
  return null;
}

/** Objet prêt pour le journal de l'app. Jamais créé sans un signal 4/4. */
export function eaJournalEntry(signal, nowSec) {
  if (!signal || !signal.signalOk || !signal.plan) return null;
  const plan = signal.plan;
  const lot = signal.lot || null;
  return {
    id: signal.key,
    engine: 'EMA_AVALEMENT',
    engineMode: 'EMA AVALEMENT',
    mode: 'CONDITIONS RÉUNIES',
    direction: signal.direction,
    at: nowSec,
    trigger: signal.trigger,
    state: signal.state,
    score: null,
    entry: plan.entry,
    stop: plan.stopLoss,
    tp1: plan.tp,
    tp2: null,
    tp3: null,
    tpR: plan.tpR,
    beR: plan.beR,
    beTrigger: plan.beTrigger,
    /* riskUsd : risque réel du lot, comme les autres lignes du journal.
       stopUsd : distance entrée-stop, la valeur de la bande 1,2–5 $. */
    riskUsd: lot ? lot.riskRealUsd : null,
    stopUsd: plan.risk,
    lot: lot ? lot.lot : null,
    riskPct: lot ? lot.realRiskPct : null,
    capital: null,
    accountType: null,
    atr: signal.atrM15,
    spread: null,
    alertEligible: false,
    alertRejectReason: 'module EMA Avalement : non validé',
  };
}

/** Paramètres lisibles pour la carte (une ligne par réglage de la spec). */
export function eaParamsRows(opt = EA_DEFAULTS) {
  return [
    ['EMA tendance H1', `EMA${opt.emaH1}`],
    ['Pullback', `EMA${opt.emaM15} · ${opt.pullbackLookback} bougies · −${frL(opt.pullbackTolAtr)}→${frL(opt.pullbackMaxAtr)} ATR`],
    ['Avalement', 'corps M15'],
    ['Filtre range', `|EMA${opt.emaM15}−EMA${opt.emaM15Ref}| > ${frL(opt.rangeAtrRatio)} ATR`],
    ['Séance', `${Math.floor(opt.sessionStartMin / 60)}:00–${Math.floor(opt.sessionEndMin / 60)}:00 EAT`],
    ['ATR M15 mini', `${frL(opt.atrMin)} $`],
    ['Stop', `swing ${opt.pullbackLookback} bougies ± ${frL(opt.stopBufferAtr)} ATR`],
    ['TP', `${frL(opt.tpR)} R`],
    ['Breakeven', `${frL(opt.beR)} R`],
    ['Bande de risque', `${frL(opt.riskMinUsd)}–${frL(opt.riskMaxUsd)} $`],
    ['Max par jour', `${opt.maxPerDay}`],
    ['Pause après SL', `${opt.cooldownMin} min`],
  ];
}
