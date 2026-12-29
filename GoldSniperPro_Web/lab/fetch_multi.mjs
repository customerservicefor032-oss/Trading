/**
 * Récupère 12 mois de bougies pour plusieurs instruments, par pagination,
 * avec reprise sur fichier et attente entre les appels (le serveur limite
 * ticks_history_expensive).
 *
 *   LAB_SYMBOLS=frxEURUSD,frxGBPUSD node lab/fetch_multi.mjs
 *
 * Chaque instrument a son dossier : lab/data/multi/<symbole>/<granularite>.json
 * et un meta.json (nom affiché, spread annoncé, taille du point).
 */
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';

const URL = 'wss://api.derivws.com/trading/v1/options/ws/public';
const ROOT = process.env.LAB_DATA || './lab/data';
const DAYS = Number(process.env.LAB_DAYS || 365);
const GAP = Number(process.env.LAB_GAP || 4000);
const PAGES = Number(process.env.LAB_PAGES || 80);
const SYMBOLS = (process.env.LAB_SYMBOLS || 'frxXAUUSD,frxEURUSD,frxGBPUSD,frxUSDJPY,cryBTCUSD,R_50,R_25,R_75,R_10,R_100').split(',');
const GRANS = (process.env.LAB_GRANS || '60,300,900').split(',').map(Number);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

let ws = null;
const connect = async () => {
  ws = new WebSocket(URL);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws')); });
};
await connect();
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

/** Appel avec attente croissante tant que le serveur dit « rate limit ». */
const rpcPatient = async (payload, label) => {
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      return await rpc(payload);
    } catch (error) {
      if (/rate limit/i.test(error.message)) {
        const wait = Math.min(120000, 8000 * 2 ** attempt);
        log(`${label} : limite de débit, attente ${wait / 1000} s`);
        await sleep(wait);
        continue;
      }
      if (/validation failed|invalid/i.test(error.message)) throw error;
      /* Le serveur coupe parfois la socket : on se reconnecte et on réessaie. */
      log(`${label} : ${error.message}, reconnexion`);
      await sleep(3000);
      try { await connect(); } catch { await sleep(5000); }
    }
  }
  throw new Error(`${label} : limite de débit persistante`);
};

const dirFor = (symbol) => `${ROOT}/multi/${symbol}`;
mkdirSync(`${ROOT}/multi`, { recursive: true });

/* Métadonnées : spread annoncé et taille du point, une fois par instrument. */
let meta = {};
try {
  const r = await rpcPatient({ active_symbols: 'brief' }, 'active_symbols');
  for (const s of r.active_symbols || []) {
    meta[s.symbol] = { display: s.display_name, pip: s.pip, spread: s.spread, market: s.market, submarket: s.submarket };
  }
  writeFileSync(`${ROOT}/multi/symbols.json`, JSON.stringify(meta, null, 2));
  log(`métadonnées : ${Object.keys(meta).length} symboles`);
} catch (error) {
  log(`métadonnées indisponibles : ${error.message}`);
  const file = `${ROOT}/multi/symbols.json`;
  if (existsSync(file)) meta = JSON.parse(readFileSync(file, 'utf8'));
}

const now = Math.floor(Date.now() / 1000);
const limit = now - DAYS * 86400;

for (const symbol of SYMBOLS) {
  mkdirSync(dirFor(symbol), { recursive: true });
  writeFileSync(`${dirFor(symbol)}/meta.json`, JSON.stringify(meta[symbol] || { display: symbol }, null, 2));
  for (const gran of GRANS) {
    const tag = gran === 60 ? 'M1' : gran === 300 ? 'M5' : gran === 900 ? 'M15' : `${gran}s`;
    const file = `${dirFor(symbol)}/${tag}.json`;
    const map = new Map();
    if (existsSync(file)) for (const x of JSON.parse(readFileSync(file, 'utf8'))) map.set(x.t, x);
    let oldest = map.size ? Math.min(...map.keys()) : null;
    let pages = 0;
    log(`${symbol} ${tag} : départ ${map.size} bougies${oldest ? `, plus ancienne ${new Date(oldest * 1000).toISOString().slice(0, 10)}` : ''}`);
    while (pages < PAGES) {
      if (oldest !== null && oldest <= limit) break;
      const payload = oldest === null
        ? { ticks_history: symbol, count: 5000, end: 'latest', style: 'candles', granularity: gran }
        : { ticks_history: symbol, count: 5000, end: String(oldest - gran), style: 'candles', granularity: gran };
      let r = null;
      try {
        r = await rpcPatient(payload, `${symbol} ${tag}`);
      } catch (error) {
        log(`${symbol} ${tag} : arrêt, ${error.message}`);
        break;
      }
      const c = r.candles || [];
      if (!c.length) { log(`${symbol} ${tag} : plus d'historique renvoyé`); break; }
      const before = map.size;
      for (const x of c) map.set(x.epoch, { t: x.epoch, o: +x.open, h: +x.high, l: +x.low, c: +x.close });
      pages += 1;
      const nextOldest = Math.min(...map.keys());
      const added = map.size - before;
      oldest = nextOldest;
      writeFileSync(file, JSON.stringify([...map.values()].sort((a, b) => a.t - b.t)));
      log(`${symbol} ${tag} page ${pages} : +${added}, total ${map.size}, plus ancienne ${new Date(oldest * 1000).toISOString().slice(0, 10)}`);
      if (added < 50) { log(`${symbol} ${tag} : plus de vraie profondeur (${added}), arrêt`); break; }
      await sleep(GAP);
    }
    log(`${symbol} ${tag} : ${map.size} bougies, ${pages} page(s)`);
  }
}

ws.close();
log('terminé');
