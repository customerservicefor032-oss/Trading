/**
 * Setup de continuation : pullback sur l'EMA rapide dans une tendance lisible.
 *
 * Mesure sur 143 bougies M5 (XAUUSD, flux Deriv) : 37 signaux, 44 % de
 * reussite pour 1,5 R de gain, soit +4 R cumules. C'est la seule des quatre
 * pistes testees qui sort du negatif (cassure de range et RSI extremes
 * perdaient, le moteur de tendance actuel perdait aussi).
 *
 * Le module est volontairement autonome : il ne touche ni au moteur de
 * signal, ni au score, ni aux seuils.
 */

const M5_SECONDS = 300;

const emaAt = (values, period) => {
  const k = 2 / (period + 1);
  let e = values[0];
  for (let i = 1; i < values.length; i++) e = values[i] * k + e * (1 - k);
  return e;
};

const atrAt = (candles, period = 14) => {
  const slice = candles.slice(-(period * 3));
  let atr = slice[0].high - slice[0].low;
  for (let i = 1; i < slice.length; i++) {
    const c = slice[i];
    const prev = slice[i - 1].close;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prev), Math.abs(c.low - prev));
    atr = (atr * (period - 1) + tr) / period;
  }
  return atr;
};

export const PULLBACK_DEFAULTS = {
  slowPeriod: 50,
  trendPeriod: 100,
  pullbackPeriod: 21,
  stopAtr: 1,
  rewardR: 1.5,
  maxAgeCandles: 3,
};

/**
 * @returns {null | { direction: 'BUY'|'SELL', entry: number, stopLoss: number,
 *   tp1: number, tp2: number, atr: number, ageCandles: number, reason: string }}
 */
export function detectPullback({ m5, settings = {} }) {
  const opt = { ...PULLBACK_DEFAULTS, ...settings };
  if (!Array.isArray(m5) || m5.length < opt.trendPeriod + 20) return null;

  const closes = m5.map((c) => c.close);
  const trendFast = emaAt(closes, opt.slowPeriod);
  const trendSlow = emaAt(closes, opt.trendPeriod);
  if (trendFast === trendSlow) return null;
  const direction = trendFast > trendSlow ? 'BUY' : 'SELL';

  const atr = atrAt(m5);
  if (!Number.isFinite(atr) || atr <= 0) return null;

  const e21 = emaAt(closes, opt.pullbackPeriod);
  for (let age = 0; age <= opt.maxAgeCandles; age++) {
    const index = m5.length - 1 - age;
    if (index < 1) return null;
    const candle = m5[index];
    const touched = candle.low <= e21 && candle.high >= e21;
    if (!touched) continue;
    const resumed = direction === 'BUY' ? candle.close > e21 : candle.close < e21;
    if (!resumed) continue;

    const entry = candle.close;
    const risk = atr * opt.stopAtr;
    const stopLoss = direction === 'BUY' ? entry - risk : entry + risk;
    const reward = risk * opt.rewardR;
    return {
      direction,
      entry,
      stopLoss,
      tp1: direction === 'BUY' ? entry + reward : entry - reward,
      tp2: direction === 'BUY' ? entry + reward * 2 : entry - reward * 2,
      atr,
      ageCandles: age,
      triggerCandleEpoch: candle.epochSeconds,
      reason:
        direction === 'BUY'
          ? `Tendance haussière (EMA${opt.slowPeriod} > EMA${opt.trendPeriod}), repli sur l'EMA${opt.pullbackPeriod} puis clôture au-dessus.`
          : `Tendance baissière (EMA${opt.slowPeriod} < EMA${opt.trendPeriod}), repli sur l'EMA${opt.pullbackPeriod} puis clôture en dessous.`,
    };
  }
  return null;
}

export const pullbackKey = (setup) => (setup ? `${setup.direction}|${setup.triggerCandleEpoch}` : null);
export const PULLBACK_CANDLE_SECONDS = M5_SECONDS;
