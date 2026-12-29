/**
 * Sonde de disponibilité : jusqu'où Deriv remonte-t-il en M1, M5, M15 ?
 * Aucune écriture de données, juste des dates.
 *
 *   node lab/probe.mjs
 */

const URL = 'wss://api.derivws.com/trading/v1/options/ws/public';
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

const iso = (s) => (s ? new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ') : '—');

const symbols = ['frxXAUUSD', 'frxEURUSD', 'frxGBPUSD', 'frxUSDJPY', 'cryBTCUSD', 'R_10', 'R_25', 'R_50', 'R_75', 'R_100'];
const now = Math.floor(Date.now() / 1000);

for (const symbol of symbols) {
  for (const [label, gran] of [['M1', 60], ['M5', 300], ['M15', 900]]) {
    try {
      const r = await rpc({ ticks_history: symbol, adjust_start_time: 1, count: 5000, end: 'latest', start: 1, style: 'candles', granularity: gran });
      const c = r.candles || [];
      console.log(`${symbol.padEnd(10)} ${label.padEnd(3)} ${c.length} bougies, de ${iso(c[0] && c[0].epoch)} à ${iso(c.at(-1) && c.at(-1).epoch)}`);
    } catch (e) {
      console.log(`${symbol.padEnd(10)} ${label.padEnd(3)} erreur : ${e.message}`);
    }
    await sleep(1200);
  }
  try {
    const r = await rpc({ ticks_history: symbol, adjust_start_time: 1, count: 10, end: String(now - 365 * 86400), start: 1, style: 'candles', granularity: 60 });
    const c = r.candles || [];
    console.log(`${symbol.padEnd(10)} an-1  ${c.length} bougies autour de ${iso(now - 365 * 86400)} → ${c.length ? iso(c[0].epoch) : 'rien'}`);
  } catch (e) {
    console.log(`${symbol.padEnd(10)} an-1  erreur : ${e.message}`);
  }
  await sleep(1200);
}

ws.close();
