/**
 * Décision d'alerte du robot 24/7.
 *
 * Le robot et l'application partagent le même moteur : trend_pullback.js.
 * Aucune alerte ne peut partir d'un moteur, d'un seuil ou d'un veto différents
 * de ceux de la carte affichée.
 */

  import { evaluateTrendPullback, TP_DEFAULTS, TP_MINIMUMS } from '../GoldSniperPro_Web/js/trend_pullback.js';
import { nyDayKey } from '../GoldSniperPro_Web/js/session.js';

  /** Bougies minimales pour que le moteur ait un H4/H1 complet (EMA200 H4). */
  export const REQUIRED_CANDLES = { h4: 210, h1: 210, m15: 60, m5: 210 };

  export function marketReady(market) {
    if (!market || !market.quote) return false;
    return Object.entries(REQUIRED_CANDLES)
      .every(([key, need]) => Array.isArray(market[key]) && market[key].length >= need);
  }

  /** Une décision : le même appel que la carte, avec les mêmes réglages. */
  export function decidePush({
    market,
    now,
    settings = {},
    signalsToday = 0,
    dailyLossReached = false,
    news = { known: true, blackout: false, text: '' },
  }) {
    const tp = evaluateTrendPullback({
      h4: market.h4,
      h1: market.h1,
      m15: market.m15,
      m5: market.m5,
      nowSec: now,
      price: market.quote.price,
      spread: market.quote.spread,
      settings,
      signalsToday,
      dailyLossReached,
      newsKnown: news.known !== false,
      newsBlackout: Boolean(news.blackout),
      newsText: news.text || '',
    });

    const blocsOk = !tp.insuffisants.length;
    const ok = Boolean(tp.direction && tp.plan && !tp.veto && blocsOk);
    let reason = null;
    if (!ok) {
      if (tp.veto) reason = tp.veto.code;
      else if (tp.insuffisants.length) {
        reason = `BLOC INSUFFISANT · ${tp.insuffisants
          .map((b) => `${b.key} ${b.points}/${b.maxPoints}`).join(' · ')}`;
      } else reason = tp.state;
    }
    return { tp, ok, reason };
  }

  const nombre = (value) => (value == null ? '—' : value.toFixed(2).replace('.', ','));

  /** Message poussé : mêmes niveaux que la carte, jamais d'autre moteur. */
  export function pushPayload(tp) {
    const plan = tp.plan;
    return JSON.stringify({
      title: `XAUUSD ${tp.direction} · Trend Pullback`,
      body:
        `Entrée ${nombre(plan.entry)} · SL ${nombre(plan.stopLoss)} · ` +
        `TP1 ${nombre(plan.tp1)} (1 R) · TP2 ${nombre(plan.tp2)} (${nombre(plan.tp2R)} R) · ` +
        `score ${tp.scoreTotal}/100`,
      tag: `gsp-tp-${tp.direction}`,
      url: './',
      /* Même signal que la carte : l'app le verse dans l'historique des confirmés
         à la réouverture. Sans ces champs, la notification reste seule. */
      signal: {
        direction: tp.direction,
        score: tp.scoreTotal,
        entry: plan.entry,
        stop: plan.stopLoss,
        tp1: plan.tp1,
        tp2: plan.tp2,
        at: Number(tp.at) || Math.floor(Date.now() / 1000),
        zones: tp.zones ? { support: tp.zones.support, resistance: tp.zones.resistance } : null,
      },
    });
  }

  const arrondi = (value) => (Number.isFinite(Number(value)) ? Number(value).toFixed(2) : 'na');

  /**
   * Clé de déduplication : sens + zone M15 + heure de la bougie M15 close.
   * Deux passages dans la même bougie M15 produisent la même clé, donc un seul
   * push, même si un run annulé a fait perdre la mémoire entre-temps ;
   * la zone évite de rejouer une alerte si le suivi est perdu puis reconstruit.
   */
  export function pushKey(tp, market) {
    const bougies = market.m15 && market.m15.length ? market.m15 : market.m5;
    const last = bougies[bougies.length - 1];
    const bougie = last ? Number(last.epochSeconds) : 0;
    const zones = tp && tp.zones ? `z${arrondi(tp.zones.support)}-${arrondi(tp.zones.resistance)}` : 'zna';
    const heure = new Date(bougie * 1000).toISOString().slice(0, 16).replace(/[-:]/g, '');
    return `TP-${tp.direction}-${zones}-${heure}`;
  }

  /** Fuseau de référence du compteur quotidien, identique aux sessions du moteur. */
  export const DAY_TZ = 'America/New_York';

  /** Compteur du jour : remis à zéro au changement de date à New York. */
  export function dayState(state, nowSeconds) {
    const key = nyDayKey(nowSeconds);
    const jour = state && state.day;
    if (jour && jour.key === key && Array.isArray(jour.sent)) return jour;
    return { key, tz: DAY_TZ, sent: [] };
  }

  /**
   * Enregistre un push : refuse les doublons (même clé) et le troisième signal
   * du jour. Le plafond est celui du moteur, pas un réglage séparé.
   */
  export function registerPush(state, key, nowSeconds, maxPerDay = TP_DEFAULTS.maxSignalsPerDay) {
    const jour = dayState(state, nowSeconds);
    if (jour.sent.includes(key)) return { ok: false, reason: 'DOUBLON', day: jour };
    if (jour.sent.length >= maxPerDay) return { ok: false, reason: 'QUOTA', day: jour };
    return { ok: true, reason: null, day: { ...jour, sent: [...jour.sent, key] } };
  }

  /** Lundi 00:00 America/New_York : borne de la semaine du compteur R du robot. */
export function weekKey(nowSeconds) {
  const jour = nyDayKey(nowSeconds);
  const minuit = Date.parse(`${jour}T00:00:00Z`) / 1000;
  const jourSemaine = new Date(minuit * 1000).getUTCDay();
  const recul = (jourSemaine + 6) % 7;
  return new Date((minuit - recul * 86400) * 1000).toISOString().slice(0, 10);
}

/** Limites R du robot : les mêmes valeurs que la carte, comptées sur ses pushes. */
export const ROBOT_LIMITS = { day: -2, week: -5 };

const baremeR = (statut) => (statut === 'win' ? 1 : statut === 'loss' ? -1 : 0);

/**
 * Compteur R propre au robot : seuls ses propres push suivis comptent
 * (state.closed), jamais le journal du téléphone. Semaine à lundi 00:00 New York.
 */
export function robotR(state, nowSeconds) {
  const dayKey = nyDayKey(nowSeconds);
  const semaine = weekKey(nowSeconds);
  let dayR = 0;
  let weekR = 0;
  const closed = state && Array.isArray(state.closed) ? state.closed : [];
  for (const trade of closed) {
    const at = Number(trade && trade.at);
    if (!Number.isFinite(at) || at <= 0) continue;
    const r = baremeR(trade.status);
    if (weekKey(at) === semaine) weekR += r;
    if (nyDayKey(at) === dayKey) dayR += r;
  }
  return { dayR, weekR, dayKey, weekKey: semaine };
}

/** Limite atteinte : plus aucun push aujourd'hui / cette semaine. */
export function robotLimit(state, nowSeconds, limits = ROBOT_LIMITS) {
  const compteur = robotR(state, nowSeconds);
  if (compteur.dayR <= limits.day) {
    return {
      ...compteur,
      veto: 'LIMITE_JOUR_ROBOT',
      text: `LIMITE JOUR ROBOT — ${compteur.dayR} R aujourd'hui (plafond ${limits.day} R)`,
    };
  }
  if (compteur.weekR <= limits.week) {
    return {
      ...compteur,
      veto: 'LIMITE_SEMAINE_ROBOT',
      text: `LIMITE SEMAINE ROBOT — ${compteur.weekR} R cette semaine (plafond ${limits.week} R)`,
    };
  }
  return { ...compteur, veto: null, text: '' };
}

/** Position suivie par le robot : mêmes niveaux que le plan affiché. */
  export function trackedTrade(tp, market) {
    const last = market.m5[market.m5.length - 1];
    return {
      engine: 'TREND_PULLBACK',
      mode: 'Trend Pullback',
      direction: tp.direction,
      entry: tp.plan.entry,
      stop: tp.plan.stopLoss,
      tp1: tp.plan.tp1,
      tp2: tp.plan.tp2,
      cursor: last ? Number(last.epochSeconds) : 0,
      candles: 0,
      status: 'open',
    };
  }

  export { TP_MINIMUMS };
