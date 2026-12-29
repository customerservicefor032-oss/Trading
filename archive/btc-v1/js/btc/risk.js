/**
 * Dimensionnement BTCUSD à partir des spécifications broker.
 *
 * Règles non négociables :
 *  - le risque demandé ne peut jamais dépasser maxRiskPercent (1 % par défaut) ;
 *  - si le lot minimum coûte plus que le budget, le trade est refusé ;
 *  - le risque n'est jamais augmenté pour « faire entrer » une position.
 */

import { PROFILE_UNVALIDATED, isProfileValidated } from './profile.js';

export const BTC_RISK_DEFAULTS = {
  capitalUsd: 50,
  riskPercent: 1,
  maxRiskPercent: 1,
};

export const SIZING_STATUS = {
  OK: 'OK',
  REFUSE: 'REFUSE',
  PROFIL_NON_VALIDE: 'PROFIL_NON_VALIDE',
  INVALIDE: 'INVALIDE',
};

function isPositive(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function floorToStep(value, step) {
  if (!isPositive(step)) return value;
  const steps = Math.floor(value / step + 1e-9);
  return Number((steps * step).toFixed(8));
}

/**
 * @returns {{
 *   status: string, budget: number, riskPerUnit: number, riskPerLot: number|null,
 *   costsPerLot: number, totalPerLot: number|null, lots: number|null,
 *   lossIfStopped: number|null, reason: string|null, assumptions: string[]
 * }}
 */
export function planBtcPosition({
  profile,
  capitalUsd = BTC_RISK_DEFAULTS.capitalUsd,
  riskPercent = BTC_RISK_DEFAULTS.riskPercent,
  entry,
  stop,
  spreadUsd = null,
  takeProfit = null,
}) {
  const assumptions = [];
  const base = {
    status: SIZING_STATUS.INVALIDE,
    budget: 0,
    riskPerUnit: 0,
    riskPerLot: null,
    costsPerLot: 0,
    totalPerLot: null,
    lots: null,
    lossIfStopped: null,
    rewardRisk: null,
    reason: null,
    assumptions,
  };

  if (!isProfileValidated(profile)) {
    return {
      ...base,
      status: SIZING_STATUS.PROFIL_NON_VALIDE,
      reason: `${PROFILE_UNVALIDATED} : dimensionnement impossible tant que les spécifications du broker ne sont pas renseignées.`,
    };
  }

  if (!isPositive(capitalUsd)) {
    return { ...base, reason: 'Capital invalide : aucun volume calculable.' };
  }

  const risk = Math.min(
    isPositive(riskPercent) ? riskPercent : BTC_RISK_DEFAULTS.riskPercent,
    BTC_RISK_DEFAULTS.maxRiskPercent,
  );
  if (isPositive(riskPercent) && riskPercent > BTC_RISK_DEFAULTS.maxRiskPercent) {
    assumptions.push(`Risque ramené de ${riskPercent} % à ${BTC_RISK_DEFAULTS.maxRiskPercent} % (plafond).`);
  }

  if (!isPositive(entry) || !isPositive(stop)) {
    return { ...base, reason: 'Entrée ou stop invalide : aucun volume calculable.' };
  }

  const riskPerUnit = Math.abs(entry - stop);
  if (!isPositive(riskPerUnit)) {
    return { ...base, reason: 'Stop confondu avec l’entrée : aucun volume calculable.' };
  }

  const budget = (capitalUsd * risk) / 100;

  const { tickSize, tickValue, contractSize, minVolume, volumeStep, commissionPerLot, stopLevelPoints } =
    profile;

  if (!isPositive(tickSize) || !isPositive(tickValue)) {
    return {
      ...base,
      budget,
      riskPerUnit,
      reason: 'Taille ou valeur du tick manquante : dimensionnement refusé.',
    };
  }

  if (isPositive(stopLevelPoints)) {
    const minDistance = stopLevelPoints * tickSize;
    assumptions.push(`Stop level converti en distance de prix : ${stopLevelPoints} points × tick ${tickSize}.`);
    if (riskPerUnit < minDistance) {
      return {
        ...base,
        status: SIZING_STATUS.REFUSE,
        budget,
        riskPerUnit,
        reason:
          `Stop de ${riskPerUnit.toFixed(2)} trop serré : le broker impose au moins ` +
          `${minDistance.toFixed(2)} (${stopLevelPoints} points).`,
      };
    }
  }

  const ticks = riskPerUnit / tickSize;
  const riskPerLot = ticks * tickValue;

  const spread = isPositive(spreadUsd) ? spreadUsd : isPositive(profile.spreadUsd) ? profile.spreadUsd : 0;
  if (!isPositive(spreadUsd) && isPositive(profile.spreadUsd)) {
    assumptions.push(`Spread du profil utilisé : ${profile.spreadUsd} USD.`);
  }
  const spreadCostPerLot = (spread / tickSize) * tickValue;
  const costsPerLot = spreadCostPerLot + (isPositive(commissionPerLot) ? commissionPerLot : 0);
  const totalPerLot = riskPerLot + costsPerLot;

  if (isPositive(contractSize)) {
    assumptions.push(`Taille de contrat ${contractSize} BTC par lot (source : profil broker).`);
  }

  const rawLots = budget / totalPerLot;
  const step = isPositive(volumeStep) ? volumeStep : minVolume;
  const lots = floorToStep(rawLots, step);
  const lossIfStopped = lots * totalPerLot;

  if (!isPositive(minVolume)) {
    return {
      ...base,
      budget,
      riskPerUnit,
      riskPerLot,
      costsPerLot,
      totalPerLot,
      reason: 'Volume minimum broker manquant : dimensionnement refusé.',
    };
  }

  if (lots < minVolume) {
    return {
      ...base,
      status: SIZING_STATUS.REFUSE,
      budget,
      riskPerUnit,
      riskPerLot,
      costsPerLot,
      totalPerLot,
      reason:
        `Lot minimum ${minVolume} refusé : il risquerait ${(minVolume * totalPerLot).toFixed(2)} USD ` +
        `pour un budget de ${budget.toFixed(2)} USD (capital ${capitalUsd} USD × ${risk} %).`,
    };
  }

  const rewardRisk = isPositive(takeProfit)
    ? Math.abs(takeProfit - entry) / riskPerUnit
    : null;

  return {
    status: SIZING_STATUS.OK,
    budget,
    riskPerUnit,
    riskPerLot,
    costsPerLot,
    totalPerLot,
    lots,
    lossIfStopped,
    rewardRisk,
    reason: null,
    assumptions,
  };
}
