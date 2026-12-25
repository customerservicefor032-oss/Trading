/**
 * Rejeu du moteur sur l'historique, gestion de position et lecture de session.
 *
 * Le rejeu répond à une seule question : si on avait suivi tous les signaux
 * confirmés des dernières heures, qu'est-ce que ça aurait donné ?
 * Il est volontairement pessimiste — quand le stop et l'objectif tombent dans la
 * même bougie, on compte la perte, parce qu'on ne sait pas l'ordre réel.
 *
 * resolveTrade() sert au suivi en avant du journal : il mesure le résultat réel
 * d'un signal déjà émis, objectif par objectif, avec le stop d'origine puis avec
 * le stop ramené à l'entrée.
 */

import { MODES, STATE, analyze, prepareInputs } from './analysis.js';
import { DEFAULT_SETTINGS, evaluate, rsi } from './engine.js';
import { SESSIONS, sessionOf } from './session.js';

const M5 = 300;
const M15 = 900;

/* Horizon du suivi en avant : 48 bougies M5 = 4 h. 12 bougies (1 h) étaient
   trop courtes pour laisser une chance à un TP2 à 1,6 R. */
export const TRACK_HORIZON = 48;

/* Taux de réussite à atteindre pour être à l'équilibre, hors spread. */
export const BREAKEVEN = { tp1: 50, tp2: 38.5, tp3: 31.3 };

export { SESSIONS, sessionOf };

/** Plus bas / plus hauts locaux, pour comparer deux sommets du prix. */
function swings(candles, span = 2) {
  const lows = [];
  const highs = [];
  for (let i = span; i < candles.length - span; i += 1) {
    let isLow = true;
    let isHigh = true;
    for (let k = 1; k <= span; k += 1) {
      if (candles[i].low > candles[i - k].low || candles[i].low > candles[i + k].low) isLow = false;
      if (candles[i].high < candles[i - k].high || candles[i].high < candles[i + k].high) isHigh = false;
    }
    if (isLow) lows.push(i);
    if (isHigh) highs.push(i);
  }
  return { lows, highs };
}

/**
 * Divergence RSI : le prix fait un nouvel extrême, le RSI n'en fait pas.
 * Renvoie 'HAUSSIERE', 'BAISSIERE' ou null.
 */
export function rsiDivergence(candles, rsiSeries, span = 2) {
  if (!candles.length || !rsiSeries || rsiSeries.length !== candles.length) return null;
  const { lows, highs } = swings(candles, span);
  if (lows.length >= 2) {
    const [a, b] = lows.slice(-2);
    if (candles[b].low < candles[a].low && rsiSeries[b] > rsiSeries[a] && rsiSeries[a] != null && rsiSeries[b] != null) {
      return 'HAUSSIERE';
    }
  }
  if (highs.length >= 2) {
    const [a, b] = highs.slice(-2);
    if (candles[b].high > candles[a].high && rsiSeries[b] < rsiSeries[a] && rsiSeries[a] != null && rsiSeries[b] != null) {
      return 'BAISSIERE';
    }
  }
  return null;
}

/** Divergence RSI calculée directement sur une liste de bougies. */
export function divergenceFor(candles, period = 14, lookback = 60) {
  if (!candles || candles.length < period + 5) return null;
  const slice = candles.slice(-lookback);
  return rsiDivergence(slice, rsi(slice.map((c) => c.close), period));
}

/** Ratios réels des objectifs, déduits des niveaux et non codés en dur. */
function ratiosOf(levels) {
  const entry = levels.entry ?? (levels.entryLow + levels.entryHigh) / 2;
  const risk = Math.abs(entry - levels.stopLoss);
  return {
    entry,
    risk,
    r1: risk ? Math.abs(levels.tp1 - entry) / risk : 0,
    r2: risk ? Math.abs(levels.tp2 - entry) / risk : 0,
    r3: risk ? Math.abs(levels.tp3 - entry) / risk : 0,
  };
}

/* Fermeture du marché de l'or : 17:00-18:00 heure de New York toute l'année,
   plus le week-end du vendredi 17:00 au dimanche 18:00. Le calcul se fait en
   heure de New York, donc le passage été/hiver est automatique : 17:00 NY vaut
   21:00 UTC en été et 22:00 UTC en hiver, sans constante à changer. */
const NY_CLOSURE_HOUR = 17;
const NY_REOPEN_HOUR = 18;

const nyClock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: '2-digit',
  hourCycle: 'h23',
});

export function nyDayAndHour(epochSeconds) {
  const parts = nyClock.formatToParts(new Date(epochSeconds * 1000));
  const weekday = parts.find((part) => part.type === 'weekday')?.value ?? 'Sun';
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0);
  return { weekday, hour };
}

export function isMarketClosed(epochSeconds) {
  const { weekday, hour } = nyDayAndHour(epochSeconds);
  if (weekday === 'Sat') return true;
  if (weekday === 'Fri' && hour >= NY_CLOSURE_HOUR) return true;
  if (weekday === 'Sun' && hour < NY_REOPEN_HOUR) return true;
  return hour === NY_CLOSURE_HOUR;
}

/**
 * Nature d'un trou entre deux bougies consécutives.
 * 'closure' : le marché était fermé, le suivi reprend à la réouverture.
 * 'data'    : bougies manquantes alors que le marché était ouvert.
 */
export function gapKind(prevEpoch, nextEpoch) {
  if (nextEpoch - prevEpoch <= 2 * M5) return 'none';
  const start = prevEpoch + M5;
  const end = nextEpoch - M5;
  return isMarketClosed(start) || isMarketClosed(end) ? 'closure' : 'data';
}

/**
 * Résout un trade sur les bougies qui le suivent.
 *
 * Deux passes :
 *  1. stop d'origine fixe → resultR1/2/3 : « et si on visait TP1 / TP2 / TP3 ? »
 *  2. stop ramené à l'entrée après TP1, objectif TP3 → resultRManaged
 *
 * Le stop est toujours testé avant les objectifs : si une bougie touche les
 * deux, on retient la perte. Une sortie au stop ramené à l'entrée vaut 0 R et
 * non +1 R : la position est réellement clôturée à plat.
 */
export function resolveTrade(trade, candles, horizon = TRACK_HORIZON) {
  if (!trade || !candles) return null;
  const buy = trade.direction === 'BUY';
  const sign = buy ? 1 : -1;
  const risk = Math.abs(trade.entry - trade.stop);
  if (!risk) return null;

  const rOf = (price) => (sign * (price - trade.entry)) / risk;
  const reach = (candle, level) => (buy ? candle.high >= level : candle.low <= level);
  const reachStop = (candle, level) => (buy ? candle.low <= level : candle.high >= level);
  /* Si la bougie ouvre déjà au-delà du niveau, on est servi à l'ouverture :
     c'est ce qui donne un R inférieur à -1 quand un gap saute le stop. */
  const fillStop = (level, candle) => (buy ? Math.min(level, candle.open) : Math.max(level, candle.open));
  const fillTp = (level, candle) => (buy ? Math.max(level, candle.open) : Math.min(level, candle.open));

  const walk = candles.slice(0, Math.max(1, horizon));

  let tp1 = false;
  let tp2 = false;
  let tp3 = false;
  let stop = false;
  let tp1At = null;
  let tp2At = null;
  let tp3At = null;
  let stopAt = null;
  let tp1Price = null;
  let tp2Price = null;
  let tp3Price = null;
  let stopPrice = null;
  let crossedClosure = false;
  let dataGap = false;
  let mfe = 0;
  let mae = 0;
  let bars = 0;
  let lastClose = trade.entry;
  let lastEpoch = null;
  /* On part de la bougie déclencheuse : une fermeture peut commencer juste
     après elle, avant la première bougie de la série. */
  let prevEpoch = Number.isFinite(trade.trigger) ? trade.trigger : null;

  /* Passe 1 : stop d'origine, pour juger chaque objectif séparément. */
  for (const candle of walk) {
    const kind = prevEpoch == null ? 'none' : gapKind(prevEpoch, candle.epochSeconds);
    if (kind === 'data') {
      dataGap = true;
      break;
    }
    if (kind === 'closure') crossedClosure = true;
    prevEpoch = candle.epochSeconds;

    bars += 1;
    lastClose = candle.close;
    lastEpoch = candle.epochSeconds;
    mfe = Math.max(mfe, rOf(buy ? candle.high : candle.low));
    mae = Math.min(mae, rOf(buy ? candle.low : candle.high));

    if (reachStop(candle, trade.stop)) {
      stop = true;
      stopPrice = fillStop(trade.stop, candle);
      stopAt = candle.epochSeconds;
      break;
    }
    if (!tp1 && reach(candle, trade.tp1)) {
      tp1 = true;
      tp1Price = fillTp(trade.tp1, candle);
      tp1At = candle.epochSeconds;
    }
    if (!tp2 && reach(candle, trade.tp2)) {
      tp2 = true;
      tp2Price = fillTp(trade.tp2, candle);
      tp2At = candle.epochSeconds;
    }
    if (!tp3 && reach(candle, trade.tp3)) {
      tp3 = true;
      tp3Price = fillTp(trade.tp3, candle);
      tp3At = candle.epochSeconds;
      break;
    }
  }

  /* Bougies manquantes alors que le marché était ouvert : on ne sait pas ce
     qui s'est passé, le trade sort des statistiques. */
  if (dataGap) {
    return {
      status: 'unknown',
      dataGap: true,
      crossedClosure,
      tp1Hit: tp1,
      tp2Hit: tp2,
      tp3Hit: tp3,
      stopHit: stop,
      stopAtEntry: false,
      tp1At,
      tp2At,
      tp3At,
      stopAt,
      exitAt: null,
      exitPrice: null,
      resultR1: null,
      resultR2: null,
      resultR3: null,
      resultRManaged: null,
      mfeR: mfe,
      maeR: mae,
      bars,
      ratios: { r1: 0, r2: 0, r3: 0 },
    };
  }

  /* Passe 2 : stop ramené à l'entrée dès le TP1, objectif TP3. */
  let managedTp1 = false;
  let managedExit = null;
  let managedPrice = null;
  let managedAt = null;
  for (const candle of walk) {
    const stopNow = managedTp1 ? trade.entry : trade.stop;
    if (reachStop(candle, stopNow)) {
      managedExit = managedTp1 ? 'breakeven' : 'stop';
      managedPrice = fillStop(stopNow, candle);
      managedAt = candle.epochSeconds;
      break;
    }
    if (!managedTp1 && reach(candle, trade.tp1)) managedTp1 = true;
    if (reach(candle, trade.tp3)) {
      managedExit = 'tp3';
      managedPrice = fillTp(trade.tp3, candle);
      managedAt = candle.epochSeconds;
      break;
    }
  }

  const expired = !stop && !tp1 && walk.length >= horizon;
  const status = stop ? 'loss' : tp1 ? 'win' : expired ? 'expired' : 'open';
  const stopR = stop ? rOf(stopPrice) : 0;

  const resultR1 = tp1 ? rOf(tp1Price) : stop ? stopR : rOf(lastClose);
  const resultR2 = tp2 ? rOf(tp2Price) : stop ? stopR : rOf(lastClose);
  const resultR3 = tp3 ? rOf(tp3Price) : stop ? stopR : rOf(lastClose);
  const resultRManaged =
    managedExit === 'stop'
      ? stopR
      : managedExit === 'breakeven' || managedExit === 'tp3'
        ? rOf(managedPrice)
        : rOf(lastClose);

  const exitPrice = stop
    ? stopPrice
    : tp3
      ? tp3Price
      : tp2
        ? tp2Price
        : tp1
          ? tp1Price
          : expired
            ? lastClose
            : null;
  const exitAt = stop
    ? stopAt
    : tp3
      ? tp3At
      : tp2
        ? tp2At
        : tp1
          ? tp1At
          : expired
            ? lastEpoch
            : null;

  return {
    status,
    expired,
    crossedClosure,
    dataGap: false,
    tp1Hit: tp1,
    tp2Hit: tp2,
    tp3Hit: tp3,
    stopHit: stop,
    stopAtEntry: managedExit === 'breakeven',
    tp1At,
    tp2At,
    tp3At,
    stopAt,
    exitAt: status === 'open' ? null : managedAt ?? exitAt,
    exitPrice: status === 'open' ? null : managedPrice ?? exitPrice,
    resultR1,
    resultR2,
    resultR3,
    resultRManaged,
    mfeR: mfe,
    maeR: mae,
    bars,
    ratios: {
      r1: Math.abs(trade.tp1 - trade.entry) / risk,
      r2: Math.abs(trade.tp2 - trade.entry) / risk,
      r3: Math.abs(trade.tp3 - trade.entry) / risk,
    },
  };
}

/**
 * Suivi d'un signal déjà émis : le TP1 a-t-il été touché, faut-il déplacer
 * le stop à l'entrée, où en est-on en R ?
 */
export function manageSignal(signal, candles) {
  if (!signal?.levels) return null;
  const { entry, risk } = ratiosOf(signal.levels);
  if (!risk) return null;
  const resolved = resolveTrade(
    {
      direction: signal.direction,
      entry,
      stop: signal.levels.stopLoss,
      tp1: signal.levels.tp1,
      tp2: signal.levels.tp2,
      tp3: signal.levels.tp3,
    },
    candles,
    Math.max(1, candles.length),
  );
  if (!resolved) return null;
  return {
    ...resolved,
    resultR: resolved.resultRManaged,
    progressR: resolved.mfeR,
    stopAtEntry: resolved.tp1Hit && !resolved.stopHit,
    extreme: signal.direction === 'SELL' ? entry - resolved.mfeR * risk : entry + resolved.mfeR * risk,
  };
}

function statBlock(trades, capital) {
  const resolved = trades.filter((t) => t.status === 'win' || t.status === 'loss' || t.status === 'expired');
  const unknown = trades.filter((t) => t.status === 'unknown');
  const open = trades.filter((t) => t.status === 'open');
  const n = resolved.length;
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const value = (t, key) => (Number.isFinite(t[key]) ? t[key] : 0);
  const rate = (key) => (n ? (resolved.filter((t) => value(t, key) > 0).length / n) * 100 : 0);
  const expectancy = (key) => (n ? sum(resolved.map((t) => value(t, key))) / n : 0);
  const total = (key) => sum(resolved.map((t) => value(t, key)));

  const chrono = [...resolved].sort((a, b) => (a.trigger || 0) - (b.trigger || 0));
  let equity = 0;
  let peak = 0;
  let drawdown = 0;
  let streak = 0;
  let worstStreak = 0;
  for (const trade of chrono) {
    const r = value(trade, 'resultRManaged');
    equity += r;
    peak = Math.max(peak, equity);
    drawdown = Math.min(drawdown, equity - peak);
    streak = r < 0 ? streak + 1 : 0;
    worstStreak = Math.max(worstStreak, streak);
  }

  const managed = chrono.map((t) => value(t, 'resultRManaged'));
  const grossWin = sum(managed.filter((r) => r > 0));
  const grossLoss = Math.abs(sum(managed.filter((r) => r < 0)));
  const resultUsd = sum(resolved.map((t) => value(t, 'resultRManaged') * value(t, 'riskUsd')));

  const winners = resolved.filter((t) => value(t, 'resultRManaged') > 0);
  const losers = resolved.filter((t) => value(t, 'resultRManaged') < 0);
  const avg = (list, key) => {
    const values = list.map((t) => t[key]).filter((v) => Number.isFinite(v));
    return values.length ? sum(values) / values.length : null;
  };

  return {
    signals: trades.length,
    resolved: n,
    open: open.length,
    unknown: unknown.length,
    wins: winners.length,
    losses: losers.length,
    winRate1: rate('resultR1'),
    winRate2: rate('resultR2'),
    winRate3: rate('resultR3'),
    expectancy1: expectancy('resultR1'),
    expectancy2: expectancy('resultR2'),
    expectancy3: expectancy('resultR3'),
    expectancyManaged: expectancy('resultRManaged'),
    total1: total('resultR1'),
    total2: total('resultR2'),
    total3: total('resultR3'),
    totalManaged: total('resultRManaged'),
    profitFactor: grossLoss ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
    worstStreak,
    maxDrawdownR: drawdown,
    resultUsd,
    resultPct: capital ? (resultUsd / capital) * 100 : null,
    avgWinner: { score: avg(winners, 'score'), adx: avg(winners, 'adx'), rsi: avg(winners, 'rsi') },
    avgLoser: { score: avg(losers, 'score'), adx: avg(losers, 'adx'), rsi: avg(losers, 'rsi') },
  };
}

/**
 * Statistiques du journal en avant. Les trades INCONNUS sont exclus : on ne
 * sait pas ce qui s'est passé pendant le trou de bougies, ils ne sont donc ni
 * gagnants ni perdants. Deux lectures : tous les signaux, et seulement ceux
 * qui auraient réellement déclenché une alerte.
 */
export function summarizeTracking(trades, { capital = null } = {}) {
  return {
    all: statBlock(trades, capital),
    alertable: statBlock(trades.filter((t) => t.alertEligible !== false), capital),
  };
}

/**
 * Rejoue le moteur bougie par bougie et mesure ce que chaque signal aurait donné.
 * Chaque barre appelle evaluate() puis transmet sa décision à analyze() : c'est
 * le même moteur que l'app en direct, le rejeu ne peut donc pas diverger du
 * signal réellement affiché.
 */
export function replay({
  modeKey,
  m5,
  m15,
  limit = 240,
  horizon = 12,
  capitalUsd = 50,
  riskPercent = 0.5,
  spreadUsd = 0.6,
  settings = undefined,
  engineSettings = undefined,
  symbol = 'frxXAUUSD',
}) {
  const mode = MODES[modeKey];
  const step = mode.entrySeconds === M15 ? 3 : 1;
  const forwardCandles = horizon * step;
  const start = Math.max(60, m5.length - limit * step);
  const engine = engineSettings || { ...DEFAULT_SETTINGS, capital: capitalUsd, riskPercent };
  const trades = [];
  let busyUntil = -1;
  let windowFrom = null;
  let windowTo = null;
  let tested = 0;

  for (let i = start; i < m5.length - forwardCandles - 1; i += step) {
    if (i < busyUntil) continue;
    /* Période réellement testée, signaux ou non. */
    if (windowFrom == null) windowFrom = m5[i].epochSeconds;
    windowTo = m5[i].epochSeconds;
    const nowEpochSeconds = m5[i].epochSeconds + M5;
    const quote = {
      price: m5[i].close,
      bid: m5[i].close - spreadUsd / 2,
      ask: m5[i].close + spreadUsd / 2,
      spread: spreadUsd,
      epochSeconds: nowEpochSeconds,
    };
    const decision = evaluate({ symbol, m5, m15, quote, now: nowEpochSeconds, settings: engine });
    tested += 1;
    if (!decision || decision.type !== 'signal') continue;

    const prepared = prepareInputs(modeKey, m5.slice(0, i + 1), m15, nowEpochSeconds);
    const snapshot = analyze({
      modeKey,
      entryCandles: prepared.entry,
      confirmCandles: prepared.confirm,
      contextCandles: prepared.context,
      bid: quote.bid,
      ask: quote.ask,
      nowEpochSeconds,
      quoteAgeSeconds: 0,
      capitalUsd,
      riskPercent,
      settings,
      decision,
    });
    if (snapshot.state !== STATE.CONFIRME || !snapshot.levels) continue;

    const forward = m5.slice(i + 1, i + 1 + forwardCandles);
    const outcome = resolveTrade(
      {
        direction: snapshot.direction,
        entry: snapshot.levels.entry,
        stop: snapshot.levels.stopLoss,
        tp1: snapshot.levels.tp1,
        tp2: snapshot.levels.tp2,
        tp3: snapshot.levels.tp3,
      },
      forward,
      forwardCandles,
    );
    if (!outcome || outcome.status === 'unknown') continue;

    busyUntil = i + 1 + (outcome.bars || forwardCandles);
    trades.push({
      epochSeconds: m5[i].epochSeconds,
      direction: snapshot.direction,
      score: snapshot.score,
      session: sessionOf(m5[i].epochSeconds),
      resultR: outcome.resultRManaged,
      resultR1: outcome.resultR1,
      resultR2: outcome.resultR2,
      resultR3: outcome.resultR3,
      resolved: outcome.status !== 'open',
      lots: snapshot.levels.lots,
    });
  }

  return {
    ...summarize(trades),
    period: {
      from: windowFrom,
      to: windowTo,
      candles: m5.length,
      tested,
      horizon,
      forwardCandles,
    },
  };
}

export function summarize(trades) {
  const closed = trades.filter((t) => t.resolved);
  const wins = closed.filter((t) => t.resultR > 0);
  const losses = closed.filter((t) => t.resultR < 0);
  const totalR = closed.reduce((sum, t) => sum + t.resultR, 0);
  const grossWin = wins.reduce((sum, t) => sum + t.resultR, 0);
  const grossLoss = Math.abs(losses.reduce((sum, t) => sum + t.resultR, 0));

  let peak = 0;
  let equity = 0;
  let maxDrawdown = 0;
  let streak = 0;
  let worstStreak = 0;
  for (const trade of closed) {
    equity += trade.resultR;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.min(maxDrawdown, equity - peak);
    streak = trade.resultR < 0 ? streak + 1 : 0;
    worstStreak = Math.max(worstStreak, streak);
  }

  const bySession = {};
  for (const trade of closed) {
    const bucket = (bySession[trade.session] ||= { trades: 0, wins: 0, totalR: 0 });
    bucket.trades += 1;
    if (trade.resultR > 0) bucket.wins += 1;
    bucket.totalR += trade.resultR;
  }

  return {
    signals: trades.length,
    closed: closed.length,
    pending: trades.length - closed.length,
    wins: wins.length,
    losses: losses.length,
    winRate: closed.length ? (wins.length / closed.length) * 100 : 0,
    totalR,
    expectancyR: closed.length ? totalR / closed.length : 0,
    profitFactor: grossLoss ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
    maxDrawdownR: maxDrawdown,
    worstStreak,
    bySession,
    trades,
  };
}
