/**
 * Mesure le spread réel de chaque instrument sur le flux Deriv déjà utilisé :
 * on s'abonne aux ticks et on prend la médiane de (ask - bid).
 *
 *   node lab/spreads.mjs
 *
 * Écrit lab/data/multi/spreads.json
 */
import { writeFileSync, mkdirSync } from 'node:fs';

const URL = 'wss://api.derivws.com/trading/v1/options/ws/public';
const ROOT = process.env.LAB_DATA || './lab/data';
const SYMBOLS = (process.env.LAB_SYMBOLS || 'frxXAUUSD,frxEURUSD,frxGBPUSD,frxUSDJPY,cryBTCUSD,R_50,R_25,R_75,R_10,R_100').split(',');
const SAMPLES = Number(process.env.LAB_TICKS || 60);
const WINDOW_MS = Number(process.env.LAB_WINDOW || 12000);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ws = new WebSocket(URL);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws')); });
const rpc = (payload) => new Promise((res, rej) => {
  const id = Math.floor(Math.random() * 1e9);
  const h = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.req_id !== id) return;
    ws.removeEventListener('message', h);
    m.error ? rej(new Error(m.error.message)) : res(m);
  };
  ws.addEventListener('message', h);
  ws.send(JSON.stringify({ ...payload, req_id: id }));
});

const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const out = {};
for (const symbol of SYMBOLS) {
  const r = await rpc({ ticks: symbol, subscribe: 1 });
  const id = r.subscription && r.subscription.id;
  const gaps = [];
  const started = Date.now();
  await new Promise((resolve) => {
    const onMessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.msg_type !== 'tick') return;
      const q = m.tick;
      if (q && Number.isFinite(q.ask) && Number.isFinite(q.bid)) gaps.push(q.ask - q.bid);
      if (gaps.length >= SAMPLES || Date.now() - started > WINDOW_MS) {
        ws.removeEventListener('message', onMessage);
        resolve();
      }
    };
    ws.addEventListener('message', onMessage);
    setTimeout(() => { ws.removeEventListener('message', onMessage); resolve(); }, WINDOW_MS + 500);
  });
  if (id) { try { await rpc({ forget: id }); } catch { /* flux déjà coupé */ } }
  const spread = gaps.length ? median(gaps) : null;
  out[symbol] = { spread, samples: gaps.length, at: Math.floor(Date.now() / 1000) };
  console.log(`${symbol.padEnd(10)} spread médian ${spread === null ? '—' : spread} sur ${gaps.length} ticks`);
  await sleep(400);
}

mkdirSync(`${ROOT}/multi`, { recursive: true });
writeFileSync(`${ROOT}/multi/spreads.json`, JSON.stringify(out, null, 2));
ws.close();
console.log('écrit', `${ROOT}/multi/spreads.json`);
