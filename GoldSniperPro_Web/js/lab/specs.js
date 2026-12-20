/**
 * Fiche de spécifications du symbole — version navigateur.
 *
 * Portage fidèle de research/mt5-import/check-specs.mjs.
 * Aucune valeur par défaut : un champ vide reste vide et bloque le calcul.
 */

export const FIELDS = [
  { key: 'contract_size_oz', label: 'Taille du contrat', unit: 'oz', required: true },
  { key: 'volume_min_lots', label: 'Volume minimum', unit: 'lot', required: true },
  { key: 'volume_max_lots', label: 'Volume maximum', unit: 'lot', required: false },
  { key: 'volume_step_lots', label: 'Pas de volume', unit: 'lot', required: true },
  { key: 'digits', label: 'Décimales', unit: '', required: false },
  { key: 'point', label: 'Point', unit: '', required: false },
  { key: 'tick_size', label: 'Taille du tick', unit: '', required: true },
  { key: 'tick_value_usd', label: 'Valeur du tick', unit: 'USD', required: true },
  { key: 'spread_typique_points', label: 'Spread typique', unit: 'points', required: false },
  { key: 'commission_aller_retour_usd_par_lot', label: 'Commission A/R', unit: 'USD/lot', required: false },
  { key: 'levier', label: 'Levier', unit: '', required: true },
  { key: 'marge_initiale_pct', label: 'Marge initiale', unit: '%', required: false },
  { key: 'stop_level_points', label: 'Niveau de stop', unit: 'points', required: false },
];

const isBlank = (v) => v === null || v === undefined || v === '';

export function evaluate(specs) {
  const missing = FIELDS.filter((f) => f.required && isBlank(specs[f.key]));
  const rows = FIELDS.map((f) => ({
    ...f,
    value: isBlank(specs[f.key]) ? null : specs[f.key],
    display: isBlank(specs[f.key]) ? 'MANQUANT' : `${specs[f.key]} ${f.unit}`.trim(),
  }));

  let usdPerDollarPerLot = null;
  let consistent = null;
  if (!isBlank(specs.tick_size) && !isBlank(specs.tick_value_usd) && Number(specs.tick_size) > 0) {
    usdPerDollarPerLot = (1 / Number(specs.tick_size)) * Number(specs.tick_value_usd);
    if (!isBlank(specs.contract_size_oz)) {
      consistent = Math.abs(usdPerDollarPerLot - Number(specs.contract_size_oz)) <= 0.01;
    }
  }

  return { rows, missing, complete: missing.length === 0, usdPerDollarPerLot, consistent };
}

/**
 * Volume pour un risque donné. Retourne null si la fiche est incomplète.
 * @param {object} specs
 * @param {number} stopDistanceUsd distance au stop, en USD par once
 * @param {number} budgetUsd risque maximal accepté
 */
export function computeLot(specs, stopDistanceUsd, budgetUsd) {
  const check = evaluate(specs);
  if (!check.complete) return { ok: false, reason: 'fiche incomplète', missing: check.missing };
  if (!(stopDistanceUsd > 0) || !(budgetUsd > 0)) return { ok: false, reason: 'distance ou budget invalide' };

  const contract = Number(specs.contract_size_oz);
  const minLot = Number(specs.volume_min_lots);
  const step = Number(specs.volume_step_lots);
  const leverage = Number(specs.levier);

  const riskPerLot = stopDistanceUsd * check.usdPerDollarPerLot;
  const rawLots = budgetUsd / riskPerLot;
  const stepped = Math.floor(rawLots / step) * step;
  const lots = stepped >= minLot ? Math.round(stepped * 100) / 100 : null;

  return {
    ok: lots !== null,
    lots,
    rawLots,
    riskPerLot,
    riskUsd: lots !== null ? lots * riskPerLot : null,
    minLotRisk: minLot * riskPerLot,
    leverage,
    contract,
    reason: lots === null ? 'volume inférieur au minimum du broker' : null,
  };
}

/** Marge approximative pour un prix donné. Ne remplace pas le calcul du broker. */
export function estimateMargin(lots, contractSizeOz, price, leverage) {
  if (!(lots > 0) || !(contractSizeOz > 0) || !(price > 0) || !(leverage > 0)) return null;
  return (lots * contractSizeOz * price) / leverage;
}
