/**
 * Contrôles qualité — version navigateur.
 *
 * Portage fidèle de research/mt5-import/import.mjs. Mêmes contrôles, mêmes
 * seuils, mêmes noms de champs. Aucune bougie n'est ajoutée ni corrigée :
 * les trous sont mesurés, jamais comblés.
 */

/**
 * @param {Array} candles bougies triées {epoch, open, high, low, close, spread}
 * @param {number} tfSeconds
 * @param {{now?:number, rejected?:Array}} options
 */
export function analyse(candles, tfSeconds, { now = Math.floor(Date.now() / 1000), rejected = [] } = {}) {
  if (!candles.length) {
    return { empty: true, issues: ['aucune bougie exploitable'] };
  }

  const duplicates = [];
  const seen = new Set();
  for (const c of candles) {
    if (seen.has(c.epoch)) duplicates.push(new Date(c.epoch * 1000).toISOString());
    seen.add(c.epoch);
  }

  const misaligned = candles.filter((c) => c.epoch % tfSeconds !== 0);
  const incoherent = candles.filter((c) => c.high < c.low
    || c.high < Math.max(c.open, c.close) - 1e-9
    || c.low > Math.min(c.open, c.close) + 1e-9
    || c.open <= 0 || c.close <= 0);
  const flat = candles.filter((c) => c.high === c.low && c.high === c.open && c.high === c.close);
  const unclosed = candles.filter((c) => c.epoch + tfSeconds > now);

  const gaps = [];
  for (let i = 1; i < candles.length; i += 1) {
    const delta = candles[i].epoch - candles[i - 1].epoch;
    if (delta > tfSeconds) gaps.push({ from: candles[i - 1].epoch, to: candles[i].epoch, missing: delta / tfSeconds - 1 });
  }

  const first = candles[0].epoch;
  const last = candles[candles.length - 1].epoch;
  const spanDays = (last - first) / 86400;
  const expected = Math.floor((spanDays * 86400) / tfSeconds) + 1;
  const coverage = (candles.length / expected) * 100;

  const weeklyOpens = [];
  for (let i = 1; i < candles.length; i += 1) {
    if (candles[i].epoch - candles[i - 1].epoch > 24 * 3600) {
      const d = new Date(candles[i].epoch * 1000);
      weeklyOpens.push({ month: d.getUTCMonth() + 1, hour: d.getUTCHours(), minute: d.getUTCMinutes(), weekday: d.getUTCDay() });
    }
  }
  const byMonth = {};
  for (const w of weeklyOpens) {
    const key = `${String(w.month).padStart(2, '0')} ${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')} j${w.weekday}`;
    byMonth[key] = (byMonth[key] || 0) + 1;
  }

  const spreadValues = candles.map((c) => c.spread).filter((v) => v !== null && v !== undefined);
  let spread = null;
  if (spreadValues.length) {
    const sorted = [...spreadValues].sort((a, b) => a - b);
    spread = {
      n: sorted.length,
      min: sorted[0],
      median: sorted[Math.floor(sorted.length / 2)],
      p95: sorted[Math.floor(sorted.length * 0.95)],
      max: sorted[sorted.length - 1],
    };
  }

  const issues = [];
  if (duplicates.length) issues.push(`${duplicates.length} horodatage(s) en double — le fichier contient des lignes répétées`);
  if (misaligned.length) issues.push(`${misaligned.length} bougie(s) hors grille — fuseau ou timeframe incorrect`);
  if (incoherent.length) issues.push(`${incoherent.length} bougie(s) OHLC incohérente(s)`);
  if (unclosed.length) issues.push(`${unclosed.length} bougie(s) non clôturée(s) — la dernière est peut-être en formation`);
  if (coverage < 80) issues.push(`couverture ${coverage.toFixed(1)} % — trous importants`);
  if (rejected.length) issues.push(`${rejected.length} ligne(s) rejetée(s) à la lecture`);

  return {
    empty: false,
    candles: candles.length,
    from: new Date(first * 1000).toISOString(),
    to: new Date(last * 1000).toISOString(),
    days: Math.round(spanDays),
    expectedBars: expected,
    coveragePercent: Number(coverage.toFixed(2)),
    duplicates: duplicates.length,
    duplicateSamples: duplicates.slice(0, 10),
    misaligned: misaligned.length,
    incoherentOhlc: incoherent.length,
    flatCandles: flat.length,
    unclosed: unclosed.length,
    gaps: gaps.length,
    missingBarsTotal: gaps.reduce((s, g) => s + g.missing, 0),
    largestGaps: [...gaps].sort((a, b) => b.missing - a.missing).slice(0, 10).map((g) => ({
      after: new Date(g.from * 1000).toISOString(),
      until: new Date(g.to * 1000).toISOString(),
      missingBars: g.missing,
    })),
    weeklyOpenPattern: byMonth,
    spread,
    issues,
  };
}

/** Un rapport est bloquant s'il reste des défauts structurels. */
export function isBlocking(report) {
  if (report.empty) return true;
  return report.duplicates > 0
    || report.misaligned > 0
    || report.incoherentOhlc > 0
    || report.unclosed > 0
    || report.coveragePercent < 80;
}
