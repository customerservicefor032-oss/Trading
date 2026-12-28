/**
 * Score v2 — recalibrage en ombre du score existant.
 *
 * Le score v1 sature : tendance 40/40 et M15 30/30 sont remplis dès qu'une
 * pente un peu tenace existe, parce qu'ils sont normalisés par 1,5 × ATR et
 * 0,75 × ATR M15. Mesuré sur 155 note-observations : moyenne 37,8/40 et
 * 26,5/30 dans la tranche 50-59, c'est-à-dire déjà quasi pleins.
 *
 * v2 garde la même forme mais divise deux fois plus dur (3 × ATR et
 * 1,5 × ATR M15, momentum sur 1 × ATR), pour que les gros postes ne se
 * remplissent qu'avec une pente réelle. Il n'est jamais utilisé pour décider :
 * il est journalisé à côté de v1 pour comparer leur R par tranche.
 */

export const SCORE_V2_DEFAULTS = {
  trendDivisor: 3,
  m15Divisor: 1.5,
  macdDivisor: 1,
};

const points = (ratio, max) => Math.round(Math.min(Math.max(ratio, 0), 1) * max);

export function scoreV2({ direction, atrValue, m15Atr, snapshot, settings = {}, options = {} }) {
  const opt = { ...SCORE_V2_DEFAULTS, ...options };
  const sign = direction === 'BUY' ? 1 : -1;
  const atr = Number(atrValue) || 0;
  if (!(atr > 0)) return { total: null, components: [] };

  const trendStep = (sign * (snapshot.emaSlow - snapshot.emaTrend)) / Math.max(atr * opt.trendDivisor, 1e-9);
  const m15Ref = (Number.isFinite(m15Atr) ? m15Atr : atr) * opt.m15Divisor;
  const m15Step = (sign * (snapshot.m15Fast - snapshot.m15Slow)) / Math.max(m15Ref, 1e-9);
  const macdStep = Math.max(0, sign * snapshot.macdHist) / Math.max(atr * opt.macdDivisor, 1e-9);

  const [rsiMin, rsiMax] = direction === 'BUY'
    ? [settings.rsiBuyMin ?? 52, settings.rsiBuyMax ?? 70]
    : [settings.rsiSellMin ?? 30, settings.rsiSellMax ?? 48];
  const center = (rsiMin + rsiMax) / 2;
  const half = Math.max((rsiMax - rsiMin) / 2, 1e-9);
  const rsiQuality = 1 - Math.abs(snapshot.rsi - center) / half;

  const adxMin = settings.adxMin ?? 20;
  const adxHardMin = settings.adxHardMin ?? 12;
  const penalty = snapshot.adx >= adxMin
    ? 0
    : Math.min(20, Math.round(((adxMin - snapshot.adx) / Math.max(adxMin - adxHardMin, 1e-9)) * 20));

  const components = [
    { label: `Tendance M5 (÷ ${opt.trendDivisor} ATR)`, points: points(trendStep, 40), maxPoints: 40 },
    { label: `Confirmation M15 (÷ ${opt.m15Divisor} ATR M15)`, points: points(m15Step, 30), maxPoints: 30 },
    { label: 'Momentum (MACD)', points: points(macdStep, 20), maxPoints: 20 },
    { label: 'RSI', points: points(rsiQuality, 10), maxPoints: 10 },
  ];
  if (penalty > 0) components.push({ label: `ADX faible (${snapshot.adx.toFixed(1)})`, points: -penalty, maxPoints: 0 });

  const total = Math.min(Math.max(components.reduce((s, c) => s + c.points, 0), 0), 100);
  return { total, components };
}
