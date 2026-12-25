/**
 * Client du flux public Deriv (lecture seule, aucune authentification).
 * Reprend les requêtes de DerivProtocol.kt : mêmes trames, mêmes tolérances de parsing.
 */

const ENDPOINT = 'wss://api.derivws.com/trading/v1/options/ws/public';
export const GOLD_SYMBOL = 'frxXAUUSD';
const GRANULARITY_M5 = 300;
const GRANULARITY_M15 = 900;
const CANDLE_COUNT = 1000;
/* Paliers de reconnexion : 1, 2, 4, 8, 16 puis 30 s. */
export const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 16000, 30000];

function reconnectDelay(attempt) {
  const index = Math.min(Math.max(attempt, 1) - 1, RECONNECT_DELAYS_MS.length - 1);
  return RECONNECT_DELAYS_MS[index];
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
      this.send({ active_symbols: 'brief' });
      this.send({
        ticks_history: this.symbol,
        granularity: GRANULARITY_M5,
        style: 'candles',
        count: CANDLE_COUNT,
        end: 'latest',
        passthrough: { tf: 'M5' },
      });
      this.send({
        ticks_history: this.symbol,
        granularity: GRANULARITY_M15,
        style: 'candles',
        count: CANDLE_COUNT,
        end: 'latest',
        passthrough: { tf: 'M15' },
      });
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
    for (const granularity of [GRANULARITY_M5, GRANULARITY_M15]) {
      this.send({
        ticks_history: this.symbol,
        granularity,
        style: 'candles',
        count: CANDLE_COUNT,
        end: 'latest',
        passthrough: { tf: granularity === GRANULARITY_M5 ? 'M5' : 'M15' },
      });
    }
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
        const tag = frame.echo_req?.passthrough?.tf || 'M5';
        const candles = (frame.candles || [])
          .map((c) => ({
            epochSeconds: Number(c.epoch),
            open: Number(c.open),
            high: Number(c.high),
            low: Number(c.low),
            close: Number(c.close),
          }))
          .filter((c) => Number.isFinite(c.epochSeconds) && Number.isFinite(c.close));
        this.onCandles(tag, candles);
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
