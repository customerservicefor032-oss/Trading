import { SESSIONS, nyLabel, sessionOf } from './session.js';

/**
 * Décision d'alerte et texte des notifications. Aucune dépendance au DOM ni au
 * réseau : ces fonctions se testent en dehors du navigateur.
 *
 * Règle unique : on n'alerte que sur un signal CONFIRMÉ, avec un plan complet,
 * en session New York, hors annonce économique. WAIT / ATTENDRE et les
 * configurations potentielles ne produisent jamais de notification.
 */
export function shouldAlert(snapshot, settings, { newsBlocked = false, dailyBlocked = false, slotsBlocked = false } = {}) {
  if (!snapshot) return false;
  if (snapshot.state !== 'CONFIRMÉ') return false;
  if (snapshot.direction !== 'BUY' && snapshot.direction !== 'SELL') return false;
  if (!snapshot.levels) return false;
  if (!settings.alertConfirmed) return false;
  if (newsBlocked) return false;
  if (dailyBlocked) return false;
  if (slotsBlocked) return false;

  const session = sessionOf(snapshot.triggerCandleEpoch);
  if (settings.sessionMode === 'NY_ONLY' && session !== SESSIONS.NEWYORK) return false;
  if (settings.sessionFilter && session === SESSIONS.ASIE) return false;

  return snapshot.score >= (settings.minScore || 0);
}

const num = (value, digits = 2) =>
  value == null || Number.isNaN(value) ? '—' : Number(value).toFixed(digits).replace('.', ',');

/** Texte de la notification et de l'annonce vocale, en français. */
export function buildAlert(snapshot) {
  const levels = snapshot.levels;
  const buy = snapshot.direction === 'BUY';
  const entryLow = levels.entryLow ?? levels.entry;
  const entryHigh = levels.entryHigh ?? levels.entry;
  const score = Math.round(snapshot.score);
  const mode = snapshot.mode?.label || 'XAUUSD';

  const title = `${snapshot.direction} XAUUSD · ${mode} · ${score == null || !Number.isFinite(Number(score)) ? '—' : Math.round(Number(score))}/100`;
  const lot = levels.lots ? ` · ${num(levels.lots)} lot` : '';
  const body =
    `Entrée ${num(entryLow)}–${num(entryHigh)} · SL ${num(levels.stopLoss)} · ` +
    `TP1 ${num(levels.tp1)} · ${nyLabel(snapshot.triggerCandleEpoch)}${lot}`;
  const voice =
    `${buy ? 'Achat confirmé' : 'Vente confirmée'}. XAUUSD, ${mode}. ` +
    `Entrée ${num(entryLow)} à ${num(entryHigh)}. ` +
    `Stop ${num(levels.stopLoss)}. Objectif ${num(levels.tp1)}. ` +
    `Score ${score == null || !Number.isFinite(Number(score)) ? '—' : Math.round(Number(score))} sur 100.` +
    (levels.lots ? ` Volume ${num(levels.lots)} lot.` : '');

  return { title, body, voice, direction: snapshot.direction };
}
