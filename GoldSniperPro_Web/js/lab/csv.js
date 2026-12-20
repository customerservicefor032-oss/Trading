/**
 * Parseur CSV MetaTrader 5 — version navigateur.
 *
 * Portage fidèle de research/mt5-import/import.mjs (mêmes règles, mêmes
 * tolérances). Le fichier de recherche reste la référence ; celui-ci est
 * autonome pour que le PWA soit déployable seul.
 *
 * Ne complète jamais une bougie manquante.
 */

export const TIMEFRAMES = { M5: 300, M15: 900, H1: 3600, H4: 14400 };

function detectDelimiter(line) {
  const counts = [
    ['\t', (line.match(/\t/g) || []).length],
    [';', (line.match(/;/g) || []).length],
    [',', (line.match(/,/g) || []).length],
  ];
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : '\t';
}

const splitLine = (line, delimiter) => line.split(delimiter).map((v) => v.trim().replace(/^"|"$/g, ''));

const looksLikeHeader = (cells) => cells.some((c) => /[a-zA-Z]{3,}/.test(c) && !/^\d/.test(c));

function makeNumberParser(delimiter) {
  return (value) => {
    if (value === undefined || value === '') return NaN;
    let v = String(value).trim();
    if (delimiter !== ',' && /^\d+,\d+$/.test(v)) v = v.replace(',', '.');
    return Number(v);
  };
}

function parseStamp(dateCell, timeCell) {
  const dateText = String(dateCell).replace(/[./]/g, '-');
  const timeText = timeCell === undefined ? '00:00:00' : String(timeCell);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) return NaN;
  const combined = `${dateText}T${timeText}`;
  const withSeconds = /^\d{2}:\d{2}$/.test(timeText) ? `${combined}:00` : combined;
  const ms = Date.parse(`${withSeconds}Z`);
  return Number.isFinite(ms) ? ms : NaN;
}

/**
 * @param {string} text contenu du fichier
 * @param {{tfSeconds:number, tzOffsetHours:number}} options
 */
export function parseCsv(text, { tfSeconds, tzOffsetHours }) {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 3) {
    return { candles: [], rejected: [], meta: { error: 'fichier trop court pour être un export de bougies' } };
  }

  const delimiter = detectDelimiter(lines[0]);
  const firstCells = splitLine(lines[0], delimiter);
  const header = looksLikeHeader(firstCells) ? firstCells.map((c) => c.toLowerCase()) : null;
  const start = header ? 1 : 0;

  const findColumn = (patterns, fallback) => {
    if (!header) return fallback;
    for (let i = 0; i < header.length; i += 1) {
      if (patterns.some((p) => header[i].includes(p))) return i;
    }
    return fallback;
  };

  const col = {
    date: findColumn(['date'], 0),
    time: findColumn(['time'], 1),
    open: findColumn(['open'], 2),
    high: findColumn(['high'], 3),
    low: findColumn(['low'], 4),
    close: findColumn(['close'], 5),
    tickVolume: findColumn(['tickvol', 'tick_vol'], 6),
    volume: findColumn(['volume', 'vol'], 7),
    spread: findColumn(['spread'], 8),
  };

  const num = makeNumberParser(delimiter);
  const rejected = [];
  const rows = [];

  for (let i = start; i < lines.length; i += 1) {
    const cells = splitLine(lines[i], delimiter);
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
      epoch: Math.floor(localMs / 1000) - tzOffsetHours * 3600,
      open,
      high,
      low,
      close,
      tickVolume: Number.isFinite(num(cells[col.tickVolume])) ? num(cells[col.tickVolume]) : null,
      volume: Number.isFinite(num(cells[col.volume])) ? num(cells[col.volume]) : null,
      spread: Number.isFinite(num(cells[col.spread])) ? num(cells[col.spread]) : null,
    });
  }

  rows.sort((a, b) => a.epoch - b.epoch);

  return {
    candles: rows,
    rejected,
    meta: {
      delimiter: delimiter === '\t' ? 'tabulation' : delimiter,
      header: header ? header.join(' | ') : 'aucun',
      totalLines: lines.length - start,
      tfSeconds,
    },
  };
}
