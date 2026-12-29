/**
 * Téléchargement XAUUSD M5 depuis Deriv — avec validation stricte des dates.
 *
 *   node research/gold/fetch.mjs [jours]
 *
 * Refuse toute fenêtre qui renvoie des bougies hors de la période demandée
 * (Deriv renvoie silencieusement les bougies récentes au-delà du plafond).
 */

import { gzipSync, gunzipSync } from 'node:zlib';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const WebSocket = require('/workspace/project/push/node_modules/ws');

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'data', 'xauusd-m5.json.gz');
const DAYS = Number(process.argv[2] || 365);
const STEP = 300;
const COUNT = 2000;
const now = Math.floor(Date.now() / 1000);
const earliest = now - DAYS * 86400;

const candles = new Map();
const rejected = [];
let requests = 0;

// Reprise : on garde ce qui a déjà été téléchargé.
if (existsSync(OUT)) {
  for (const row of JSON.parse(gunzipSync(readFileSync(OUT)).toString())) candles.set(row[0], row);
  console.log(`reprise : ${candles.size} bougies`);
}

const ws = new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public');
let reqId = 0;
const pending = new Map();

ws.on('message', (data) => {
  const message = JSON.parse(data);
  if (message.req_id && pending.has(message.req_id)) {
    pending.get(message.req_id)(message);
    pending.delete(message.req_id);
  }
});

function request(endEpoch) {
  return new Promise((resolve, reject) => {
    reqId += 1;
    const id = reqId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({
      ticks_history: 'frxXAUUSD',
      end: endEpoch,
      count: COUNT,
      style: 'candles',
      granularity: STEP,
      req_id: id,
    }));
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('timeout')); } }, 20000);
  });
}

ws.on('open', async () => {
  const oldest = candles.size ? Math.min(...candles.keys()) : now;
  let end = oldest - 300;
  let stop = false;
  let emptyStreak = 0;

  while (!stop) {
    let response;
    try {
      response = await request(end);
    } catch (error) {
      console.log(`\n  échec requête : ${error.message}`);
      break;
    }
    requests += 1;
    if (response.error) {
      if (/rate limit/i.test(response.error.message)) {
        await new Promise((r) => setTimeout(r, 12000));
        continue;
      }
      console.log(`\n  erreur API : ${response.error.message}`);
      break;
    }
    const list = response.candles || [];
    if (!list.length) {
      // Plage sans cotation (week-end, jour férié) : on recule d'un jour.
      emptyStreak += 1;
      if (emptyStreak > 10) break;
      end -= 86400;
      await new Promise((r) => setTimeout(r, 400));
      continue;
    }
    emptyStreak = 0;

    const first = list[0].epoch;
    const last = list[list.length - 1].epoch;

    // Détection du renvoi silencieux : une fenêtre demandée loin dans le passé
    // qui ne contient que des bougies récentes est refusée.
    if (end < now - 30 * 86400 && first > now - 10 * 86400) {
      rejected.push({ end, first, last, raison: 'fenêtre hors période — données récentes renvoyées' });
      break;
    }

    let added = 0;
    for (const candle of list) {
      const epoch = Number(candle.epoch);
      if (epoch < earliest || epoch > now) continue;
      if (candles.has(epoch)) continue;
      candles.set(epoch, [epoch, Number(candle.open), Number(candle.high), Number(candle.low), Number(candle.close)]);
      added += 1;
    }

    process.stdout.write(`\r  ${candles.size} bougies · ${requests} requêtes · plus ancienne ${new Date(first * 1000).toISOString().slice(0, 10)}`);

    if (first <= earliest) stop = true;
    const next = first - STEP;
    if (next >= end) break;
    end = next;
    if (requests > 200) break;
    await new Promise((r) => setTimeout(r, 2200));
  }

  ws.close();

  const out = [...candles.values()].sort((a, b) => a[0] - b[0]);
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, gzipSync(JSON.stringify(out)));

  const span = out.length ? (out.at(-1)[0] - out[0][0]) / 86400 : 0;
  console.log(`\n\n${out.length} bougies M5 · ${span.toFixed(0)} jours`);
  console.log(`du ${new Date(out[0][0] * 1000).toISOString()} au ${new Date(out.at(-1)[0] * 1000).toISOString()}`);
  console.log(`couverture : ${((out.length / (span * 288)) * 100).toFixed(1)} %`);
  console.log(`fenêtres refusées : ${rejected.length}`);
  for (const r of rejected) console.log('   ', JSON.stringify(r));
  process.exit(0);
});

ws.on('error', (error) => {
  console.error('connexion impossible :', error.message);
  process.exit(1);
});
