/* Historique des signaux confirmés, stats Pro et limites R.
   Module pur : aucune dépendance au DOM, exercé hors navigateur.
   Les niveaux (entrée, SL, TP) viennent du moteur Trend Pullback : rien n'est
   recalculé ni réinterprété ici. */

import { SESSIONS, nyDayKey, sessionOf } from './session.js';

export const CONFIRMED_MIN_SCORE = 75;
export const CONFIRMED_STATES = ['SIGNAL', 'SIGNAL FORT'];
export const CONFIRMED_EXPIRY = 6;
export const PRO_LIMITS = { day: -2, week: -5 };

/** Libellés des signaux enregistrés alors qu'une limite R est atteinte. */
export const LIMIT_TAGS = {
  LIMITE_JOUR: 'NON TRADABLE · LIMITE JOUR',
  LIMITE_SEMAINE: 'NON TRADABLE · LIMITE SEMAINE',
};

/** Seuil d'échantillon sous lequel les stats restent indicatives. */
export const CONFIRMED_SAMPLE = 50;

const num = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const arrondi = (v) => (num(v) === null ? null : Math.round(num(v) * 100) / 100);

/**
 * Clé de déduplication : même règle que le robot 24/7 — sens + zone M15 +
 * heure de validation. Une entrée sans zone (ancien journal) retombe sur son
 * prix d'entrée, ce qui la garde distincte sans la fusionner à tort.
 */
export function confirmedKey(entry) {
  if (!entry || !entry.direction) return null;
  const support = arrondi(entry.zones && entry.zones.support);
  const resistance = arrondi(entry.zones && entry.zones.resistance);
  const prix = arrondi(entry.entry);
  const zone = support !== null && resistance !== null
    ? `z${support}-${resistance}`
    : prix !== null ? `z${prix}` : 'zna';
  const heureSource = num(entry.trigger) ?? num(entry.at);
  const heure = heureSource === null
    ? 'x'
    : new Date(heureSource * 1000).toISOString().slice(0, 16).replace(/[-:]/g, '');
  return `TP-${entry.direction}-${zone}-${heure}`;
}

/** Signal confirmé : moteur unique, score ≥ 75, état SIGNAL, jamais rétrogradé. */
export function isConfirmed(entry) {
  if (!entry || entry.engine !== 'TREND_PULLBACK') return false;
  if (num(entry.score) === null || num(entry.score) < CONFIRMED_MIN_SCORE) return false;
  return CONFIRMED_STATES.includes(entry.state);
}

/** Ajoute un confirmé une seule fois : doublon refusé, non-confirmé refusé. */
export function addConfirmed(list, entry) {
  const base = Array.isArray(list) ? list : [];
  if (!isConfirmed(entry)) return { next: base, added: false, reason: 'NON_CONFIRME', key: null };
  const key = confirmedKey(entry);
  if (!key) return { next: base, added: false, reason: 'SANS_CLE', key: null };
  const deja = base.some((e) => e && (e.key === key || confirmedKey(e) === key));
  if (deja) return { next: base, added: false, reason: 'DOUBLON', key };
  return { next: [...base, { ...entry, key }], added: true, reason: null, key };
}

/**
 * Marque un confirmé comme non tradable quand la limite R est atteinte : le
 * signal est enregistré et suivi, seule l'exécution est bloquée.
 */
export function markNonTradable(entry, limite) {
  const tag = limite && limite.veto ? limite.veto : null;
  if (!tag || !LIMIT_TAGS[tag]) return { ...entry, nonTradable: null };
  return {
    ...entry,
    nonTradable: tag,
    nonTradableLabel: LIMIT_TAGS[tag],
    nonTradableText: limite.text || '',
  };
}

export function nonTradableLabel(entry) {
  return (entry && LIMIT_TAGS[entry.nonTradable]) || null;
}

/**
 * Résolution en R sur les bougies M5 clôturées, règles de la carte :
 * close au-delà du stop → -1 R, mèche au TP1 → +1 R, sinon expiration à 0 R.
 */
export function resolveConfirmed(entry, closedCandles, expiryCandles = CONFIRMED_EXPIRY) {
  if (!entry || !entry.direction) return null;
  const bougies = Array.isArray(closedCandles) ? closedCandles : [];
  const apres = bougies.filter((c) => num(c.epochSeconds) !== null && num(c.epochSeconds) > num(entry.trigger));
  for (let i = 0; i < apres.length; i += 1) {
    const c = apres[i];
    const sortie = num(c.epochSeconds) + 300;
    const stopTouche = entry.direction === 'BUY' ? num(c.close) < num(entry.stop) : num(c.close) > num(entry.stop);
    if (stopTouche) return { r: -1, exitAt: sortie, issue: 'stop' };
    const tp1Touche = entry.direction === 'BUY' ? num(c.high) >= num(entry.tp1) : num(c.low) <= num(entry.tp1);
    if (tp1Touche) return { r: 1, exitAt: sortie, issue: 'tp1' };
    if (i + 1 >= expiryCandles) return { r: 0, exitAt: sortie, issue: 'expire' };
  }
  return null;
}

export function resultLabel(entry) {
  if (!entry || entry.r === undefined || entry.r === null) return 'EN COURS';
  if (Number(entry.r) > 0) return 'TP1 +1R';
  if (Number(entry.r) < 0) return 'SL -1R';
  return 'EXPIRÉ 0R';
}

/** Historique affiché : confirmés seuls, du plus récent au plus ancien. */
export function confirmedHistory(entries) {
  return (Array.isArray(entries) ? entries : [])
    .filter(isConfirmed)
    .map((e) => ({ ...e, key: e.key || confirmedKey(e), resultLabel: resultLabel(e) }))
    .sort((a, b) => (num(b.at) || 0) - (num(a.at) || 0));
}

function sessionKey(epochSeconds) {
  const session = sessionOf(epochSeconds);
  if (session === SESSIONS.LONDRES) return 'londres';
  if (session === SESSIONS.NEWYORK) return 'newyork';
  return null;
}

function bloc(rows) {
  const resolus = rows.filter((e) => num(e.r) !== null);
  const totalR = resolus.reduce((sum, e) => sum + Number(e.r), 0);
  return {
    count: rows.length,
    resolved: resolus.length,
    wins: resolus.filter((e) => Number(e.r) > 0).length,
    losses: resolus.filter((e) => Number(e.r) < 0).length,
    expired: resolus.filter((e) => Number(e.r) === 0).length,
    totalR: Math.round(totalR * 100) / 100,
    expectancyR: resolus.length ? Math.round((totalR / resolus.length) * 100) / 100 : null,
  };
}

/** Stats Pro de l'historique confirmé (ordre chronologique pour les séries). */
export function confirmedStats(entries) {
  const rows = (Array.isArray(entries) ? entries : [])
    .filter(isConfirmed)
    .slice()
    .sort((a, b) => (num(a.at) || 0) - (num(b.at) || 0));
  const base = bloc(rows);
  const resolus = rows.filter((e) => num(e.r) !== null);
  const gains = resolus.filter((e) => Number(e.r) > 0).reduce((s, e) => s + Number(e.r), 0);
  const pertes = resolus.filter((e) => Number(e.r) < 0).reduce((s, e) => s + Number(e.r), 0);

  let cumul = 0;
  let sommet = 0;
  let drawdown = 0;
  let serie = 0;
  let pireSerie = 0;
  for (const e of resolus) {
    const r = Number(e.r);
    cumul += r;
    sommet = Math.max(sommet, cumul);
    drawdown = Math.max(drawdown, sommet - cumul);
    serie = r < 0 ? serie + 1 : 0;
    pireSerie = Math.max(pireSerie, serie);
  }

  const parSession = { londres: [], newyork: [] };
  for (const e of rows) {
    const cle = sessionKey(num(e.at));
    if (cle) parSession[cle].push(e);
  }

  return {
    ...base,
    nonTradable: rows.filter((e) => Boolean(e.nonTradable)).length,
    profitFactor: pertes < 0 ? Math.round((gains / Math.abs(pertes)) * 100) / 100 : null,
    maxDrawdownR: Math.round(drawdown * 100) / 100,
    worstLossStreak: pireSerie,
    sessions: { londres: bloc(parSession.londres), newyork: bloc(parSession.newyork) },
    enough: resolus.length >= CONFIRMED_SAMPLE,
  };
}

/** Lundi 00:00 New York, sous forme de clé stable (AAAA-MM-JJ). */
export function weekKey(epochSeconds) {
  const jour = nyDayKey(epochSeconds);
  const debut = Date.parse(`${jour}T00:00:00Z`) / 1000;
  const jourSemaine = new Date(debut * 1000).getUTCDay();
  const recul = (jourSemaine + 6) % 7;
  return new Date((debut - recul * 86400) * 1000).toISOString().slice(0, 10);
}

/** R cumulé du jour et de la semaine New York, sur les confirmés résolus. */
export function rByPeriod(entries, nowSeconds) {
  const jour = nyDayKey(nowSeconds);
  const semaine = weekKey(nowSeconds);
  let dayR = 0;
  let weekR = 0;
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!isConfirmed(e) || num(e.r) === null || num(e.at) === null) continue;
    if (weekKey(e.at) === semaine) weekR += Number(e.r);
    if (nyDayKey(e.at) === jour) dayR += Number(e.r);
  }
  return {
    dayR: Math.round(dayR * 100) / 100,
    weekR: Math.round(weekR * 100) / 100,
    dayKey: jour,
    weekKey: semaine,
  };
}

const fr = (v, digits = 2) => (num(v) === null ? '—' : Number(v).toFixed(digits).replace('.', ','));

/** Limites Pro : le jour prime sur la semaine quand les deux sont atteintes. */
export function proLimits({
  dayR = 0,
  weekR = 0,
  dayLimit = PRO_LIMITS.day,
  weekLimit = PRO_LIMITS.week,
} = {}) {
  const jour = num(dayLimit) ?? PRO_LIMITS.day;
  const semaine = num(weekLimit) ?? PRO_LIMITS.week;
  const jourAtteint = jour < 0 && Number(dayR) <= jour;
  const semaineAtteinte = semaine < 0 && Number(weekR) <= semaine;
  if (jourAtteint) {
    return {
      veto: 'LIMITE_JOUR',
      text: `LIMITE JOUR — ${fr(dayR)} R aujourd'hui (plafond ${fr(jour)} R)`,
      dayR,
      weekR,
      dayLimit: jour,
      weekLimit: semaine,
    };
  }
  if (semaineAtteinte) {
    return {
      veto: 'LIMITE_SEMAINE',
      text: `LIMITE SEMAINE — ${fr(weekR)} R cette semaine (plafond ${fr(semaine)} R)`,
      dayR,
      weekR,
      dayLimit: jour,
      weekLimit: semaine,
    };
  }
  return { veto: null, text: '', dayR, weekR, dayLimit: jour, weekLimit: semaine };
}

export const CHECKLIST_ITEMS = [
  { key: 'session', label: 'Session OK' },
  { key: 'spread', label: 'Spread OK' },
  { key: 'news', label: 'Pas de news proche' },
  { key: 'slTp', label: 'SL et TP posés dans MT5' },
  { key: 'risque', label: 'Risque accepté' },
  { key: 'revenge', label: 'Pas de revenge après perte' },
];

/**
 * La checklist encadre l'exécution : tout coché = PLAN PRÊT, sinon NE PAS ENTRER.
 * Une limite R atteinte force NE PAS ENTRER, même checklist complète.
 */
export function checklistState(checks = {}, { blocked = false } = {}) {
  const done = CHECKLIST_ITEMS.filter((item) => Boolean(checks[item.key]));
  const missing = CHECKLIST_ITEMS.filter((item) => !checks[item.key]).map((item) => item.label);
  const ready = !blocked && done.length === CHECKLIST_ITEMS.length;
  return {
    done: done.length,
    total: CHECKLIST_ITEMS.length,
    ready,
    blocked: Boolean(blocked),
    label: ready ? 'PLAN PRÊT' : 'NE PAS ENTRER',
    missing,
  };
}

const csvCell = (value) => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[";\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** Export du seul historique confirmé, une ligne par signal. */
export function confirmedCsv(entries) {
  const entete = ['date', 'sens', 'score', 'entree', 'sl', 'tp1', 'tp2', 'resultat_R'];
  const lignes = confirmedHistory(entries).map((e) => {
    const date = num(e.at) === null ? '' : new Date(Number(e.at) * 1000).toISOString().slice(0, 19);
    const resultat = num(e.r) === null ? 'en cours' : String(Number(e.r));
    return [date, e.direction || '', num(e.score) ?? '', arrondi(e.entry) ?? '', arrondi(e.stop) ?? '',
      arrondi(e.tp1) ?? '', arrondi(e.tp2) ?? '', resultat];
  });
  return [entete, ...lignes].map((ligne) => ligne.map(csvCell).join(';')).join('\n');
}

/** Signal reçu par push (robot 24/7), remis au format du journal local. */
export function fromPushSignal(signal, nowSeconds) {
  if (!signal || (signal.direction !== 'BUY' && signal.direction !== 'SELL')) return null;
  const score = num(signal.score);
  const entry = num(signal.entry);
  const stop = num(signal.stop);
  const tp1 = num(signal.tp1);
  if (score === null || score < CONFIRMED_MIN_SCORE || entry === null || stop === null || tp1 === null) return null;
  const at = num(signal.at) ?? num(nowSeconds);
  const trigger = num(signal.trigger) ?? (at === null ? null : Math.floor(at / 300) * 300 - 300);
  return {
    id: `TP|${signal.direction}|${trigger}`,
    at,
    trigger,
    mode: 'CONDITIONS RÉUNIES',
    engineMode: 'TREND PULLBACK',
    engine: 'TREND_PULLBACK',
    source: 'push',
    direction: signal.direction,
    state: 'SIGNAL',
    score,
    factors: [],
    entry,
    stop,
    tp1,
    tp2: num(signal.tp2),
    tp3: null,
    zones: signal.zones && num(signal.zones.support) !== null
      ? { support: num(signal.zones.support), resistance: num(signal.zones.resistance) }
      : null,
    alertEligible: true,
    alertRejectReason: null,
  };
}
