/**
 * Stop suiveur — niveau indicatif affiché dans la carte signal.
 *
 * Le moteur n'est pas modifié : ce module ne fait que calculer, à partir des
 * bougies déjà en mémoire, le niveau où placerait un stop suiveur à 2 ATR.
 * Il ne remplace ni le stop initial, ni les objectifs, ni les notifications.
 */

/**
 * @param {Array<{epochSeconds:number, high:number, low:number}>} candles
 * @param {{direction:'BUY'|'SELL', stopLoss:number, triggerEpoch:number, atrValue:number, multiple?:number}} options
 * @returns {number|null} niveau du stop suiveur, ou null si le calcul est impossible
 */
export function trailingStop(candles, { direction, stopLoss, triggerEpoch, atrValue, multiple = 2 }) {
  if (!Array.isArray(candles) || !candles.length) return null;
  if (!(atrValue > 0) || !(stopLoss > 0) || !(triggerEpoch > 0)) return null;
  if (direction !== 'BUY' && direction !== 'SELL') return null;

  const sign = direction === 'BUY' ? 1 : -1;
  const from = candles.findIndex((c) => c.epochSeconds >= triggerEpoch);
  if (from < 0) return null;

  let extreme = sign === 1 ? -Infinity : Infinity;
  for (let i = from; i < candles.length; i += 1) {
    const c = candles[i];
    extreme = sign === 1 ? Math.max(extreme, c.high) : Math.min(extreme, c.low);
  }
  if (!Number.isFinite(extreme)) return null;

  const candidate = extreme - sign * multiple * atrValue;
  return sign === 1 ? Math.max(stopLoss, candidate) : Math.min(stopLoss, candidate);
}

/** Vrai si le stop suiveur protège déjà une partie du gain. */
export function isLockedIn(direction, entry, level) {
  if (!(entry > 0) || !(level > 0)) return false;
  return direction === 'BUY' ? level > entry : level < entry;
}
