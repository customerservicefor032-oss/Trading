/**
 * Client du flux public Deriv (lecture seule, aucune authentification).
 * Reprend les requêtes de DerivProtocol.kt : mêmes trames, mêmes tolérances de parsing.
 */

const ENDPOINT = 'wss://api.derivws.com/trading/v1/options/ws/public';
export const GOLD_SYMBOL = 'frxXAUUSD';
const GRANULARITY_M1 = 60;
const GRANULARITY_M5 = 300;
const GRANULARITY_M15 = 900;
const GRANULARITY_H1 = 3600;
const GRANULARITY_H4 = 14400;
const CANDLE_COUNT = 1000;
/* Le moteur exige 201 bougies M5 (EMA200 + 1). Apres une ouverture de marche,
   Deriv ne renvoie que les bougies disponibles depuis cette ouverture : il faut
   donc remonter le temps page par page jusqu'a l'objectif. */
const REQUIRED_CANDLES = { M1: 120, M5: 260, M15: 120, H1: 60, H4: 40 };
const MAX_HISTORY_PAGES = 4;
/* Paliers de reconnexion : 1, 2, 4, 8, 16 puis 30 s. */
export const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 16000, 30000];

function reconnectDelay(attempt) {
  const index = Math.min(Math.max(attempt, 1) - 1, RECONNECT_DELAYS_MS.length - 1);
  return RECONNECT_DELAYS_MS[index];
}

function mergeCandles(previous, batch) {
  const byEpoch = new Map();
  for (const c of previous) byEpoch.set(c.epochSeconds, c);
  for (const c of batch) byEpoch.set(c.epochSeconds, c);
  return [...byEpoch.values()].sort((a, b) => a.epochSeconds - b.epochSeconds);
}

export class DerivClient {
  constructor({ symbol = GOLD_SYMBOL, onStatus, onQuote, onCandles, onSymbol, onSymbols, onError, onLog } = {}) {
    this.symbol = symbol;
    this.onStatus = onStatus || (() => {});
    this.onQuote = onQuote || (() => {});
    this.onCandles = onCandles || (() => {});
    this.onSymbol = onSymbol || (() => {});
    this.onSymbols = onSymbols || (() => {});
    this.onError = onError || (() => {});
    this.onLog = onLog || (() => {});
    this.ws = null;
    this.attempt = 0;
    this.stopped = false;
    this.pingTimer = null;
    this.reconnectTimer = null;
    this.candles = { M1: [], M5: [], M15: [], H1: [], H4: [] };
    this.pages = { M1: 0, M5: 0, M15: 0, H1: 0, H4: 0 };
  }

  status(state, detail = '') {
    this.onStatus(state, detail);
  }

  start() {
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    clearInterval(this.pingTimer);
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        /* ignore */
      }
    }
    this.ws = null;
  }

  connect() {
    this.status(this.attempt === 0 ? 'CONNECTING' : 'RECONNECTING');
    let ws;
    try {
      ws = new WebSocket(ENDPOINT);
    } catch (error) {
      this.onError(`WebSocket indisponible : ${error.message}`);
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.attempt = 0;
      this.status('CONNECTED');
      this.candles = { M1: [], M5: [], M15: [], H1: [], H4: [] };
      this.pages = { M1: 0, M5: 0, M15: 0, H1: 0, H4: 0 };
      this.send({ active_symbols: 'brief' });
      this.requestCandles(GRANULARITY_M1, 'M1');
      this.requestCandles(GRANULARITY_M5, 'M5');
      this.requestCandles(GRANULARITY_M15, 'M15');
      this.requestCandles(GRANULARITY_H1, 'H1');
      this.requestCandles(GRANULARITY_H4, 'H4');
      this.send({ ticks: this.symbol, subscribe: 1 });
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => this.send({ ping: 1 }), 30000);
  };

    ws.onmessage = (event) => this.handle(JSON.parse(event.data));

    ws.onerror = () => {
      this.onError('Erreur réseau sur le flux Deriv.');
    };

    ws.onclose = () => {
      clearInterval(this.pingTimer);
      if (this.stopped) return;
      this.status('DISCONNECTED');
      this.scheduleReconnect();
    };
  }

  /* Socket ouverte mais plus aucune trame : iOS l'a suspendue sans la fermer.
     `streak` compte les coupures consecutives sans cotation : les delais s'espacent. */
  markStalled(streak = 1) {
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.onclose = null;
        ws.onerror = null;
        ws.onmessage = null;
        ws.close();
      } catch {
        /* ignore */
      }
    }
    clearInterval(this.pingTimer);
    this.status('DISCONNECTED');
    this.scheduleReconnect(streak);
  }

  scheduleReconnect(floorAttempt = 0) {
    if (this.stopped) return;
    this.attempt = Math.max(this.attempt + 1, floorAttempt);
    const delay = reconnectDelay(this.attempt);
    this.status('RETRYING', `${Math.round(delay / 1000)} s`);
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  isOpen() {
    return Boolean(this.ws && this.ws.readyState === 1);
  }

  /** Redemande l'historique : corrige les bougies manquées après une coupure. */
  requestHistory() {
    for (const [granularity, tag] of [[GRANULARITY_M1, 'M1'], [GRANULARITY_M5, 'M5'], [GRANULARITY_M15, 'M15'], [GRANULARITY_H1, 'H1'], [GRANULARITY_H4, 'H4']]) {
      this.pages[tag] = 0;
      this.requestCandles(granularity, tag);
    }
  }

  requestCandles(granularity, tag, end = 'latest') {
    this.send({
      ticks_history: this.symbol,
      granularity,
      style: 'candles',
      count: CANDLE_COUNT,
      end,
      passthrough: { tf: tag },
    });
  }

  send(payload) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(payload));
  }

  handle(frame) {
    if (frame.error) {
      const code = frame.error.code || '';
      this.onError(`${code} — ${frame.error.message || 'erreur serveur'}`);
      return;
    }
    switch (frame.msg_type) {
      case 'active_symbols': {
        const symbols = (frame.active_symbols || []).map((s) => ({
          symbol: s.symbol || s.underlying_symbol,
          displayName: s.display_name || s.underlying_symbol_name || s.symbol,
          market: s.market,
          submarket: s.submarket,
          isOpen: s.exchange_is_open === 1,
        }));
        this.onSymbols(symbols);
        const gold = symbols.find((s) => s.symbol === this.symbol) || symbols.find((s) => s.symbol?.includes('XAUUSD'));
        if (gold) this.onSymbol(gold);
        break;
      }
      case 'candles': {
        const granularity = frame.echo_req?.granularity;
        const tag = frame.echo_req?.passthrough?.tf
          || ({ [GRANULARITY_M1]: 'M1', [GRANULARITY_M5]: 'M5', [GRANULARITY_M15]: 'M15', [GRANULARITY_H1]: 'H1', [GRANULARITY_H4]: 'H4' }[granularity] || 'M5');
        const batch = (frame.candles || [])
          .map((c) => ({
            epochSeconds: Number(c.epoch),
            open: Number(c.open),
            high: Number(c.high),
            low: Number(c.low),
            close: Number(c.close),
          }))
          .filter((c) => Number.isFinite(c.epochSeconds) && Number.isFinite(c.close));

        const previous = this.candles[tag] || [];
        const merged = mergeCandles(previous, batch);
        this.candles[tag] = merged;
        this.onCandles(tag, merged);

        /* Une page ne suffit pas quand le marche vient de rouvrir : on remonte
           tant que l'objectif n'est pas atteint et que la page apporte bien des
           bougies plus anciennes. */
        const needed = REQUIRED_CANDLES[tag] || 0;
        const pages = this.pages[tag] || 0;
        const older = batch.length > 0
          && merged[0].epochSeconds < (previous[0]?.epochSeconds ?? Infinity);
        if (Number.isFinite(granularity) && merged.length < needed && older && pages < MAX_HISTORY_PAGES) {
          this.pages[tag] = pages + 1;
          this.requestCandles(granularity, tag, merged[0].epochSeconds - 1);
        }
        break;
      }
      case 'tick': {
        const t = frame.tick;
        if (!t || !t.quote) return;
        this.onQuote({
          symbol: t.symbol,
          price: Number(t.quote),
          bid: t.bid !== undefined ? Number(t.bid) : null,
          ask: t.ask !== undefined ? Number(t.ask) : null,
          epochSeconds: Number(t.epoch),
          spread: t.bid !== undefined && t.ask !== undefined ? Number(t.ask) - Number(t.bid) : null,
        });
        break;
      }
      case 'ping':
        break;
      default:
        break;
    }
  }
}
