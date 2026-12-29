/**
 * Téléchargement XAUT/USD 15 min (Bitfinex) — série longue pour test hors échantillon.
 *
 *   node research/gold/fetch-xaut.mjs
 *
 * XAUT est un jeton adossé à l'or, PAS le XAUUSD au comptant : écart médian
 * mesuré -0,28 % vs Deriv. Sert uniquement de série de contrôle multi-années.
 *
 * Format Bitfinex : [timestamp, open, close, high, low, volume] — vérifié.
 */

import { gzipSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'data', 'xaut-m15.json.gz');
const START = Date.UTC(2020, 0, 1);
const END = Date.now();

const all = new Map();
let cursor = START;
let requests = 0;

while (cursor < END) {
  const url = `https://api-pub.bitfinex.com/v2/candles/trade:15m:tXAUT:USD/hist?limit=10000&sort=1&start=${cursor}&end=${END}`;
  let rows;
  try {
    const response = await fetch(url);
    rows = await response.json();
  } catch {
    break;
  }
  if (!Array.isArray(rows) || !rows.length) break;

  for (const [ts, open, close, high, low] of rows) {
    if (high < Math.max(open, close) - 1e-9 || low > Math.min(open, close) + 1e-9) continue;
    all.set(Math.floor(ts / 1000), [Math.floor(ts / 1000), open, high, low, close]);
  }

  requests += 1;
  const last = rows[rows.length - 1][0];
  process.stdout.write(`\r  ${all.size} bougies · ${requests} requêtes · ${new Date(last).toISOString().slice(0, 10)}`);
  if (rows.length < 10000) break;
  if (last <= cursor) break;
  cursor = last + 900000;
  await new Promise((r) => setTimeout(r, 400));
}

const out = [...all.values()].sort((a, b) => a[0] - b[0]);
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, gzipSync(JSON.stringify(out)));

const span = (out.at(-1)[0] - out[0][0]) / 86400000;
console.log(`\n\n${out.length} bougies M15 · ${(span / 365.25).toFixed(1)} ans`);
console.log(`du ${new Date(out[0][0]).toISOString()} au ${new Date(out.at(-1)[0]).toISOString()}`);
console.log(`densité : ${(out.length / span).toFixed(1)} bougies/jour (24 h/24, week-end inclus)`);
