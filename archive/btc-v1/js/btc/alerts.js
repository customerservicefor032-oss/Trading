/**
 * Alertes BTCUSD — BUY/SELL confirmé, annulation, motif de refus.
 *
 * MODULE DÉSACTIVÉ : chaque fonction de construction d'alerte renvoie null.
 * Le code est conservé pour la recherche, mais aucune alerte ne peut sortir,
 * quel que soit l'appelant.
 *
 * Aucune exécution : ces messages seraient informatifs. POTENTIEL et ATTENDRE
 * ne produisaient déjà aucune notification.
 */

import { BTC_STATE, DIRECTION } from './analysis.js';
import { isBtcEnabled } from './activation.js';
import { REFERENCE_FEED } from './feed.js';
import { SIZING_STATUS } from './risk.js';

export const BTC_ALERT = {
  BUY: 'BTC_BUY',
  SELL: 'BTC_SELL',
  ANNULATION: 'BTC_ANNULATION',
  REFUS: 'BTC_REFUS',
};

const price = (value) =>
  typeof value === 'number' && Number.isFinite(value)
    ? value.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : '—';

const money = (value) =>
  typeof value === 'number' && Number.isFinite(value)
    ? `${value.toFixed(2)} USD`
    : '—';

/** Type d'alerte à envoyer, ou null si rien ne doit partir. */
export function alertKindFor(snapshot, sizing = null) {
  if (!isBtcEnabled()) return null;
  if (!snapshot || snapshot.instrument !== 'BTCUSD') return null;
  if (snapshot.state === BTC_STATE.PROFIL_NON_VALIDE) return null;
  if (snapshot.state !== BTC_STATE.CONFIRME || !snapshot.exploitable) return null;

  if (sizing && sizing.status === SIZING_STATUS.REFUSE) return BTC_ALERT.REFUS;
  if (snapshot.direction === DIRECTION.BUY) return BTC_ALERT.BUY;
  if (snapshot.direction === DIRECTION.SELL) return BTC_ALERT.SELL;
  return null;
}

/** Clé de déduplication : une alerte par sens et par niveau, jamais deux fois. */
export function alertKeyFor(snapshot, sizing = null) {
  const kind = alertKindFor(snapshot, sizing);
  if (!kind) return null;
  const level = Math.round((snapshot.levels?.stopLoss ?? 0) * 100) / 100;
  return `${kind}:${snapshot.direction}:${level}`;
}

/** Message prêt pour le push. */
export function buildBtcAlert(snapshot, sizing = null) {
  if (!isBtcEnabled()) return null;
  const kind = alertKindFor(snapshot, sizing);
  if (!kind) return null;

  const tag = `btc-${kind.toLowerCase()}`;
  const key = alertKeyFor(snapshot, sizing);

  if (kind === BTC_ALERT.REFUS) {
    return {
      kind,
      tag,
      key,
      title: `BTCUSD ${snapshot.direction} · signal refusé`,
      body: `${sizing.reason} Aucun ordre à passer.`,
    };
  }

  const levels = snapshot.levels;
  const sens = kind === BTC_ALERT.BUY ? 'BUY' : 'SELL';
  const lines = [
    `Entrée ${price(levels.entryLow)}–${price(levels.entryHigh)} · SL ${price(levels.stopLoss)}`,
    `TP1 ${price(levels.tp1)} · TP2 ${price(levels.tp2)} · TP3 ${price(levels.tp3)}`,
  ];

  if (sizing && sizing.status === SIZING_STATUS.OK) {
    lines.push(`Lot ${sizing.lots} · risque ${money(sizing.lossIfStopped)} · score ${snapshot.score}/100`);
  } else {
    lines.push(`Score ${snapshot.score}/100 · dimensionnement indisponible`);
  }
  lines.push(REFERENCE_FEED.disclaimer);

  return {
    kind,
    tag,
    key,
    title: `BTCUSD ${sens} · confirmé`,
    body: lines.join(' · '),
  };
}

/** Annulation d'un signal précédemment envoyé. */
export function buildBtcCancellation({ previous, reason, timestamp = null } = {}) {
  if (!isBtcEnabled()) return null;
  if (!previous || !previous.direction) return null;
  const sens = previous.direction === DIRECTION.BUY ? 'BUY' : 'SELL';
  return {
    kind: BTC_ALERT.ANNULATION,
    tag: 'btc-annulation',
    key: `BTC_ANNULATION:${previous.direction}:${timestamp ?? previous.stopLoss ?? ''}`,
    title: `BTCUSD ${sens} · signal annulé`,
    body: `${reason || 'Conditions invalidées.'} Ne pas entrer ; si une position est ouverte, elle reste sous ta responsabilité.`,
  };
}
