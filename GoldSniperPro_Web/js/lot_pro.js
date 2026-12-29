/* Calculateur de lot « Pro » : part du risque en argent, distance entrée-SL et
   taille de contrat, puis lot arrondi vers le bas. Module pur, testé hors app.
   Aucun ordre n'est envoyé : c'est un calcul d'affichage. */

export const LOT_MIN = 0.01;
export const CONTRACTS = { cent: 1, standard: 100 };

const num = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const fr = (v, digits) => (num(v) === null ? '—' : Number(v).toFixed(digits).replace('.', ','));

/** Lot au pas de 0,01, toujours vers le bas : le risque affiché reste prudent. */
export function stepDownLots(raw) {
  const valeur = num(raw);
  if (valeur === null || valeur <= 0) return 0;
  return Math.floor(valeur * 100 + 1e-9) / 100;
}

/**
 * @param capital   capital affiché (centimes si compte cent, dollars sinon)
 * @param riskPct   pourcentage du capital réel engagé
 * @param entry/stop niveaux du plan, distance = risque en dollars par once
 */
export function proLot({ capital, accountType = 'cent', riskPct = 2, entry, stop } = {}) {
  const cent = accountType !== 'standard';
  const contrat = cent ? CONTRACTS.cent : CONTRACTS.standard;
  const capitalAffiche = num(capital) ?? 0;
  const capitalReel = cent ? capitalAffiche / 100 : capitalAffiche;
  const risquePct = num(riskPct) ?? 0;
  const entree = num(entry);
  const stopLoss = num(stop);
  const stopUsd = entree !== null && stopLoss !== null ? Math.abs(entree - stopLoss) : null;

  const vide = {
    valid: false,
    accountType: cent ? 'cent' : 'standard',
    contractSize: contrat,
    capitalDisplay: capitalAffiche,
    capitalReal: capitalReel,
    riskPct: risquePct,
    stopUsd,
    riskTargetReal: null,
    lotRaw: null,
    lot: null,
    minimum: false,
    riskReal: null,
    riskRealUsd: null,
    riskDisplay: '—',
    realRiskPct: null,
    text: 'Plan incomplet : entrée et stop requis.',
    warnText: '',
  };
  if (!(capitalReel > 0) || !(risquePct > 0) || !(stopUsd > 0)) return vide;

  const riskTargetReal = (capitalReel * risquePct) / 100;
  const lotRaw = riskTargetReal / (stopUsd * contrat);
  const lot = stepDownLots(lotRaw);
  const minimum = lot < LOT_MIN;
  const lotFinal = minimum ? LOT_MIN : lot;
  const riskReal = lotFinal * stopUsd * contrat;
  const riskRealUsd = riskReal;
  const realRiskPct = (riskReal / capitalReel) * 100;
  const affichage = cent ? `${fr(riskReal * 100, 0)} cent (${fr(riskRealUsd, 2)} $)` : `${fr(riskRealUsd, 2)} $`;

  return {
    valid: true,
    accountType: cent ? 'cent' : 'standard',
    contractSize: contrat,
    capitalDisplay: capitalAffiche,
    capitalReal: capitalReel,
    riskPct: risquePct,
    stopUsd,
    riskTargetReal,
    lotRaw,
    lot: lotFinal,
    minimum,
    riskReal,
    riskRealUsd,
    riskDisplay: affichage,
    realRiskPct,
    text: `lot ${fr(lotFinal, 2)} · risque ${affichage} = ${fr(realRiskPct, 1)} % du capital réel`,
    warnText: minimum
      ? `LOT MINIMUM 0,01 = RISQUE RÉEL ${fr(realRiskPct, 1)} % (${affichage})`
      : '',
  };
}
