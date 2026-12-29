#!/usr/bin/env node
/**
 * Import d'un export CSV MetaTrader 5 — contrôle qualité.
 *
 *   node research/mt5-import/import.mjs \
 *     --file XAUUSD_M15.csv --tf M15 --symbol XAUUSD \
 *     --tz-offset 2 [--tz-name "GMT+2 hiver / GMT+3 été"]
 *
 * Ce script ne complète JAMAIS une donnée manquante. Il constate, mesure,
 * et refuse ce qui n'est pas conforme.
 *
 * Sorties dans research/mt5-import/out/ :
 *   raw/            copie immuable du fichier d'origine
 *   <symbol>-<tf>-<hash>.json.gz   série normalisée en UTC
 *   <symbol>-<tf>-<hash>.quality.json / .quality.md
 *   manifest.json   registre des empreintes
 */

import { createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync,
} from 'node:fs';
import { gzipSync } from 'node:zlib';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');
const RAW = join(OUT, 'raw');

const TIMEFRAMES = { M5: 300, M15: 900, H1: 3600, H4: 14400 };

/* ---------------- arguments ---------------- */

function args() {
  const out = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith('--')) {
      out[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true;
      if (out[argv[i].slice(2)] !== true) i += 1;
    }
  }
  return out;
}

const opt = args();
if (!opt.file || !opt.tf) {
  console.error('usage : node import.mjs --file <csv> --tf <M5|M15|H1|H4> --symbol XAUUSD --tz-offset <heures> [--tz-name "..."]');
  process.exit(2);
}
const tfName = String(opt.tf).toUpperCase();
if (!TIMEFRAMES[tfName]) {
  console.error(`timeframe inconnu : ${opt.tf}. Valeurs acceptées : ${Object.keys(TIMEFRAMES).join(', ')}`);
  process.exit(2);
}
if (opt['tz-offset'] === undefined) {
  console.error('REFUS : le décalage horaire du serveur est obligatoire (--tz-offset).');
  console.error('MT5 exporte en heure serveur, pas en UTC. Sans ce paramètre, les sessions');
  console.error('et les horaires seraient faux. Aucune valeur n\'est devinée.');
  process.exit(2);
}
const tzOffset = Number(opt['tz-offset']);
const tfSeconds = TIMEFRAMES[tfName];
const symbol = String(opt.symbol || 'XAUUSD');

/* ---------------- lecture brute ---------------- */

const rawPath = opt.file;
if (!existsSync(rawPath)) {
  console.error(`fichier introuvable : ${rawPath}`);
  process.exit(2);
}
const rawBuffer = readFileSync(rawPath);
const rawHash = createHash('sha256').update(rawBuffer).digest('hex');

let text = rawBuffer.toString('utf8');
if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);

if (lines.length < 3) {
  console.error('fichier trop court pour être un export de bougies.');
  process.exit(2);
}

/* ---------------- détection du format ---------------- */

const delimiterFor = (line) => {
  const counts = [
    ['\t', (line.match(/\t/g) || []).length],
    [';', (line.match(/;/g) || []).length],
    [',', (line.match(/,/g) || []).length],
  ];
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : '\t';
};
const delimiter = delimiterFor(lines[0]);

const splitLine = (line) => line.split(delimiter).map((v) => v.trim().replace(/^"|"$/g, ''));

const looksLikeHeader = (cells) => cells.some((c) => /[a-zA-Z]{3,}/.test(c) && !/^\d/.test(c));

let header = null;
let start = 0;
if (looksLikeHeader(splitLine(lines[0]))) {
  header = splitLine(lines[0]).map((c) => c.toLowerCase());
  start = 1;
}

const findColumn = (patterns, fallback) => {
  if (!header) return fallback;
  for (let i = 0; i < header.length; i += 1) {
    if (patterns.some((p) => header[i].includes(p))) return i;
  }
  return fallback;
};

const col = {
  date: findColumn(['date', 'time'], 0),
  time: findColumn(['time'], 1),
  open: findColumn(['open'], 2),
  high: findColumn(['high'], 3),
  low: findColumn(['low'], 4),
  close: findColumn(['close'], 5),
  tickVolume: findColumn(['tickvol', 'tick_vol'], 6),
  volume: findColumn(['volume', 'vol'], 7),
  spread: findColumn(['spread'], 8),
};

const num = (value) => {
  if (value === undefined || value === '') return NaN;
  let v = String(value).trim();
  if (delimiter !== ',' && /^\d+,\d+$/.test(v)) v = v.replace(',', '.');
  return Number(v);
};

const parseStamp = (dateCell, timeCell) => {
  const dateText = String(dateCell).replace(/[./]/g, '-');
  const timeText = timeCell === undefined ? '00:00:00' : String(timeCell);
  const combined = /^\d{4}-\d{2}-\d{2}$/.test(dateText) ? `${dateText}T${timeText}` : null;
  if (!combined) return NaN;
  const withSeconds = /^\d{2}:\d{2}$/.test(timeText) ? `${combined}:00` : combined;
  const ms = Date.parse(`${withSeconds}Z`);
  return Number.isFinite(ms) ? ms : NaN;
};

/* ---------------- extraction ---------------- */

const rows = [];
const rejected = [];
for (let i = start; i < lines.length; i += 1) {
  const cells = splitLine(lines[i]);
  if (cells.length < 5) { rejected.push({ line: i + 1, reason: 'moins de 5 colonnes' }); continue; }
  const localMs = parseStamp(cells[col.date], cells[col.time]);
  const open = num(cells[col.open]);
  const high = num(cells[col.high]);
  const low = num(cells[col.low]);
  const close = num(cells[col.close]);
  if (!Number.isFinite(localMs) || [open, high, low, close].some((v) => !Number.isFinite(v))) {
    rejected.push({ line: i + 1, reason: 'date ou prix illisible' });
    continue;
  }
  rows.push({
    localMs,
    open,
    high,
    low,
    close,
    tickVolume: Number.isFinite(num(cells[col.tickVolume])) ? num(cells[col.tickVolume]) : null,
    volume: Number.isFinite(num(cells[col.volume])) ? num(cells[col.volume]) : null,
    spread: Number.isFinite(num(cells[col.spread])) ? num(cells[col.spread]) : null,
  });
}

if (!rows.length) {
  console.error('aucune ligne exploitable.');
  process.exit(2);
}

/* ---------------- conversion en UTC ---------------- */

const toUtc = (localMs) => Math.floor(localMs / 1000) - tzOffset * 3600;
const candles = rows.map((r) => ({ epoch: toUtc(r.localMs), ...r })).sort((a, b) => a.epoch - b.epoch);

/* ---------------- contrôles ---------------- */

const issues = [];
const now = Math.floor(Date.now() / 1000);

const duplicates = [];
const seen = new Map();
for (const c of candles) {
  if (seen.has(c.epoch)) duplicates.push(new Date(c.epoch * 1000).toISOString());
  seen.set(c.epoch, c);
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
const expected = Math.floor(spanDays * 86400 / tfSeconds) + 1;
const coverage = (candles.length / expected) * 100;

// Structure hebdomadaire : révèle le fuseau réel et la présence d'un changement d'heure.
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

if (duplicates.length) issues.push(`${duplicates.length} horodatage(s) en double — le fichier contient des lignes répétées`);
if (misaligned.length) issues.push(`${misaligned.length} bougie(s) hors grille ${tfName} — fuseau ou timeframe incorrect`);
if (incoherent.length) issues.push(`${incoherent.length} bougie(s) OHLC incohérente(s)`);
if (unclosed.length) issues.push(`${unclosed.length} bougie(s) non clôturée(s) — la dernière est peut-être en formation`);
if (coverage < 80) issues.push(`couverture ${coverage.toFixed(1)} % — trous importants`);
if (rejected.length) issues.push(`${rejected.length} ligne(s) rejetée(s) à la lecture`);

const spreadValues = candles.map((c) => c.spread).filter((v) => v !== null);
const spreadStats = spreadValues.length ? {
  n: spreadValues.length,
  min: Math.min(...spreadValues),
  median: [...spreadValues].sort((a, b) => a - b)[Math.floor(spreadValues.length / 2)],
  p95: [...spreadValues].sort((a, b) => a - b)[Math.floor(spreadValues.length * 0.95)],
  max: Math.max(...spreadValues),
} : null;

/* ---------------- sorties ---------------- */

mkdirSync(RAW, { recursive: true });
const rawCopy = join(RAW, `${symbol}-${tfName}-${rawHash.slice(0, 12)}${basename(rawPath).endsWith('.csv') ? '.csv' : '.raw'}`);
if (!existsSync(rawCopy)) copyFileSync(rawPath, rawCopy);

const canonical = candles.map((c) => [c.epoch, c.open, c.high, c.low, c.close]);
const canonicalBuffer = gzipSync(JSON.stringify(canonical));
const canonicalHash = createHash('sha256').update(JSON.stringify(canonical.map((r) => r[0]))).digest('hex');
const baseName = `${symbol}-${tfName}-${rawHash.slice(0, 12)}`;
writeFileSync(join(OUT, `${baseName}.json.gz`), canonicalBuffer);

const report = {
  importedAt: new Date().toISOString(),
  source: {
    file: basename(rawPath),
    rawCopy,
    rawSha256: rawHash,
    delimiter: delimiter === '\t' ? 'tabulation' : delimiter,
    header: header ? header.join(' | ') : 'aucun',
    rejectedLines: rejected.slice(0, 20),
    rejectedCount: rejected.length,
  },
  series: {
    symbol,
    timeframe: tfName,
    tfSeconds,
    timezoneOffsetHours: tzOffset,
    timezoneName: opt['tz-name'] || null,
    candles: candles.length,
    from: new Date(first * 1000).toISOString(),
    to: new Date(last * 1000).toISOString(),
    days: Math.round(spanDays),
    expectedBars: expected,
    coveragePercent: Number(coverage.toFixed(2)),
    canonicalSha256: canonicalHash,
    canonicalFile: `${baseName}.json.gz`,
  },
  quality: {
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
    spread: spreadStats,
    issues,
  },
};

writeFileSync(join(OUT, `${baseName}.quality.json`), JSON.stringify(report, null, 2));

const md = [];
md.push(`# Qualité des données — ${symbol} ${tfName}`);
md.push('');
md.push(`Importé le ${report.importedAt}`);
md.push('');
md.push('## Source');
md.push('');
md.push(`| | |`);
md.push(`|---|---|`);
md.push(`| Fichier | \`${report.source.file}\` |`);
md.push(`| SHA-256 brut | \`${rawHash}\` |`);
md.push(`| Séparateur | ${report.source.delimiter} |`);
md.push(`| En-tête | ${report.source.header} |`);
md.push(`| Lignes rejetées | ${report.source.rejectedCount} |`);
md.push('');
md.push('## Série');
md.push('');
md.push(`| | |`);
md.push(`|---|---|`);
md.push(`| Bougies | ${candles.length} |`);
md.push(`| Période UTC | ${report.series.from} → ${report.series.to} |`);
md.push(`| Durée | ${report.series.days} jours |`);
md.push(`| Couverture | ${report.series.coveragePercent} % |`);
md.push(`| Décalage déclaré | ${tzOffset} h ${opt['tz-name'] ? `(${opt['tz-name']})` : ''} |`);
md.push(`| SHA-256 normalisé | \`${canonicalHash}\` |`);
md.push('');
md.push('## Contrôles');
md.push('');
md.push(`| Contrôle | Résultat |`);
md.push(`|---|---|`);
md.push(`| Doublons | ${duplicates.length} |`);
md.push(`| Hors grille ${tfName} | ${misaligned.length} |`);
md.push(`| OHLC incohérentes | ${incoherent.length} |`);
md.push(`| Bougies plates | ${flat.length} |`);
md.push(`| Bougies non clôturées | ${unclosed.length} |`);
md.push(`| Trous | ${gaps.length} (${report.quality.missingBarsTotal} bougies absentes) |`);
md.push('');
if (spreadStats) {
  md.push('## Spread dans le fichier');
  md.push('');
  md.push(`min ${spreadStats.min} · médiane ${spreadStats.median} · p95 ${spreadStats.p95} · max ${spreadStats.max} (unités du fichier)`);
  md.push('');
}
md.push('## Plus grands trous');
md.push('');
if (report.quality.largestGaps.length) {
  md.push('| Après | Jusqu\'à | Bougies absentes |');
  md.push('|---|---|---|');
  for (const g of report.quality.largestGaps) md.push(`| ${g.after} | ${g.until} | ${g.missingBars} |`);
} else md.push('Aucun.');
md.push('');
md.push('## Ouvertures hebdomadaires observées');
md.push('');
md.push('Révèle le fuseau réel du serveur et la présence d\'un changement d\'heure.');
md.push('');
if (Object.keys(byMonth).length) {
  md.push('| Mois · heure UTC · jour | Occurrences |');
  md.push('|---|---|');
  for (const [k, v] of Object.entries(byMonth).sort()) md.push(`| ${k} | ${v} |`);
} else md.push('Aucune détectée.');
md.push('');
md.push('## Verdict');
md.push('');
if (!issues.length) {
  md.push('**CONFORME** — aucun défaut bloquant détecté.');
} else {
  md.push('**À CORRIGER AVANT TOUT BACKTEST :**');
  md.push('');
  for (const issue of issues) md.push(`- ${issue}`);
}
writeFileSync(join(OUT, `${baseName}.quality.md`), md.join('\n'));

/* manifeste */
const manifestPath = join(OUT, 'manifest.json');
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { entries: [] };
manifest.entries.push({
  importedAt: report.importedAt,
  symbol,
  timeframe: tfName,
  rawFile: basename(rawPath),
  rawSha256: rawHash,
  canonicalSha256: canonicalHash,
  candles: candles.length,
  from: report.series.from,
  to: report.series.to,
  coveragePercent: report.series.coveragePercent,
  issues: issues.length,
});
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

/* ---------------- console ---------------- */

console.log(`\n=== IMPORT ${symbol} ${tfName} ===`);
console.log(`fichier      : ${basename(rawPath)}`);
console.log(`SHA-256 brut : ${rawHash}`);
console.log(`séparateur   : ${delimiter === '\t' ? 'tabulation' : delimiter} · en-tête : ${header ? 'oui' : 'non'}`);
console.log(`bougies      : ${candles.length}`);
console.log(`période UTC  : ${report.series.from} → ${report.series.to} (${report.series.days} jours)`);
console.log(`couverture   : ${coverage.toFixed(1)} %`);
console.log('');
console.log(`doublons ${duplicates.length} · hors grille ${misaligned.length} · OHLC incohérentes ${incoherent.length} · plates ${flat.length} · non clôturées ${unclosed.length}`);
console.log(`trous ${gaps.length} · bougies absentes ${report.quality.missingBarsTotal}`);
if (spreadStats) console.log(`spread fichier : médiane ${spreadStats.median} · p95 ${spreadStats.p95} · max ${spreadStats.max}`);
console.log('');
if (issues.length) {
  console.log('VERDICT : À CORRIGER');
  for (const issue of issues) console.log(`  · ${issue}`);
} else {
  console.log('VERDICT : CONFORME');
}
console.log(`\nrapport : research/mt5-import/out/${baseName}.quality.md`);
