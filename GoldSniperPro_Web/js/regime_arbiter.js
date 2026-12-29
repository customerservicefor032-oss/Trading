/**
 * Arbitrage de régime : un seul régime actif à la fois.
 *
 * ADX M15 < 20  → RANGE seul. Le moteur tendance garde son score en
 *                 diagnostic, jamais un signal confirmé.
 * ADX M15 >= 20 → TENDANCE seule. Le rejet de range n'est pas un signal.
 *
 * En range, le moteur tendance n'est pas un participant : son score reste un
 * diagnostic, même opposé au rejet. En tendance, un rejet range opposé au
 * signal confirmé est un CONFLIT : aucune entrée, aucune notification.
 */

export const REGIMES = { RANGE: 'RANGE', TENDANCE: 'TENDANCE', INCONNU: 'INCONNU' };

export const ARBITRATION = {
  SIGNAL: 'SIGNAL',
  CONFLIT: 'CONFLIT',
  BLOQUE: 'BLOQUE',
  AUCUN: 'AUCUN',
};

export const ADX_M15_SEUIL = 20;

export const regimeFor = (adxM15) => {
  if (!Number.isFinite(adxM15)) return REGIMES.INCONNU;
  return adxM15 < ADX_M15_SEUIL ? REGIMES.RANGE : REGIMES.TENDANCE;
};

export const CONFLIT_TEXTE = '⚠️ CONFLIT BUY/SELL : NE PAS ENTRER';

/**
 * @param {{
 *   adxM15: number|null,
 *   feedActive: boolean,
 *   trend: { confirmed: boolean, direction: string|null, score: number|null },
 *   range: { signal: boolean, direction: string|null },
 * }} input
 * @returns {{ state: string, regime: string, direction: string|null, source: string|null, reason: string }}
 */
export function arbitrate({ adxM15, feedActive = true, trend = {}, range = {} } = {}) {
  const regime = regimeFor(adxM15);

  if (!feedActive) {
    return { state: ARBITRATION.BLOQUE, regime, direction: null, source: null, reason: '⛔ FLUX INACTIF' };
  }
  if (regime === REGIMES.INCONNU) {
    return { state: ARBITRATION.BLOQUE, regime, direction: null, source: null, reason: 'ADX M15 indisponible' };
  }

  const trendDir = trend.confirmed && trend.direction && trend.direction !== 'NEUTRE' ? trend.direction : null;
  const rangeDir = range.signal && range.direction ? range.direction : null;

  if (regime === REGIMES.RANGE) {
    if (rangeDir) {
      const note = trendDir && trendDir !== rangeDir ? ` Tendance ${trendDir} écartée (diagnostic).` : '';
      return {
        state: ARBITRATION.SIGNAL,
        regime,
        direction: rangeDir,
        source: 'RANGE',
        reason: `Rejet en range retenu.${note}`,
      };
    }
    return {
      state: ARBITRATION.AUCUN,
      regime,
      direction: null,
      source: null,
      reason: trendDir ? `Tendance ${trendDir} écartée : ADX M15 sous 20, régime range.` : 'Range sans rejet.',
    };
  }

  if (trendDir && rangeDir && trendDir !== rangeDir) {
    return {
      state: ARBITRATION.CONFLIT,
      regime,
      direction: null,
      source: null,
      reason: `${CONFLIT_TEXTE} (tendance ${trendDir}, rejet range ${rangeDir})`,
    };
  }

  if (trendDir) {
    return {
      state: ARBITRATION.SIGNAL,
      regime,
      direction: trendDir,
      source: 'TENDANCE',
      reason: 'Signal de tendance retenu.',
    };
  }

  return {
    state: ARBITRATION.AUCUN,
    regime,
    direction: null,
    source: null,
    reason: rangeDir
      ? `Rejet range ${rangeDir} écarté : ADX M15 au-dessus de 20, régime tendance.`
      : 'Tendance sans signal.',
  };
}
