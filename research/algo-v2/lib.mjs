/**
 * Simulateur unique du laboratoire, avec invariants vérifiés.
 *
 * Règles : une position à la fois, sortie testée avant l'entrée, clôture
 * forcée à la dernière bougie de la PÉRIODE (jamais de la série entière).
 */

export const VARIANTS = ['TP2R', 'TP4R', 'TRAIL2', 'TRAIL3', 'TIME48'];

export function simulate(series, atrValues, signalByIndex, tf, { variant, filter, period }) {
  const maxHold = variant === 'TIME48' ? 48 : Math.round(24 * 3600 / tf);
  const [start, end] = period;
  const trades = [];
  let open = null;

  const startIdx = lowerBound(series, start);
  const endIdx = lowerBound(series, end);

  for (let i = startIdx; i < endIdx; i += 1) {
    if (open) {
      const c = series[i];
      const dir = open.dir;
      const stopHit = dir === 1 ? c.low <= open.stop : c.high >= open.stop;
      const tpHit = open.target !== null && (dir === 1 ? c.high >= open.target : c.low <= open.target);
      const timeUp = i - open.index >= maxHold;
      if (stopHit) { open.exit = open.stop; open.reason = 'STOP'; }
      else if (tpHit) { open.exit = open.target; open.reason = 'TP'; }
      else if (timeUp) { open.exit = c.close; open.reason = 'TEMPS'; }
      if (open.reason) {
        open.grossR = (dir === 1 ? open.exit - open.entry : open.entry - open.exit) / open.risk;
        trades.push(open); open = null;
      } else if (open.trail !== null) {
        open.extreme = dir === 1 ? Math.max(open.extreme, c.high) : Math.min(open.extreme, c.low);
        const trail = open.extreme - dir * open.trail * atrValues[i];
        if ((dir === 1 && trail > open.stop) || (dir === -1 && trail < open.stop)) open.stop = trail;
      }
    }
    if (open) continue;
    const s = signalByIndex.get(i);
    if (!s) continue;
    if (filter === 'H4') { if (s.h4 !== s.dir) continue; }
    else if (typeof filter === 'function') { if (!filter(s)) continue; }
    const a = atrValues[i];
    if (!Number.isFinite(a) || a <= 0) continue;
    open = {
      index: i, dir: s.dir, entry: s.close, risk: s.risk, stop: s.stop,
      extreme: s.close, exit: null, reason: null,
      target: variant === 'TP2R' ? s.tp2 : variant === 'TP4R' ? s.close + s.dir * 4 * s.risk : null,
      trail: variant === 'TRAIL2' ? 2 : variant === 'TRAIL3' ? 3 : null,
    };
  }

  if (open) {
    const c = series[endIdx - 1];
    open.exit = c.close; open.reason = 'FIN_PERIODE';
    open.grossR = (open.dir === 1 ? open.exit - open.entry : open.entry - open.exit) / open.risk;
    trades.push(open);
  }
  return trades;
}

export function lowerBound(series, epoch) {
  let lo = 0, hi = series.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (series[m].epochSeconds < epoch) lo = m + 1; else hi = m; }
  return lo;
}

/** Invariants : un objectif 2 R ne peut produire que des R dans [-1, +2]. */
export function invariants(trades, variant) {
  const violations = [];
  for (const t of trades) {
    if (t.reason === 'STOP' && Math.abs(t.grossR + 1) > 1e-9) violations.push(`STOP à ${t.grossR.toFixed(3)} R`);
    if (t.reason === 'TP' && variant === 'TP2R' && Math.abs(t.grossR - 2) > 1e-9) violations.push(`TP à ${t.grossR.toFixed(3)} R`);
    if (variant === 'TP2R' && (t.grossR < -1.0001 || t.grossR > 2.0001) && t.reason !== 'FIN_PERIODE') {
      violations.push(`${t.reason} hors bornes : ${t.grossR.toFixed(3)} R`);
    }
  }
  return violations;
}

export function stats(rs) {
  if (!rs.length) return { n: 0, win: 0, pf: 0, net: 0, exp: 0, t: 0, dd: 0, worst: 0 };
  const w = rs.filter((r) => r > 0), l = rs.filter((r) => r <= 0);
  const gp = w.reduce((a, b) => a + b, 0), gl = Math.abs(l.reduce((a, b) => a + b, 0));
  const m = rs.reduce((a, b) => a + b, 0) / rs.length;
  const sd = Math.sqrt(rs.reduce((a, b) => a + (b - m) ** 2, 0) / (rs.length - 1));
  let eq = 0, peak = 0, dd = 0, st = 0, worst = 0;
  for (const r of rs) {
    eq += r;
    if (eq > peak) peak = eq;
    if (peak - eq > dd) dd = peak - eq;
    if (r < 0) { st += 1; worst = Math.max(worst, st); } else st = 0;
  }
  return {
    n: rs.length, win: w.length / rs.length,
    pf: gl > 0 ? gp / gl : (gp > 0 ? Infinity : 0),
    net: eq, exp: m, t: sd > 0 ? m / (sd / Math.sqrt(rs.length)) : 0, dd, worst,
  };
}
