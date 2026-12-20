/**
 * Stockage local du laboratoire — IndexedDB.
 *
 * localStorage est écarté : 5 Mo de quota, insuffisant pour des années de M5.
 * Les séries sont encodées en tableaux typés (epoch en Uint32, prix en Int32
 * de centièmes) pour rester compactes sur mobile.
 *
 * Aucun fichier CSV brut n'est conservé : seules les empreintes et les
 * métadonnées le sont.
 */

const DB_NAME = 'gsp-lab';
const DB_VERSION = 1;
const SCALE = 100;

export const STORE = { datasets: 'datasets', specs: 'specs', meta: 'meta' };

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE.datasets)) db.createObjectStore(STORE.datasets, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(STORE.specs)) db.createObjectStore(STORE.specs, { keyPath: 'symbol' });
      if (!db.objectStoreNames.contains(STORE.meta)) db.createObjectStore(STORE.meta, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

function tx(storeName, mode, run) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    let result;
    try {
      result = run(store);
    } catch (error) {
      reject(error);
      return;
    }
    transaction.oncomplete = () => resolve(result && result.result !== undefined ? result.result : result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  }));
}

/** SHA-256 en hexadécimal. Nécessite un contexte sécurisé (https ou localhost). */
export async function sha256Hex(input) {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    throw new Error('SHA-256 indisponible : la page doit être servie en https ou sur localhost.');
  }
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Empreinte identique à celle d'import.mjs : SHA-256 du JSON des horodatages. */
export function canonicalHash(candles) {
  return sha256Hex(JSON.stringify(candles.map((c) => c.epoch)));
}

function encode(candles) {
  const n = candles.length;
  const epoch = new Uint32Array(n);
  const open = new Int32Array(n);
  const high = new Int32Array(n);
  const low = new Int32Array(n);
  const close = new Int32Array(n);
  for (let i = 0; i < n; i += 1) {
    const c = candles[i];
    epoch[i] = c.epoch;
    open[i] = Math.round(c.open * SCALE);
    high[i] = Math.round(c.high * SCALE);
    low[i] = Math.round(c.low * SCALE);
    close[i] = Math.round(c.close * SCALE);
  }
  return { epoch, open, high, low, close, scale: SCALE };
}

export function decode(series) {
  const n = series.epoch.length;
  const out = new Array(n);
  const { scale } = series;
  for (let i = 0; i < n; i += 1) {
    out[i] = {
      epoch: series.epoch[i],
      open: series.open[i] / scale,
      high: series.high[i] / scale,
      low: series.low[i] / scale,
      close: series.close[i] / scale,
    };
  }
  return out;
}

export function datasetKey(symbol, tf, rawSha256) {
  return `${symbol}:${tf}:${rawSha256.slice(0, 12)}`;
}

export async function saveDataset({ symbol, tf, tfSeconds, tzOffsetHours, tzName, rawSha256, canonicalSha256, report, candles }) {
  const key = datasetKey(symbol, tf, rawSha256);
  const record = {
    key,
    symbol,
    tf,
    tfSeconds,
    tzOffsetHours,
    tzName: tzName || null,
    rawSha256,
    canonicalSha256,
    savedAt: new Date().toISOString(),
    count: candles.length,
    from: report.from,
    to: report.to,
    coveragePercent: report.coveragePercent,
    quality: {
      duplicates: report.duplicates,
      misaligned: report.misaligned,
      incoherentOhlc: report.incoherentOhlc,
      flatCandles: report.flatCandles,
      unclosed: report.unclosed,
      gaps: report.gaps,
      missingBarsTotal: report.missingBarsTotal,
      issues: report.issues,
    },
    series: encode(candles),
  };
  await tx(STORE.datasets, 'readwrite', (store) => store.put(record));
  return record;
}

export function listDatasets() {
  return tx(STORE.datasets, 'readonly', (store) => store.getAll())
    .then((rows) => (rows || [])
      .map(({ series, ...meta }) => meta)
      .sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1)));
}

export function loadDataset(key) {
  return tx(STORE.datasets, 'readonly', (store) => store.get(key));
}

export function removeDataset(key) {
  return tx(STORE.datasets, 'readwrite', (store) => store.delete(key));
}

export function saveSpecs(specs) {
  return tx(STORE.specs, 'readwrite', (store) => store.put({ ...specs, savedAt: new Date().toISOString() }));
}

export function loadSpecs(symbol) {
  return tx(STORE.specs, 'readonly', (store) => store.get(symbol));
}

/** Réduit le risque d'éviction par le navigateur. Ne lève jamais. */
export async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
  } catch {
    /* ignoré : la persistance est un confort, pas une condition */
  }
  return false;
}

export async function storageEstimate() {
  try {
    if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate();
  } catch {
    /* ignoré */
  }
  return null;
}
