import { writeFileSync, readFileSync, existsSync } from 'node:fs';
const URL = 'wss://api.derivws.com/trading/v1/options/ws/public';
const SYMBOL = 'frxXAUUSD';
const tag = process.argv[2] || 'H1';
const gran = tag === 'H1' ? 3600 : tag === 'M15' ? 900 : 300;
const days = Number(process.argv[3] || 250);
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
const limit = now - days * 86400;
const byTime = new Map();
let end = null, pages = 0;
while (pages < 40) {
  let r = null;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      r = await rpc({ ticks_history: SYMBOL, adjust_start_time: 1, count: 5000, end: end ? String(end) : 'latest', start: 1, style: 'candles', granularity: gran });
      break;
    } catch (e) {
      if (!/rate limit/i.test(e.message)) throw e;
      await sleep(5000 * (attempt + 1));
    }
  }
  if (!r) { console.log(`  ${tag} : limite de debit, ${pages} pages`); break; }
  const c = r.candles || [];
  if (!c.length) break;
  for (const x of c) byTime.set(x.epoch, { t: x.epoch, o: +x.open, h: +x.high, l: +x.low, c: +x.close });
  pages += 1;
  const oldest = c[0].epoch;
  if (oldest <= limit) break;
  end = oldest - gran;
  await sleep(2500);
}
ws.close();
const all = [...byTime.values()].filter((x) => x.t >= limit).sort((a, b) => a.t - b.t);
const f = all[0], l = all.at(-1);
console.log(`  ${tag} ${all.length} bougies · ${new Date(f.t * 1000).toISOString().slice(0, 16)} → ${new Date(l.t * 1000).toISOString().slice(0, 16)} · ${((l.t - f.t) / 86400).toFixed(1)} j · ${pages} pages`);
writeFileSync(`${process.env.LAB_DATA || './lab/data'}/${tag}.json`, JSON.stringify(all));
