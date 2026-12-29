/**
 * Profil instrument BTCUSD — spécifications du broker (Weltrade MT5).
 *
 * Aucune valeur n'est fournie par défaut. Tant que le broker n'a pas communiqué
 * ses spécifications, le profil reste non validé : aucun dimensionnement n'est
 * produit et aucun signal exploitable n'est émis.
 *
 * Ne jamais remplir ces champs avec les spécifications d'un autre broker
 * (Deriv, etc.) : les tailles de contrat et valeurs de tick n'ont aucun rapport.
 */

export const BROKER = 'Weltrade';
export const INSTRUMENT = 'BTCUSD';
export const PROFILE_UNVALIDATED = 'PROFIL BTCUSD NON VALIDÉ';

/** Champs obligatoires, dans l'ordre où ils doivent être relevés dans MT5. */
export const PROFILE_FIELDS = [
  { key: 'symbol', label: 'Symbole exact', hint: 'ex. BTCUSD, BTCUSD.r, BTCUSDm' },
  { key: 'contractSize', label: 'Taille du contrat', unit: 'BTC par lot' },
  { key: 'minVolume', label: 'Volume minimum', unit: 'lot' },
  { key: 'volumeStep', label: 'Incrément de volume', unit: 'lot' },
  { key: 'tickSize', label: 'Taille du tick', unit: 'prix' },
  { key: 'tickValue', label: 'Valeur du tick', unit: 'USD' },
  { key: 'spreadUsd', label: 'Spread typique', unit: 'USD' },
  { key: 'commissionPerLot', label: 'Commission aller-retour', unit: 'USD/lot' },
  { key: 'stopLevelPoints', label: 'Stop level minimum', unit: 'points' },
  { key: 'quoteWeekend', label: 'Cote le week-end', unit: 'oui/non' },
];

const NUMERIC_FIELDS = [
  'contractSize',
  'minVolume',
  'volumeStep',
  'tickSize',
  'tickValue',
  'spreadUsd',
  'commissionPerLot',
  'stopLevelPoints',
];

/** Profil vierge : tous les champs à null, rien de deviné. */
export function createEmptyProfile() {
  return {
    broker: BROKER,
    instrument: INSTRUMENT,
    symbol: null,
    contractSize: null,
    minVolume: null,
    volumeStep: null,
    tickSize: null,
    tickValue: null,
    spreadUsd: null,
    commissionPerLot: null,
    stopLevelPoints: null,
    quoteWeekend: null,
    source: null,
    updatedAt: null,
  };
}

/** Champs encore manquants ou invalides. */
export function missingFields(profile) {
  if (!profile) return PROFILE_FIELDS.map((field) => field.key);
  const missing = [];
  if (!profile.symbol) missing.push('symbol');
  for (const key of NUMERIC_FIELDS) {
    const value = profile[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) missing.push(key);
  }
  if (typeof profile.quoteWeekend !== 'boolean') missing.push('quoteWeekend');
  return missing;
}

export function isProfileValidated(profile) {
  return missingFields(profile).length === 0;
}

/** Verdict lisible. `validated` faux ⇒ aucun dimensionnement autorisé. */
export function validateProfile(profile) {
  const missing = missingFields(profile);
  if (!missing.length) {
    return {
      validated: true,
      missing,
      message: `Profil ${INSTRUMENT} validé (${profile.symbol}, ${profile.contractSize} BTC/lot).`,
    };
  }
  const labels = missing
    .map((key) => PROFILE_FIELDS.find((field) => field.key === key)?.label || key)
    .join(', ');
  return {
    validated: false,
    missing,
    message: `${PROFILE_UNVALIDATED} — manque : ${labels}.`,
  };
}
