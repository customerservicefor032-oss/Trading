/**
 * Lecture Smart Money : déséquilibres (FVG), blocs d'ordres, liquidité,
 * fausses cassures et régime de marché.
 *
 * Ces modules n'ajoutent aucun point au score : ils servent à confirmer ou à
 * contredire la direction technique. Un désaccord net force l'attente.
 */

const BULL = 'HAUSSIER';
const BEAR = 'BAISSIER';
const FLAT = 'NEUTRE';

const CONFIRME = 'CONFIRMÉ';
const ATTENTE = 'EN ATTENTE';
const CONTRAIRE = 'CONTRAIRE';

/** Déséquilibre de prix : la bougie saute une zone sans y trader. */
export function fairValueGaps(candles, atrValue, lookback = 40) {
  if (candles.length < 4) return [];
  const gaps = [];
  const start = Math.max(2, candles.length - lookback);
  for (let i = start; i < candles.length; i += 1) {
    const older = candles[i - 2];
    const newer = candles[i];
    if (newer.low > older.high) {
      gaps.push({ type: BULL, bottom: older.high, top: newer.low, epochSeconds: candles[i - 1].epochSeconds });
    } else if (newer.high < older.low) {
      gaps.push({ type: BEAR, bottom: newer.high, top: older.low, epochSeconds: candles[i - 1].epochSeconds });
    }
  }
  const lastClose = candles[candles.length - 1].close;
  const minSize = atrValue ? atrValue * 0.15 : 0;
  return gaps
    .filter((gap) => gap.top - gap.bottom >= minSize)
    .map((gap) => {
      const filled = gap.type === BULL ? lastClose < gap.bottom : lastClose > gap.top;
      const inside = lastClose >= gap.bottom && lastClose <= gap.top;
      return { ...gap, filled, inside };
    });
}

/** Dernier bloc d'ordres : la bougie opposée qui précède une impulsion. */
export function orderBlocks(candles, atrValue, lookback = 60) {
  if (!atrValue || candles.length < 10) return { bull: null, bear: null };
  const start = Math.max(1, candles.length - lookback);
  let bull = null;
  let bear = null;
  for (let i = start; i < candles.length - 1; i += 1) {
    const candle = candles[i];
    const next = candles[i + 1];
    const impulse = Math.abs(next.close - next.open);
    if (impulse < atrValue * 0.8) continue;
    if (candle.close < candle.open && next.close > next.open && next.close > candle.high) {
      bull = { top: candle.high, bottom: candle.low, epochSeconds: candle.epochSeconds };
    }
    if (candle.close > candle.open && next.close < next.open && next.close < candle.low) {
      bear = { top: candle.high, bottom: candle.low, epochSeconds: candle.epochSeconds };
    }
  }
  return { bull, bear };
}

/** Zones de liquidité : sommets ou creux égaux, là où dorment les stops. */
export function liquidityPools(candles, atrValue, lookback = 80) {
  if (!atrValue || candles.length < 20) return { above: [], below: [] };
  const tolerance = atrValue * 0.2;
  const window = candles.slice(-lookback);
  const lastClose = candles[candles.length - 1].close;
  const above = [];
  const below = [];
  for (let i = 2; i < window.length - 2; i += 1) {
    const high = window[i].high;
    const low = window[i].low;
    const equalHigh = window.some((other, j) => j !== i && Math.abs(other.high - high) <= tolerance);
    const equalLow = window.some((other, j) => j !== i && Math.abs(other.low - low) <= tolerance);
    if (equalHigh && high > lastClose) above.push(high);
    if (equalLow && low < lastClose) below.push(low);
  }
  const dedupe = (values) => [...new Set(values.map((v) => Number(v.toFixed(2))))].sort((a, b) => a - b);
  return { above: dedupe(above).slice(0, 3), below: dedupe(below).slice(-3) };
}

/** Fausse cassure : le prix dépasse un extrême puis referme derrière. */
export function falseBreakout(candles, atrValue) {
  if (!atrValue || candles.length < 6) return null;
  const last = candles[candles.length - 1];
  const before = candles.slice(-12, -1);
  if (!before.length) return null;
  const recentHigh = Math.max(...before.map((c) => c.high));
  const recentLow = Math.min(...before.map((c) => c.low));
  const body = Math.abs(last.close - last.open);
  if (last.high > recentHigh && last.close < recentHigh && last.high - recentHigh > atrValue * 0.15 && body < atrValue) {
    return { type: BEAR, level: recentHigh };
  }
  if (last.low < recentLow && last.close > recentLow && recentLow - last.low > atrValue * 0.15 && body < atrValue) {
    return { type: BULL, level: recentLow };
  }
  return null;
}

/** Régime de marché : tendance, range ou volatilité anormale. */
export function marketRegime(candles, atrValue, adxValue) {
  if (!atrValue || candles.length < 30) return { label: 'INDÉTERMINÉ', detail: 'données insuffisantes' };
  const atrs = [];
  for (let i = 1; i <= 20; i += 1) {
    const slice = candles.slice(0, candles.length - i);
    if (slice.length < 15) break;
    const ranges = slice.slice(-14).map((c) => c.high - c.low);
    atrs.push(ranges.reduce((a, b) => a + b, 0) / ranges.length);
  }
  const averageAtr = atrs.length ? atrs.reduce((a, b) => a + b, 0) / atrs.length : atrValue;
  if (atrValue > averageAtr * 1.6) {
    return { label: 'VOLATILE', detail: `ATR ${atrValue.toFixed(2)} contre ${averageAtr.toFixed(2)} de moyenne` };
  }
  if (adxValue != null && adxValue >= 25) {
    return { label: 'TENDANCE', detail: `ADX ${adxValue.toFixed(1)}` };
  }
  if (adxValue != null && adxValue < 20) {
    return { label: 'RANGE', detail: `ADX ${adxValue.toFixed(1)} : pas de direction` };
  }
  return { label: 'INDÉTERMINÉ', detail: adxValue == null ? 'ADX indisponible' : `ADX ${adxValue.toFixed(1)}` };
}

/**
 * Synthèse Smart Money face à une direction technique.
 * `conflict` n'est vrai que si au moins deux modules contredisent la direction.
 */
export function smcReading({ candles, atrValue, adxValue, direction, structure }) {
  const dir = direction === 'BUY' ? BULL : direction === 'SELL' ? BEAR : FLAT;
  const modules = [];
  const gaps = fairValueGaps(candles, atrValue);
  const blocks = orderBlocks(candles, atrValue);
  const pools = liquidityPools(candles, atrValue);
  const breakout = falseBreakout(candles, atrValue);
  const regime = marketRegime(candles, atrValue, adxValue);
  const price = candles[candles.length - 1].close;

  let bull = 0;
  let bear = 0;
  const vote = (side) => {
    if (side === BULL) bull += 1;
    if (side === BEAR) bear += 1;
  };

  // Structure : BOS / CHOCH déjà calculés par le moteur technique.
  if (structure) {
    const structural = structure.bosUp || structure.chochUp ? BULL : structure.bosDown || structure.chochDown ? BEAR : FLAT;
    vote(structural);
    modules.push({
      key: 'structure',
      label: 'Structure BOS / CHOCH',
      status: structural === FLAT ? ATTENTE : structural === dir ? CONFIRME : CONTRAIRE,
      detail: structural === FLAT ? 'aucune cassure sur la bougie clôturée' : `cassure ${structural.toLowerCase()}`,
      side: structural,
    });
  }

  // Fair Value Gap : le dernier non comblé indique le sens du déséquilibre.
  const openGap = gaps.filter((gap) => !gap.filled).at(-1) || null;
  if (openGap) {
    vote(openGap.type);
    const near = openGap.inside || Math.abs(price - (openGap.top + openGap.bottom) / 2) < (atrValue || 1) * 1.5;
    modules.push({
      key: 'fvg',
      label: 'Fair Value Gap',
      status: near ? CONFIRME : ATTENTE,
      detail: `${openGap.type.toLowerCase()} ${openGap.bottom.toFixed(2)}–${openGap.top.toFixed(2)}`,
      side: openGap.type,
    });
  } else {
    modules.push({ key: 'fvg', label: 'Fair Value Gap', status: ATTENTE, detail: 'aucun déséquilibre ouvert', side: FLAT });
  }

  // Bloc d'ordres : celui qui contient le prix, sinon le plus proche.
  const candidates = [
    blocks.bull ? { side: BULL, ...blocks.bull } : null,
    blocks.bear ? { side: BEAR, ...blocks.bear } : null,
  ].filter(Boolean);
  const distance = (zone) => Math.abs(price - (zone.top + zone.bottom) / 2);
  const activeBlock = candidates.find((zone) => price >= zone.bottom && price <= zone.top)
    || candidates.sort((a, b) => distance(a) - distance(b))[0]
    || null;
  if (activeBlock) {
    const side = activeBlock.side;
    vote(side);
    modules.push({
      key: 'orderBlock',
      label: 'Order Block',
      status: side === dir ? CONFIRME : CONTRAIRE,
      detail: `${side.toLowerCase()} ${activeBlock.bottom.toFixed(2)}–${activeBlock.top.toFixed(2)}`,
      side,
    });
  } else {
    modules.push({ key: 'orderBlock', label: 'Order Block', status: ATTENTE, detail: 'aucun bloc récent', side: FLAT });
  }

  // Liquidité : des zones non prises au-dessus et en dessous.
  const nearestAbove = pools.above.length ? Math.min(...pools.above) : null;
  const nearestBelow = pools.below.length ? Math.max(...pools.below) : null;
  if (nearestAbove != null || nearestBelow != null) {
    const side = nearestBelow != null && nearestAbove != null
      ? (price - nearestBelow <= nearestAbove - price ? BULL : BEAR)
      : nearestBelow != null ? BULL : BEAR;
    vote(side);
    modules.push({
      key: 'liquidity',
      label: 'Liquidité',
      status: side === dir ? CONFIRME : CONTRAIRE,
      detail: [
        nearestAbove != null ? `${nearestAbove.toFixed(2)} au-dessus` : null,
        nearestBelow != null ? `${nearestBelow.toFixed(2)} en dessous` : null,
      ].filter(Boolean).join(' · '),
      side,
    });
  } else {
    modules.push({ key: 'liquidity', label: 'Liquidité', status: ATTENTE, detail: 'aucune zone égale détectée', side: FLAT });
  }

  // Fausse cassure : piège signalé, jamais une confirmation.
  modules.push({
    key: 'falseBreakout',
    label: 'Fausse cassure',
    status: breakout ? CONTRAIRE : ATTENTE,
    detail: breakout ? `${breakout.type.toLowerCase()} sur ${breakout.level.toFixed(2)} : piège` : 'aucune',
    side: breakout ? (breakout.type === BULL ? BEAR : BULL) : FLAT,
  });
  if (breakout) vote(breakout.type === BULL ? BEAR : BULL);

  modules.push({
    key: 'regime',
    label: 'Régime de marché',
    status: regime.label === 'TENDANCE' ? CONFIRME : ATTENTE,
    detail: `${regime.label.toLowerCase()} · ${regime.detail}`,
    side: FLAT,
  });

  const bias = bull > bear ? BULL : bear > bull ? BEAR : FLAT;
  const opposing = dir === BULL ? bear : dir === BEAR ? bull : 0;

  return {
    bias,
    votes: { bull, bear },
    modules,
    regime: regime.label,
    conflict: dir !== FLAT && opposing >= 2,
    opposing,
    gap: openGap,
    block: activeBlock,
    pools,
    falseBreakout: breakout,
  };
}
