/**
 * Bascule Gold / BTCUSD — préparation.
 *
 * Règle de calendrier : semaine → Gold, week-end → BTCUSD, exprimée dans le
 * fuseau de l'utilisateur (Africa/Antananarivo, UTC+3, sans heure d'été).
 *
 * La fraîcheur de cotation prime sur le calendrier : si l'instrument prévu ne
 * cote pas, on bascule sur l'autre plutôt que d'analyser un flux mort.
 * Les horaires réels du broker restent à confirmer : `verified` vaut false
 * tant qu'aucune cotation n'a été observée.
 *
 * Module pur : aucun effet de bord, aucune minuterie, donc la bascule se
 * recalcule correctement après un redémarrage du PWA.
 *
 * Le moteur BTCUSD est désactivé (backtest non validé) : la bascule ne peut
 * donc jamais le sélectionner, même le week-end.
 */

import { BTC_STATUS, isBtcEnabled } from './btc/activation.js';

export const INSTRUMENT = { GOLD: 'GOLD', BTC: 'BTCUSD', AUCUN: 'AUCUN' };
export const SWITCH_TIME_ZONE = 'Africa/Antananarivo';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Repli sans base de fuseaux complète (Node compilé en small-icu) :
 * Africa/Antananarivo est à UTC+3 toute l'année, sans heure d'été,
 * donc un décalage fixe donne exactement le même résultat.
 */
const FIXED_OFFSETS = { 'Africa/Antananarivo': 3 };

function partsWithOffset(epochSeconds, offsetHours) {
  const shifted = new Date((epochSeconds + offsetHours * 3600) * 1000);
  return {
    weekday: WEEKDAYS[shifted.getUTCDay()],
    weekdayIndex: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    source: 'offset',
  };
}

/** Jour et heure locales de l'utilisateur. */
export function tzParts(epochSeconds, timeZone = SWITCH_TIME_ZONE) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(epochSeconds * 1000));
    const read = (type) => parts.find((part) => part.type === type)?.value;
    const weekday = read('weekday');
    return {
      weekday,
      weekdayIndex: WEEKDAYS.indexOf(weekday),
      hour: Number(read('hour')) % 24,
      minute: Number(read('minute')),
      source: 'intl',
    };
  } catch {
    if (timeZone in FIXED_OFFSETS) return partsWithOffset(epochSeconds, FIXED_OFFSETS[timeZone]);
    throw new Error(`Fuseau horaire indisponible : ${timeZone}`);
  }
}

/** Instrument prévu par le calendrier : week-end → BTCUSD. */
export function plannedInstrument(epochSeconds, timeZone = SWITCH_TIME_ZONE) {
  const { weekdayIndex } = tzParts(epochSeconds, timeZone);
  const weekend = weekdayIndex === 0 || weekdayIndex === 6;
  return {
    instrument: weekend ? INSTRUMENT.BTC : INSTRUMENT.GOLD,
    weekend,
    weekdayIndex,
  };
}

/**
 * Instrument réellement actif.
 * @param {object} input
 * @param {number} input.nowEpochSeconds
 * @param {boolean|null} input.goldFresh  cotation Gold fraîche (null = inconnue)
 * @param {boolean|null} input.btcFresh   cotation BTC fraîche (null = inconnue)
 * @param {boolean} input.btcProfileValidated
 */
export function activeInstrument({
  nowEpochSeconds,
  goldFresh = null,
  btcFresh = null,
  btcProfileValidated = false,
  timeZone = SWITCH_TIME_ZONE,
} = {}) {
  const planned = plannedInstrument(nowEpochSeconds, timeZone);
  const freshness = { [INSTRUMENT.GOLD]: goldFresh, [INSTRUMENT.BTC]: btcFresh };
  const btcAllowed = isBtcEnabled();

  // Un instrument est utilisable s'il cote ET, pour BTC, si le module est actif.
  const usable = (instrument) => {
    if (instrument === INSTRUMENT.BTC && !btcAllowed) return false;
    return freshness[instrument] !== false;
  };

  let instrument = planned.instrument;
  let fallback = false;
  let reason = planned.weekend ? 'Week-end : moteur BTCUSD.' : 'Semaine : moteur Gold.';

  if (!usable(instrument)) {
    const other = instrument === INSTRUMENT.GOLD ? INSTRUMENT.BTC : INSTRUMENT.GOLD;
    const blockedByLock = instrument === INSTRUMENT.BTC && !btcAllowed;
    if (usable(other)) {
      fallback = true;
      reason = blockedByLock
        ? `${BTC_STATUS.label} : aucune analyse BTC, repli sur ${other}.`
        : `${instrument} ne cote pas : repli sur ${other}.`;
      instrument = other;
    } else {
      reason = blockedByLock
        ? `${BTC_STATUS.label} : aucune analyse BTC, ${other} ne cote pas.`
        : 'Aucun instrument ne cote : analyse suspendue.';
      instrument = INSTRUMENT.AUCUN;
    }
  }

  const verified = instrument !== INSTRUMENT.AUCUN && freshness[instrument] !== null;
  const btcWouldHaveBeenChosen =
    planned.instrument === INSTRUMENT.BTC ||
    (planned.instrument === INSTRUMENT.GOLD && freshness[INSTRUMENT.GOLD] === false && freshness[INSTRUMENT.BTC] !== false);

  return {
    instrument,
    planned: planned.instrument,
    weekend: planned.weekend,
    fallback,
    disabled: !btcAllowed,
    blocked: !btcAllowed && btcWouldHaveBeenChosen,
    verified,
    profileValidated: instrument === INSTRUMENT.BTC ? Boolean(btcProfileValidated) : true,
    reason,
  };
}

/** Les bougies doivent être vidées dès que l'instrument change. */
export function mustClearCandles(previousInstrument, nextInstrument) {
  if (!previousInstrument || !nextInstrument) return false;
  return previousInstrument !== nextInstrument;
}
