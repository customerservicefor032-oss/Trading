/**
 * Détecteurs de concepts — Gold V3.
 *
 * Implémentation des définitions de spec.json. Aucune décision de trading :
 * chaque fonction dit seulement « à cette bougie, ce concept donne BUY/SELL ».
 *
 * Aucun accès au futur : tout est calculé sur les bougies closes jusqu'à i.
 */

import { atr, ema } from '../../GoldSniperPro_Web/js/engine.js';

const SWING_SPAN = 2;

/** Aligne un indicateur d'une série supérieure sur chaque bougie d'entrée. */
function alignTrend(higher, higherTf, entryCandles, entryTf, fast, slow) {
  const f = ema(higher.map((c) => c.close), fast);
  const s = ema(higher.map((c) => c.close), slow);
  const out = new Int8Array(entryCandles.length);
  let pointer = -1;
  for (let i = 0; i < entryCandles.length; i += 1) {
    const t = entryCandles[i].epochSeconds + entryTf;
    while (pointer + 1 < higher.length && higher[pointer + 1].epochSeconds + higherTf <= t) pointer += 1;
    if (pointer < 0 || !Number.isFinite(f[pointer]) || !Number.isFinite(s[pointer])) { out[i] = 0; continue; }
    out[i] = f[pointer] > s[pointer] ? 1 : -1;
  }
  return out;
}

/**
 * Prépare le contexte d'une série d'entrée.
 * `context` doit contenir les séries supérieures déjà agrégées.
 */
export function prepare(entry, tf, context) {
  const n = entry.length;
  const atrSeries = atr(entry, 14);
  const ema20 = ema(entry.map((c) => c.close), 20);
  const ema21 = ema(entry.map((c) => c.close), 21);
  const ema50 = ema(entry.map((c) => c.close), 50);

  const trendHigh = alignTrend(context.h4, 14400, entry, tf, 50, 200);
  const trendMid = alignTrend(context.h1, 3600, entry, tf, 21, 50);

  // Swings confirmés seulement SWING_SPAN bougies plus tard.
  const swingHighAt = new Int32Array(n).fill(-1);
  const swingLowAt = new Int32Array(n).fill(-1);
  const levelsHigh = new Float64Array(n).fill(NaN);
  const levelsLow = new Float64Array(n).fill(NaN);

  let lastHigh = -1;
  let lastLow = -1;
  let highLevel = NaN;
  let lowLevel = NaN;

  for (let i = 0; i < n; i += 1) {
    const j = i - SWING_SPAN;
    if (j - SWING_SPAN >= 0 && j + SWING_SPAN < n) {
      const h = entry[j].high;
      const l = entry[j].low;
      let isHigh = true;
      let isLow = true;
      for (let k = 1; k <= SWING_SPAN; k += 1) {
        if (entry[j - k].high >= h || entry[j + k].high >= h) isHigh = false;
        if (entry[j - k].low <= l || entry[j + k].low <= l) isLow = false;
      }
      if (isHigh) { lastHigh = j; highLevel = h; }
      if (isLow) { lastLow = j; lowLevel = l; }
    }
    swingHighAt[i] = lastHigh;
    swingLowAt[i] = lastLow;
    levelsHigh[i] = highLevel;
    levelsLow[i] = lowLevel;
  }

  // Cassures et changements de caractère.
  const bosDir = new Int8Array(n);
  const chochDir = new Int8Array(n);
  let trend = 0;
  for (let i = 1; i < n; i += 1) {
    const up = Number.isFinite(levelsHigh[i]) && entry[i].close > levelsHigh[i] && entry[i - 1].close <= levelsHigh[i];
    const down = Number.isFinite(levelsLow[i]) && entry[i].close < levelsLow[i] && entry[i - 1].close >= levelsLow[i];
    if (up) {
      bosDir[i] = 1;
      if (trend === -1) chochDir[i] = 1;
      trend = 1;
    } else if (down) {
      bosDir[i] = -1;
      if (trend === 1) chochDir[i] = -1;
      trend = -1;
    }
  }

  return { entry, tf, n, atrSeries, ema20, ema21, ema50, trendHigh, trendMid, swingHighAt, swingLowAt, levelsHigh, levelsLow, bosDir, chochDir };
}

/** Égalité de deux extrêmes : deux swings proches, non encore balayés. */
function equalLevels(ctx, i, type) {
  const span = 60;
  const tolerance = 0.05 * ctx.atrSeries[i];
  const target = type === 'high' ? ctx.levelsHigh : ctx.levelsLow;
  const found = [];
  for (let k = i - 1; k >= Math.max(0, i - span); k -= 1) {
    if (Number.isFinite(target[k]) && !found.some((f) => Math.abs(f - target[k]) < tolerance)) found.push(target[k]);
    if (found.length >= 2) break;
  }
  if (found.length < 2) return null;
  return Math.abs(found[0] - found[1]) <= tolerance ? Math.max(...found) : null;
}

/**
 * Détecte un signal pour un concept donné à la bougie i.
 * Retourne { dir: 1|-1, reason } ou null.
 */
export function detect(concept, ctx, i) {
  const { entry, atrSeries: a, ema20: e20, trendHigh, trendMid, levelsHigh, levelsLow, bosDir, chochDir } = ctx;
  if (i < 60 || !Number.isFinite(a[i]) || a[i] <= 0) return null;
  const bar = entry[i];
  const prev = entry[i - 1];
  const atrValue = a[i];

  switch (concept) {
    case 'MTF_TREND': {
      if (trendHigh[i] === 1 && trendMid[i] === 1 && bar.close > e20[i] && prev.close <= e20[i - 1]) {
        return { dir: 1, reason: 'H4 et H1 haussiers, clôture au-dessus de l’EMA20' };
      }
      if (trendHigh[i] === -1 && trendMid[i] === -1 && bar.close < e20[i] && prev.close >= e20[i - 1]) {
        return { dir: -1, reason: 'H4 et H1 baissiers, clôture sous l’EMA20' };
      }
      return null;
    }

    case 'BOS': {
      if (bosDir[i] === 1) return { dir: 1, reason: `clôture au-dessus du dernier sommet ${levelsHigh[i].toFixed(2)}` };
      if (bosDir[i] === -1) return { dir: -1, reason: `clôture sous le dernier creux ${levelsLow[i].toFixed(2)}` };
      return null;
    }

    case 'CHOCH': {
      if (chochDir[i] === 1) return { dir: 1, reason: 'première cassure haussière après une séquence baissière' };
      if (chochDir[i] === -1) return { dir: -1, reason: 'première cassure baissière après une séquence haussière' };
      return null;
    }

    case 'EQH_EQL': {
      const highs = equalLevels(ctx, i, 'high');
      if (highs != null && bar.high > highs && bar.close < highs - 0.1 * atrValue) {
        return { dir: -1, reason: `balayage de sommets égaux à ${highs.toFixed(2)} puis rejet` };
      }
      const lows = equalLevels(ctx, i, 'low');
      if (lows != null && bar.low < lows && bar.close > lows + 0.1 * atrValue) {
        return { dir: 1, reason: `balayage de creux égaux à ${lows.toFixed(2)} puis rejet` };
      }
      return null;
    }

    case 'LIQUIDITY_SWEEP': {
      if (Number.isFinite(levelsHigh[i]) && bar.high > levelsHigh[i] + 0.1 * atrValue && bar.close < levelsHigh[i]) {
        return { dir: -1, reason: `mèche au-dessus de ${levelsHigh[i].toFixed(2)} puis clôture en dessous` };
      }
      if (Number.isFinite(levelsLow[i]) && bar.low < levelsLow[i] - 0.1 * atrValue && bar.close > levelsLow[i]) {
        return { dir: 1, reason: `mèche sous ${levelsLow[i].toFixed(2)} puis clôture au-dessus` };
      }
      return null;
    }

    case 'FALSE_BREAKOUT': {
      if (Number.isFinite(levelsHigh[i - 1]) && prev.close > levelsHigh[i - 1] && bar.close < levelsHigh[i - 1]) {
        return { dir: -1, reason: `cassure de ${levelsHigh[i - 1].toFixed(2)} invalidée dès la clôture suivante` };
      }
      if (Number.isFinite(levelsLow[i - 1]) && prev.close < levelsLow[i - 1] && bar.close > levelsLow[i - 1]) {
        return { dir: 1, reason: `cassure de ${levelsLow[i - 1].toFixed(2)} invalidée dès la clôture suivante` };
      }
      return null;
    }

    case 'BREAKOUT_RETEST': {
      for (let k = 1; k <= 5; k += 1) {
        const j = i - k;
        if (j < 1) break;
        const level = levelsHigh[j];
        if (Number.isFinite(level) && ctx.entry[j].close > level && entry[j - 1].close <= level) {
          const retest = bar.low <= level + 0.1 * atrValue && bar.close > level;
          if (retest) return { dir: 1, reason: `retest de ${level.toFixed(2)} après cassure il y a ${k} bougies` };
          break;
        }
        const lowLevel = levelsLow[j];
        if (Number.isFinite(lowLevel) && ctx.entry[j].close < lowLevel && entry[j - 1].close >= lowLevel) {
          const retest = bar.high >= lowLevel - 0.1 * atrValue && bar.close < lowLevel;
          if (retest) return { dir: -1, reason: `retest de ${lowLevel.toFixed(2)} après cassure il y a ${k} bougies` };
          break;
        }
      }
      return null;
    }

    case 'DOUBLE_CLOSE_BREAK': {
      const lh = levelsHigh[i];
      if (Number.isFinite(lh) && bar.close > lh && prev.close > lh && entry[i - 2].close <= lh) {
        return { dir: 1, reason: `deux clôtures au-dessus de ${lh.toFixed(2)}` };
      }
      const ll = levelsLow[i];
      if (Number.isFinite(ll) && bar.close < ll && prev.close < ll && entry[i - 2].close >= ll) {
        return { dir: -1, reason: `deux clôtures sous ${ll.toFixed(2)}` };
      }
      return null;
    }

    case 'SR_ZONE_REJECTION': {
      const hi = levelsHigh[i];
      const lo = levelsLow[i];
      if (!Number.isFinite(hi) || !Number.isFinite(lo) || hi <= lo) return null;
      if (bar.high >= hi - 0.2 * atrValue && bar.close < hi - 0.1 * atrValue) {
        return { dir: -1, reason: `rejet de la zone haute ${hi.toFixed(2)}` };
      }
      if (bar.low <= lo + 0.2 * atrValue && bar.close > lo + 0.1 * atrValue) {
        return { dir: 1, reason: `rejet de la zone basse ${lo.toFixed(2)}` };
      }
      return null;
    }

    default:
      return null;
  }
}

export function sessionOfUtc(epoch) {
  const hour = new Date(epoch * 1000).getUTCHours();
  if (hour >= 7 && hour < 16) return 'LONDRES';
  if (hour >= 12 && hour < 21) return 'NEWYORK';
  return 'AUTRE';
}
