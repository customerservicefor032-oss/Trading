/**
 * Téléchargement de l'historique M5 BTC/USD (Bitstamp, API publique).
 *
 *   node research/btc/fetch.mjs [jours]
 *
 * Reprenable. Écrit research/btc/data/bitstamp-m5.json.gz ([epoch, o, h, l, c]).
 * Source de recherche uniquement : ce n'est pas le flux Weltrade.
 */

import { gzipSync, gunzipSync } from 'node:zlib';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'research', 'btc', 'data', 'bitstamp-m5.json.gz');
const DAYS = Number(process.argv[2] || 1095);
const STEP = 300;
const LIMIT = 1000;
const now = Math.floor(Date.now() / 1000);
const earliest = now - DAYS * 86400;

const byEpoch = new Map();
if (existsSync(OUT)) {
  for (const row of JSON.parse(gunzipSync(readFileSync(OUT)).toString())) byEpoch.set(row[0], row);
  console.log(`reprise : ${byEpoch.size} bougies`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function window(start) {
  const url = `https://www.bitstamp.net/api/v2/ohlc/btcusd/?step=${STEP}&limit=${LIMIT}&start=${start}`;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const json = await response.json();
      return json.data?.ohlc || [];
    } catch (error) {
      if (attempt === 3) return [];
      await sleep(1500 * (attempt + 1));
    }
  }
  return [];
}

let cursor = earliest;
let requests = 0;
let empty = 0;
while (cursor < now && empty < 3) {
  const rows = await window(cursor);
  requests += 1;
  if (!rows.length) {
    empty += 1;
    cursor += LIMIT * STEP;
    await sleep(400);
    continue;
  }
  empty = 0;
  for (const row of rows) {
    const epoch = Number(row.timestamp);
    if (epoch >= earliest && epoch <= now) {
      byEpoch.set(epoch, [epoch, Number(row.open), Number(row.high), Number(row.low), Number(row.close)]);
    }
  }
  const lastEpoch = Number(rows.at(-1).timestamp);
  cursor = Math.max(lastEpoch + STEP, cursor + LIMIT * STEP);
  process.stdout.write(`\r  ${byEpoch.size} bougies · ${requests} requêtes`);
  await sleep(280);
}

const out = [...byEpoch.values()].sort((a, b) => a[0] - b[0]);
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, gzipSync(JSON.stringify(out)));
const span = (out.at(-1)[0] - out[0][0]) / 86400;
console.log(`\n\n${out.length} bougies M5 · ${span.toFixed(0)} jours`);
console.log(`du ${new Date(out[0][0] * 1000).toISOString()} au ${new Date(out.at(-1)[0] * 1000).toISOString()}`);
console.log(`couverture : ${((out.length / (span * 288)) * 100).toFixed(1)} %`);
