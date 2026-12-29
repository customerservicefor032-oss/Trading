/**
 * Flux de prix BTCUSD — référence provisoire.
 *
 * Ce flux n'est PAS celui de Weltrade. Il sert uniquement à alimenter le moteur
 * tant que le broker n'a pas fourni de source de données. Les prix, le spread et
 * les niveaux peuvent différer de ceux du compte réel : l'entrée, le stop et le
 * take profit doivent être recontrôlés dans MT5 avant tout ordre.
 */

export const REFERENCE_FEED = {
  id: 'deriv-cryBTCUSD',
  label: 'Deriv — cryBTCUSD',
  isBrokerFeed: false,
  disclaimer:
    'Prix de référence provisoire (Deriv), différent du flux Weltrade. ' +
    'Vérifie le prix sur MT5 avant de passer un ordre.',
};

const ENDPOINT = 'wss://api.derivws.com/trading/v1/options/ws/public';
export const BTC_REFERENCE_SYMBOL = 'cryBTCUSD';
export const GRANULARITY = { M5: 300, M15: 900, H1: 3600 };
export const TIMEFRAME_BY_GRANULARITY = { 300: 'M5', 900: 'M15', 3600: 'H1' };

const finite = (value) => typeof value === 'number' && Number.isFinite(value);

/**
 * Le flux public ne renvoie pas toujours `passthrough` : on déduit le timeframe
 * de l'espacement réel des bougies (300 / 900 / 3600 s).
 */
export function timeframeFromCandles(candles) {
  if (!Array.isArray(candles) || candles.length < 2) return null;
  const counts = {};
  for (let i = 1; i < candles.length; i += 1) {
    const delta = candles[i].epoch - candles[i - 1].epoch;
    if (delta > 0) counts[delta] = (counts[delta] || 0) + 1;
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  if (!best) return null;
  return TIMEFRAME_BY_GRANULARITY[Number(best[0])] ?? null;
}

/** Bougies brutes Deriv → bougies normalisées du PWA. */
export function normalizeCandles(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((candle) => finite(candle?.epoch) && finite(candle?.close))
    .map((candle) => ({
      epochSeconds: candle.epoch,
      open: Number(candle.open),
      high: Number(candle.high),
      low: Number(candle.low),
      close: Number(candle.close),
    }))
    .sort((a, b) => a.epochSeconds - b.epochSeconds);
}

/** Trame `history` ou `candles` → bougies. */
export function parseHistoryFrame(frame) {
  if (!frame || !Array.isArray(frame.candles)) return [];
  return normalizeCandles(frame.candles);
}

/** Trame `ohlc` (bougie en cours) → bougie normalisée. */
export function parseOhlcFrame(frame) {
  const ohlc = frame?.ohlc;
  if (!ohlc || !finite(ohlc.epoch) || !finite(ohlc.close)) return null;
  return {
    epochSeconds: ohlc.epoch,
    open: Number(ohlc.open),
    high: Number(ohlc.high),
    low: Number(ohlc.low),
    close: Number(ohlc.close),
  };
}

/** Trame `tick` → cotation. */
export function parseTickFrame(frame) {
  const tick = frame?.tick;
  if (!tick || !finite(tick.quote) || !finite(tick.epoch)) return null;
  return {
    epochSeconds: tick.epoch,
    bid: finite(tick.bid) ? tick.bid : tick.quote,
    ask: finite(tick.ask) ? tick.ask : tick.quote,
    quote: tick.quote,
  };
}

/**
 * Connexion WebSocket au flux de référence.
 * Aucun ordre n'est jamais envoyé : seules des demandes d'historique et
 * d'abonnement aux cotations sont émises.
 */
export class BtcReferenceFeed {
  constructor({ symbol = BTC_REFERENCE_SYMBOL, onCandles, onQuote, onStatus, onError } = {}) {
    this.symbol = symbol;
    this.onCandles = onCandles || (() => {});
    this.onQuote = onQuote || (() => {});
    this.onStatus = onStatus || (() => {});
    this.onError = onError || (() => {});
    this.socket = null;
    this.buffers = { M5: [], M15: [], H1: [] };
  }

  connect() {
    if (typeof WebSocket === 'undefined') {
      this.onError(new Error('WebSocket indisponible dans cet environnement.'));
      return;
    }
    this.onStatus('CONNECTING');
    const socket = new WebSocket(ENDPOINT);
    this.socket = socket;

    socket.onopen = () => {
      this.onStatus('OPEN');
      this.requestHistory(GRANULARITY.H1, 'H1', 400);
      this.requestHistory(GRANULARITY.M15, 'M15', 600);
      this.requestHistory(GRANULARITY.M5, 'M5', 800);
      socket.send(JSON.stringify({ ticks: this.symbol, subscribe: 1 }));
    };

    socket.onmessage = (event) => {
      let frame;
      try {
        frame = JSON.parse(event.data);
      } catch (error) {
        this.onError(error);
        return;
      }
      this.handleFrame(frame);
    };

    socket.onerror = () => this.onStatus('ERREUR');
    socket.onclose = () => this.onStatus('FERME');
  }

  requestHistory(granularity, key, count) {
    if (!this.socket || this.socket.readyState !== 1) return;
    this.socket.send(
      JSON.stringify({
        ticks_history: this.symbol,
        adjust_start_time: 1,
        count,
        end: 'latest',
        granularity,
        style: 'candles',
        subscribe: 1,
        passthrough: { tf: key },
      }),
    );
  }

  handleFrame(frame) {
    if (!frame || typeof frame !== 'object') return;

    // Le flux public renvoie parfois les bougies sans champ `msg_type` :
    // on identifie la trame par sa charge utile, pas par son étiquette.
    if (Array.isArray(frame.candles)) {
      const key = frame.passthrough?.tf || timeframeFromCandles(frame.candles);
      const candles = parseHistoryFrame(frame);
      if (key && candles.length) {
        this.buffers[key] = candles;
        this.onCandles(key, candles);
      }
      return;
    }

    if (frame.ohlc) {
      const key =
        frame.passthrough?.tf ||
        TIMEFRAME_BY_GRANULARITY[frame.echo_req?.granularity] ||
        TIMEFRAME_BY_GRANULARITY[frame.ohlc?.granularity] ||
        null;
      const candle = parseOhlcFrame(frame);
      if (key && candle) {
        this.buffers[key] = [...this.buffers[key].filter((item) => item.epochSeconds !== candle.epochSeconds), candle];
        this.onCandles(key, this.buffers[key]);
      }
      return;
    }

    if (frame.tick) {
      const quote = parseTickFrame(frame);
      if (quote) this.onQuote(quote);
      return;
    }

    if (frame.error) this.onError(new Error(frame.error.message || 'Erreur du flux de référence.'));
  }

  close() {
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        /* ignore */
      }
      this.socket = null;
    }
  }
}
