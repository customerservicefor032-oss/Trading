/**
 * Verrou d'activation du module BTCUSD.
 *
 * Le module est conservé pour la recherche et le backtest, mais il est
 * DÉSACTIVÉ en production : aucune alerte BUY/SELL, aucun push, aucune voix.
 *
 * Ce verrou est volontairement rigide :
 *  - aucune variable d'environnement, aucun paramètre d'URL, aucun stockage
 *    local ne peut l'ouvrir ;
 *  - `isBtcEnabled()` ignore ses arguments ;
 *  - l'objet de statut est gelé en profondeur.
 *
 * Le réactiver exige une modification du code source et une nouvelle
 * validation de la stratégie, pas un réglage.
 */

const EVIDENCE = {
  backtestDate: '2026-12-20',
  period: '365 jours (2025-12-20 → 2026-12-20)',
  instrument: 'BTCUSD — flux de référence Deriv cryBTCUSD',
  trades: 536,
  winRate: 0.524,
  profitFactorGross: 1.1,
  expectancyGrossR: 0.0485,
  tStat: 1.12,
  confidenceIntervalR: [-0.036, 0.133],
  placeboWelchT: 0.75,
  netRModerateCosts: -38.76,
  outOfSampleWinRate: 0.496,
  breakEvenCostUsd: 10.21,
};

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

export const BTC_STATUS = deepFreeze({
  enabled: false,
  code: 'DISABLED_BACKTEST_NOT_VALIDATED',
  label: 'BTCUSD DÉSACTIVÉ — BACKTEST NON VALIDÉ',
  shortLabel: 'BTCUSD DÉSACTIVÉ',
  reason:
    'Aucun avantage statistique démontré (t = 1,12), résultat négatif après frais modérés ' +
    '(-38,8 R), résultat négatif en out-of-sample et performances faibles le week-end.',
  evidence: EVIDENCE,
  disabledAt: '2026-12-20',
});

/** Toujours faux. Aucun argument ne peut changer la réponse. */
export function isBtcEnabled() {
  return false;
}

/** Message prêt à afficher si une interface BTC venait à exister. */
export function btcStatusLabel() {
  return BTC_STATUS.label;
}

export function btcDisabledReason() {
  return `${BTC_STATUS.label} — ${BTC_STATUS.reason}`;
}

/**
 * Garde à appeler avant toute action BTC destinée à l'utilisateur.
 * @returns {{ allowed: false, code: string, label: string, reason: string }}
 */
export function guardBtc() {
  return {
    allowed: false,
    code: BTC_STATUS.code,
    label: BTC_STATUS.label,
    reason: btcDisabledReason(),
  };
}

/** Lève une erreur : pour les chemins qui ne doivent jamais s'exécuter. */
export function assertBtcUsable() {
  throw new Error(btcDisabledReason());
}
