/**
 * Récupère un an de M5 et de M15 par pagination, avec reprise et attente
 * entre les appels (le serveur limite ticks_history_expensive).
 */
import { writeFileSync, readFileSync, existsSync } from 'node:fs';

const URL = 'wss://api.derivws.com/trading/v1/options/ws/public';
const SYMBOL = 'frxXAUUSD';
const DIR = process.env.LAB_DATA || './lab/data';
const DAYS = Number(process.env.LAB_DAYS || 365);
const GAP = Number(process.env.LAB_GAP || 3500);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ws = new WebSocket(URL);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws')); });
const rpc = (payload) => new Promise((res, rej) => {
  const id = Math.floor(Math.random() * 1e9);
  const h = (ev) => { const m = JSON.parse(ev.data); if (m.req_id !== id) return; ws.removeEventListener('message', h); m.error ? rej(new Error(m.error.message)) : res(m); };
  ws.addEventListener('message', h);
  ws.send(JSON.stringify({ ...payload, req_id: id }));
});

const now = Math.floor(Date.now() / 1000);
for (const [tag, gran] of [['M5', 300], ['M15', 900]]) {
  const file = `${DIR}/${tag}.deep.json`;
  const limit = now - DAYS * 86400;
  const map = new Map();
  if (existsSync(file)) for (const x of JSON.parse(readFileSync(file, 'utf8'))) map.set(x.t, x);
  let oldest = map.size ? Math.min(...map.keys()) : null;
  let pages = 0;
  const CAP = Number(process.env.LAB_PAGES || 80);
  while (true) {
    if (oldest !== null && oldest <= limit) break;
    const end = oldest === null ? null : oldest - gran;
    let r = null;
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        r = await rpc({ ticks_history: SYMBOL, adjust_start_time: 1, count: 5000, end: end ? String(end) : 'latest', start: 1, style: 'candles', granularity: gran });
        break;
      } catch (e) {
        if (!/rate limit/i.test(e.message)) throw e;
        const wait = 10000 * (attempt + 1);
        console.log(`${tag} : limite de debit, attente ${wait / 1000} s`);
        await sleep(wait);
      }
    }
    if (!r) { console.log(`${tag} : arret, limite de debit persistante`); break; }
    const c = r.candles || [];
    if (!c.length) { console.log(`${tag} : plus d historique renvoye`); break; }
    for (const x of c) map.set(x.epoch, { t: x.epoch, o: +x.open, h: +x.high, l: +x.low, c: +x.close });
    pages += 1;
    oldest = Math.min(...map.keys());
    if (pages >= CAP) { console.log(`${tag} : plafond de ${CAP} pages atteint`); break; }
    const all = [...map.values()].sort((a, b) => a.t - b.t);
    writeFileSync(file, JSON.stringify(all));
    if (pages % 5 === 0 || c.length < 1300) {
      console.log(`${tag} page ${pages} · ${all.length} bougies · plus ancienne ${new Date(oldest * 1000).toISOString().slice(0, 10)}`);
    }
    if (oldest <= limit) break;
    await sleep(GAP);
  }
  const all = [...map.values()].sort((a, b) => a.t - b.t);
  console.log(`${tag} FINAL ${all.length} bougies · ${new Date(all[0].t * 1000).toISOString().slice(0, 16)} → ${new Date(all.at(-1).t * 1000).toISOString().slice(0, 16)} · ${pages} pages`);
}
ws.close();
