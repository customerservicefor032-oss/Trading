/**
 * Téléchargement de l'historique M5 BTCUSD (flux de référence Deriv cryBTCUSD).
 *
 *   node tests/btc/fetch-history.mjs [jours] [délai_ms]
 *
 * Reprenable : le fichier existant est rechargé, seules les fenêtres
 * incomplètes sont redemandées. Deriv limite fortement le débit : les requêtes
 * sont séquentielles, espacées, et réessayées avec backoff.
 *
 * Écrit tests/btc/data/btc-m5.json.gz (tableau compact [epoch, o, h, l, c]).
 * Aucun ordre n'est envoyé : uniquement des demandes d'historique.
 */

import { createRequire } from 'node:module';
import { gzipSync, gunzipSync } from 'node:zlib';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../push/', import.meta.url));
const { WebSocket } = require('ws');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT_DIR = join(ROOT, 'tests', 'btc', 'data');
const OUT_FILE = join(OUT_DIR, 'btc-m5.json.gz');

const SYMBOL = 'cryBTCUSD';
const ENDPOINT = 'wss://api.derivws.com/trading/v1/options/ws/public';
const GRANULARITY = 300;
const CHUNK = 2000;
const WINDOW_SECONDS = CHUNK * GRANULARITY;
const DAYS = Number(process.argv[2] || 365);
const DELAY_MS = Number(process.argv[3] || 2500);

const now = Math.floor(Date.now() / 1000);
const earliest = now - DAYS * 86400;

const byEpoch = new Map();
if (existsSync(OUT_FILE)) {
  const existing = JSON.parse(gunzipSync(readFileSync(OUT_FILE)).toString());
  for (const row of existing) byEpoch.set(row[0], row);
  console.log(`reprise : ${byEpoch.size} bougies déjà présentes`);
}

/** Fenêtres attendues, de la plus récente à la plus ancienne. */
function windows() {
  const list = [];
  let end = Math.floor(now / GRANULARITY) * GRANULARITY;
  while (end > earliest) {
    const start = Math.max(earliest, end - WINDOW_SECONDS);
    list.push({ start, end, expected: Math.round((end - start) / GRANULARITY) });
    end = start;
  }
  return list;
}

function coverage(window) {
  let count = 0;
  for (let epoch = window.start; epoch < window.end; epoch += GRANULARITY) {
    if (byEpoch.has(epoch)) count += 1;
  }
  return count;
}

const ws = new WebSocket(ENDPOINT);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function requestWindow({ start, end }) {
  return new Promise((resolve) => {
    // Le flux public ne renvoie pas toujours `echo_req` : les requêtes étant
    // strictement séquentielles, la première trame de bougies est la bonne.
    const onMessage = (raw) => {
      const frame = JSON.parse(raw.toString());
      if (!Array.isArray(frame.candles) && !frame.error) return;
      ws.off('message', onMessage);
      clearTimeout(timer);
      if (frame.error) return resolve({ ok: false, reason: frame.error.code });
      resolve({ ok: true, candles: frame.candles });
    };
    const timer = setTimeout(() => {
      ws.off('message', onMessage);
      resolve({ ok: false, reason: 'timeout' });
    }, 30000);
    ws.on('message', onMessage);
    ws.send(
      JSON.stringify({
        ticks_history: SYMBOL,
        start,
        end,
        count: CHUNK,
        granularity: GRANULARITY,
        style: 'candles',
      }),
    );
  });
}

ws.on('open', async () => {
  const list = windows();
  const todo = list.filter((window) => coverage(window) < window.expected - 2);
  console.log(`${list.length} fenêtres · ${todo.length} à compléter · flux de référence Deriv`);

  let done = 0;
  for (const window of todo) {
    let result = await requestWindow(window);
    let attempt = 0;
    while (!result.ok && attempt < 6) {
      attempt += 1;
      await sleep(5000 * attempt);
      result = await requestWindow(window);
    }
    if (!result.ok) {
      console.log(`  fenêtre ${new Date(window.start * 1000).toISOString().slice(0, 10)} ignorée (${result.reason})`);
    } else {
      for (const candle of result.candles) {
        if (candle.epoch >= earliest && candle.epoch <= now) {
          byEpoch.set(candle.epoch, [candle.epoch, candle.open, candle.high, candle.low, candle.close]);
        }
      }
    }
    done += 1;
    process.stdout.write(`\r  ${done}/${todo.length} fenêtres · ${byEpoch.size} bougies`);
    await sleep(DELAY_MS);
  }

  const rows = [...byEpoch.values()].sort((a, b) => a[0] - b[0]);
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(OUT_FILE, gzipSync(JSON.stringify(rows)));

  const spanDays = (rows[rows.length - 1][0] - rows[0][0]) / 86400;
  const expectedTotal = Math.round(spanDays * 288);
  console.log(`\n\n${rows.length} bougies M5 · ${spanDays.toFixed(1)} jours`);
  console.log(`du ${new Date(rows[0][0] * 1000).toISOString()} au ${new Date(rows[rows.length - 1][0] * 1000).toISOString()}`);
  console.log(`couverture : ${((rows.length / expectedTotal) * 100).toFixed(1)} %`);
  console.log(`écrit : ${OUT_FILE}`);
  ws.close();
  process.exit(0);
});

ws.on('error', (error) => {
  console.error('Erreur de connexion :', error.message);
  process.exit(1);
});

setTimeout(() => {
  console.error('Délai global dépassé.');
  process.exit(1);
}, 1500000);
