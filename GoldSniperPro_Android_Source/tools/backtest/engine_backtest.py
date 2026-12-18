#!/usr/bin/env python3
"""
Banc de mesure du moteur GOLD SNIPER PRO — portage fidèle de `SignalEngine.kt`.

But : mesurer l'effet d'une règle **avant** de la coder dans l'application.
Ce script ne prouve aucune rentabilité : il compare des variantes de filtres sur un
échantillon limité, avec des sorties simulées et un spread constant.

Les indicateurs reproduisent `engine/Indicators.kt` à l'identique (amorçage EMA par SMA,
ATR/ADX de Wilder). Le spread n'est pas disponible dans l'historique Deriv : il est
modélisé par une constante, et une analyse de sensibilité est fournie.

Usage :
    python3 engine_backtest.py --m5 candles_m5.json --m15 candles_m15.json
"""
from __future__ import annotations

import argparse
import bisect
import json
import math
import statistics as st
from dataclasses import dataclass, field
from typing import Callable, Optional


# --------------------------------------------------------------------------- indicateurs
def ema(values, period):
    if period <= 0 or len(values) < period:
        return [None] * len(values)
    out = [None] * len(values)
    k = 2.0 / (period + 1)
    out[period - 1] = sum(values[:period]) / period
    for i in range(period, len(values)):
        out[i] = values[i] * k + out[i - 1] * (1 - k)
    return out


def true_ranges(candles):
    tr = [candles[0]["high"] - candles[0]["low"]]
    for i in range(1, len(candles)):
        h, l, pc = candles[i]["high"], candles[i]["low"], candles[i - 1]["close"]
        tr.append(max(h - l, abs(h - pc), abs(l - pc)))
    return tr


def atr(candles, period=14):
    if len(candles) < period:
        return [None] * len(candles)
    tr = true_ranges(candles)
    out = [None] * len(candles)
    out[period - 1] = sum(tr[:period]) / period
    for i in range(period, len(candles)):
        out[i] = (out[i - 1] * (period - 1) + tr[i]) / period
    return out


def rsi(closes, period=14):
    out = [None] * len(closes)
    if len(closes) < period + 1:
        return out
    gains = losses = 0.0
    for i in range(1, period + 1):
        d = closes[i] - closes[i - 1]
        gains += d if d > 0 else 0.0
        losses += -d if d < 0 else 0.0
    ag, al = gains / period, losses / period
    out[period] = 100.0 if al == 0 else 100 - 100 / (1 + ag / al)
    for i in range(period + 1, len(closes)):
        d = closes[i] - closes[i - 1]
        ag = (ag * (period - 1) + (d if d > 0 else 0.0)) / period
        al = (al * (period - 1) + (-d if d < 0 else 0.0)) / period
        out[i] = 100.0 if al == 0 else 100 - 100 / (1 + ag / al)
    return out


def macd(closes, fast=12, slow=26, signal=9):
    f, s = ema(closes, fast), ema(closes, slow)
    line = [None if (f[i] is None or s[i] is None) else f[i] - s[i] for i in range(len(closes))]
    compact = [v for v in line if v is not None]
    sig_compact = ema(compact, signal)
    sig = [None] * len(closes)
    j = 0
    for i, v in enumerate(line):
        if v is not None:
            sig[i] = sig_compact[j]
            j += 1
    hist = [None if (line[i] is None or sig[i] is None) else line[i] - sig[i] for i in range(len(closes))]
    return line, sig, hist


def adx(candles, period=14):
    size = len(candles)
    empty = ([None] * size, [None] * size, [None] * size)
    if size < 2 * period:
        return empty
    tr = [0.0] * size
    pdm = [0.0] * size
    mdm = [0.0] * size
    for i in range(1, size):
        c, p = candles[i], candles[i - 1]
        up, down = c["high"] - p["high"], p["low"] - c["low"]
        pdm[i] = up if (up > down and up > 0) else 0.0
        mdm[i] = down if (down > up and down > 0) else 0.0
        tr[i] = max(c["high"] - c["low"], abs(c["high"] - p["close"]), abs(c["low"] - p["close"]))
    plus = [None] * size
    minus = [None] * size
    dx = [None] * size
    out = [None] * size
    str_, sp, sm = sum(tr[1:period + 1]), sum(pdm[1:period + 1]), sum(mdm[1:period + 1])
    for i in range(period, size):
        if i > period:
            str_ = str_ - str_ / period + tr[i]
            sp = sp - sp / period + pdm[i]
            sm = sm - sm / period + mdm[i]
        p = 0.0 if str_ == 0 else 100.0 * sp / str_
        m = 0.0 if str_ == 0 else 100.0 * sm / str_
        plus[i], minus[i] = p, m
        dx[i] = 0.0 if (p + m) == 0 else 100.0 * abs(p - m) / (p + m)
    first = 2 * period - 1
    out[first] = sum(dx[period:first + 1]) / period
    for i in range(first + 1, size):
        out[i] = (out[i - 1] * (period - 1) + dx[i]) / period
    return out, plus, minus


def percentile(sorted_values, q):
    if not sorted_values:
        return float("nan")
    pos = (len(sorted_values) - 1) * q
    lo, hi = math.floor(pos), math.ceil(pos)
    if lo == hi:
        return sorted_values[lo]
    return sorted_values[lo] + (sorted_values[hi] - sorted_values[lo]) * (pos - lo)


# --------------------------------------------------------------------------- paramètres
@dataclass
class Settings:
    ema_fast: int = 9
    ema_mid: int = 21
    ema_slow: int = 50
    ema_trend: int = 200
    rsi_period: int = 14
    macd_fast: int = 12
    macd_slow: int = 26
    macd_signal: int = 9
    adx_period: int = 14
    atr_period: int = 14
    m15_ema_fast: int = 21
    m15_ema_slow: int = 50
    cross_lookback: int = 2
    adx_min: float = 20.0
    adx_strong: float = 35.0
    rsi_buy_min: float = 45.0
    rsi_buy_max: float = 70.0
    rsi_sell_min: float = 30.0
    rsi_sell_max: float = 55.0
    max_spread_usd: float = 1.50
    max_spread_atr_ratio: float = 0.30
    atr_lookback: int = 100
    atr_p20: float = 0.20
    atr_p95: float = 0.95
    atr_tolerance: float = 0.02
    sl_atr: float = 1.2
    sl_spread: float = 2.0
    tp1: float = 1.0
    tp2: float = 1.6
    tp3: float = 2.2
    min_score: int = 0
    spread: float = 0.92          # médiane mesurée sur le flux réel (25/11/2026)


# --------------------------------------------------------------------------- moteur
class Engine:
    def __init__(self, m5, m15, settings: Settings, trend_rule: Optional[Callable] = None):
        self.m5 = m5
        self.m15 = m15
        self.s = settings
        self.closes = [c["close"] for c in m5]
        self.e9 = ema(self.closes, settings.ema_fast)
        self.e21 = ema(self.closes, settings.ema_mid)
        self.e50 = ema(self.closes, settings.ema_slow)
        self.e200 = ema(self.closes, settings.ema_trend)
        self.rsi = rsi(self.closes, settings.rsi_period)
        self.macd_line, self.macd_sig, self.macd_hist = macd(
            self.closes, settings.macd_fast, settings.macd_slow, settings.macd_signal)
        self.adx, self.plus_di, self.minus_di = adx(m5, settings.adx_period)
        self.atr = atr(m5, settings.atr_period)
        self.trend_rule = (lambda j: trend_rule(self, j)) if trend_rule else self.current_trend_rule
        # M15 aligné, projeté sur chaque bougie M5 (dernière M15 clôturée avant la clôture M5)
        self.m15_close = [c["close"] for c in m15]
        self.m15_epoch = [c["epoch"] for c in m15]
        self.m15_f = ema(self.m15_close, settings.m15_ema_fast)
        self.m15_s = ema(self.m15_close, settings.m15_ema_slow)
        self.m15_atr = atr(m15, settings.atr_period)
        self._map = self._map_m15()

    def _map_m15(self):
        out = []
        for c in self.m5:
            t = c["epoch"] + 300
            j = bisect.bisect_right(self.m15_epoch, t - 900) - 1
            if j < 0 or self.m15_f[j] is None or self.m15_s[j] is None:
                out.append(None)
                continue
            close = self.m15_close[j]
            bull = self.m15_f[j] > self.m15_s[j] and close > self.m15_s[j]
            bear = self.m15_f[j] < self.m15_s[j] and close < self.m15_s[j]
            out.append(("B" if bull else "S" if bear else "I", j))
        return out

    # --- règles de tendance -------------------------------------------------
    def current_trend_rule(self, j):
        """Règle v1.7 : EMA50/EMA200 alignées ET prix du bon côté de l'EMA50."""
        close, f, s = self.closes[j], self.e50[j], self.e200[j]
        if f is None or s is None:
            return None
        if f > s and close > f:
            return "B"
        if f < s and close < f:
            return "S"
        return "I"

    def _cross_recent(self, j, bullish):
        for off in range(self.s.cross_lookback + 1):
            i = j - off
            if i < 1:
                return False
            vals = (self.e9[i], self.e21[i], self.e9[i - 1], self.e21[i - 1])
            if any(v is None for v in vals):
                return False
            if bullish and self.e9[i] > self.e21[i] and self.e9[i - 1] <= self.e21[i - 1]:
                return True
            if not bullish and self.e9[i] < self.e21[i] and self.e9[i - 1] >= self.e21[i - 1]:
                return True
        return False

    def _band(self, j):
        hist = [v for v in self.atr[:j] if v is not None][-self.s.atr_lookback:]
        if len(hist) < 20:
            return None
        hist.sort()
        return percentile(hist, self.s.atr_p20), percentile(hist, self.s.atr_p95)

    def _score(self, direction, j, atr_now, spread):
        s = self.s
        sign = 1.0 if direction == "B" else -1.0
        m15_j = self._map[j][1]
        m15_atr = self.m15_atr[m15_j] if m15_j is not None else None
        trend_sep = sign * (self.e50[j] - self.e200[j]) / max(atr_now * 0.5, 1e-9)
        mom_sep = sign * (self.e9[j] - self.e21[j]) / max(atr_now * 0.3, 1e-9)
        m15_ref = (m15_atr if m15_atr else atr_now) * 0.5
        m15_sep = sign * (self.m15_f[m15_j] - self.m15_s[m15_j]) / max(m15_ref, 1e-9)
        macd_ratio = abs(self.macd_hist[j]) / max(atr_now * 0.15, 1e-9)
        adx_ratio = (self.adx[j] - s.adx_min) / max(s.adx_strong - s.adx_min, 1e-9)
        rmin, rmax = (s.rsi_buy_min, s.rsi_buy_max) if direction == "B" else (s.rsi_sell_min, s.rsi_sell_max)
        centre, half = (rmin + rmax) / 2, max((rmax - rmin) / 2, 1e-9)
        rsi_q = 1 - abs(self.rsi[j] - centre) / half
        spread_q = 1 - spread / max(s.max_spread_atr_ratio * atr_now, 1e-9)

        def pts(ratio, mx):
            return round(min(max(ratio, 0.0), 1.0) * mx)

        return min(100, pts(trend_sep, 20) + pts(m15_sep, 20) + pts(mom_sep, 15)
                   + pts(macd_ratio, 15) + pts(adx_ratio, 15) + pts(rsi_q, 10) + pts(spread_q, 5))

    def evaluate(self, j):
        """Renvoie (direction, score, atr) ou None. Ordre des filtres = SignalEngine.kt."""
        s = self.s
        atr_now = self.atr[j]
        if atr_now is None or self.e200[j] is None:
            return None
        spread = s.spread
        if spread > s.max_spread_usd or spread > s.max_spread_atr_ratio * atr_now:
            return None
        band = self._band(j)
        if band:
            lo = band[0] * (1 - s.atr_tolerance)
            hi = band[1] * (1 + s.atr_tolerance)
            if atr_now < lo - 1e-9 or atr_now > hi + 1e-9:
                return None
        if self.rsi[j] is None or self.macd_hist[j] is None or self.adx[j] is None:
            return None
        m15 = self._map[j]
        if m15 is None:
            return None
        trend = self.trend_rule(j)
        if trend not in ("B", "S"):
            return None
        if m15[0] != trend:
            return None
        bullish = trend == "B"
        if not self._cross_recent(j, bullish):
            return None
        if self.adx[j] < s.adx_min:
            return None
        if bullish and self.plus_di[j] <= self.minus_di[j]:
            return None
        if not bullish and self.minus_di[j] <= self.plus_di[j]:
            return None
        if bullish and not (s.rsi_buy_min <= self.rsi[j] <= s.rsi_buy_max):
            return None
        if not bullish and not (s.rsi_sell_min <= self.rsi[j] <= s.rsi_sell_max):
            return None
        if bullish and self.macd_hist[j] <= 0:
            return None
        if not bullish and self.macd_hist[j] >= 0:
            return None
        score = self._score(trend, j, atr_now, spread)
        if score < s.min_score:
            return None
        return trend, score, atr_now


# --------------------------------------------------------------------------- sortie simulée
@dataclass
class Trade:
    index: int
    epoch: int
    direction: str
    score: int
    r: float
    outcome: str


def simulate(engine: Engine, j, direction, atr_now, horizon=24):
    """Gestion simple : SL 1,2 ATR / TP1 1R / TP2 1,6R / TP3 2,2R. SL prioritaire si ambigu."""
    s = engine.s
    entry = engine.closes[j]
    risk = max(s.sl_atr * atr_now, s.sl_spread * s.spread)
    sign = 1.0 if direction == "B" else -1.0
    sl = entry - sign * risk
    tps = [(s.tp1, entry + sign * s.tp1 * risk, "TP1"),
           (s.tp2, entry + sign * s.tp2 * risk, "TP2"),
           (s.tp3, entry + sign * s.tp3 * risk, "TP3")]
    for t in range(j + 1, min(j + 1 + horizon, len(engine.m5))):
        c = engine.m5[t]
        hit_sl = (c["low"] <= sl) if sign > 0 else (c["high"] >= sl)
        if hit_sl:
            return Trade(j, engine.m5[j]["epoch"], direction, 0, -1.0, "SL")
        for ratio, level, name in tps:
            hit = (c["high"] >= level) if sign > 0 else (c["low"] <= level)
            if hit:
                return Trade(j, engine.m5[j]["epoch"], direction, 0, ratio, name)
    exit_price = engine.m5[min(j + horizon, len(engine.m5) - 1)]["close"]
    r = sign * (exit_price - entry) / risk
    return Trade(j, engine.m5[j]["epoch"], direction, 0, r, "TEMPS")


# --------------------------------------------------------------------------- métriques
def wilson(k, n, z=1.96):
    if n == 0:
        return (0.0, 0.0)
    p = k / n
    den = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / den
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return (max(0.0, centre - half), min(1.0, centre + half))


def report(name, trades, days, spread_cost_r=0.0):
    n = len(trades)
    if n == 0:
        print(f"{name:44s} | aucun trade")
        return
    wins = [t for t in trades if t.r > 0]
    tp1 = [t for t in trades if t.outcome in ("TP1", "TP2", "TP3")]
    eq = 0.0
    peak = 0.0
    max_dd = 0.0
    streak = worst = 0
    for t in trades:
        eq += t.r - spread_cost_r
        peak = max(peak, eq)
        max_dd = max(max_dd, peak - eq)
        if t.r < 0:
            streak += 1
            worst = max(worst, streak)
        else:
            streak = 0
    gross_win = sum(t.r for t in trades if t.r > 0)
    gross_loss = -sum(t.r for t in trades if t.r < 0)
    pf = gross_win / gross_loss if gross_loss > 0 else float("inf")
    ev = st.mean([t.r for t in trades]) - spread_cost_r
    lo, hi = wilson(len(wins), n)
    print(f"{name:44s} | {n:4d} trades ({n/days:5.2f}/j) | TP atteint {100*len(tp1)/n:5.1f} % "
          f"[{100*lo:4.1f}–{100*hi:4.1f}] | PF {pf:4.2f} | EV {ev:+.3f} R | DD max {max_dd:5.1f} R | "
          f"pertes consécutives max {worst}")


# --------------------------------------------------------------------------- variantes
def make_variants(s: Settings):
    def structure(engine, j):
        """Structure seule : EMA50/EMA200 alignées, prix au-delà de l'EMA200 (plus de veto de repli)."""
        close, f, t = engine.closes[j], engine.e50[j], engine.e200[j]
        if f is None or t is None:
            return None
        if f > t and close > t:
            return "B"
        if f < t and close < t:
            return "S"
        return "I"

    def separation(engine, j):
        """Tendance confirmée = écart EMA ≥ 0,5 ATR et prix du bon côté ; sinon indécis."""
        close, f, t, a = engine.closes[j], engine.e50[j], engine.e200[j], engine.atr[j]
        if f is None or t is None or a is None:
            return None
        sep = abs(f - t) / a
        if f > t and close > f and sep >= 0.5:
            return "B"
        if f < t and close < f and sep >= 0.5:
            return "S"
        return "I"

    def two_level(engine, j):
        """Tendance confirmée (écart ≥ 0,5 ATR) OU tendance naissante (pente EMA50 +
        cassure de structure 6 bougies + M15 qui se retourne)."""
        close, f, t, a = engine.closes[j], engine.e50[j], engine.e200[j], engine.atr[j]
        if f is None or t is None or a is None or j < 6:
            return None
        sep = abs(f - t) / a
        slope = (engine.e50[j] - engine.e50[j - 3]) / 3.0 if engine.e50[j - 3] is not None else 0.0
        for d, sign in (("B", 1.0), ("S", -1.0)):
            right_side = close > f if sign > 0 else close < f
            if not right_side:
                continue
            if sep >= 0.5 and ((f > t) if sign > 0 else (f < t)):
                return d
            swing_high = max(c["high"] for c in engine.m5[j - 6:j])
            swing_low = min(c["low"] for c in engine.m5[j - 6:j])
            broke = close > swing_high if sign > 0 else close < swing_low
            m15 = engine._map[j]
            m15_slope_ok = False
            if m15 and m15[1] >= 3 and engine.m15_f[m15[1] - 3] is not None:
                m15_slope_ok = (engine.m15_f[m15[1]] - engine.m15_f[m15[1] - 3]) * sign > 0
            if sep < 0.5 and slope * sign > 0 and broke and m15_slope_ok:
                return d
        return "I"

    return {"A_actuelle": None, "B_structure": structure, "C_separation_ATR": separation,
            "D_deux_niveaux": two_level}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--m5", required=True)
    ap.add_argument("--m15", required=True)
    ap.add_argument("--spread", type=float, default=0.92)
    ap.add_argument("--horizon", type=int, default=24)
    args = ap.parse_args()

    m5 = json.load(open(args.m5))
    m15 = json.load(open(args.m15))
    days = (m5[-1]["epoch"] - m5[0]["epoch"]) / 86400
    print(f"Échantillon : {len(m5)} M5, {len(m15)} M15, {days:.1f} jours calendaires")
    print(f"Spread modélisé : {args.spread:.2f} USD | horizon {args.horizon} bougies M5\n")

    s = Settings(spread=args.spread)
    for name, rule in make_variants(s).items():
        engine = Engine(m5, m15, s, trend_rule=rule)
        trades = []
        for j in range(len(m5)):
            res = engine.evaluate(j)
            if res is None:
                continue
            direction, score, atr_now = res
            t = simulate(engine, j, direction, atr_now, horizon=args.horizon)
            t.score = score
            trades.append(t)
        # coût du spread en R (aller-retour) sur le trade médian
        med_risk = max(s.sl_atr * st.median([engine.atr[t.index] for t in trades]), 1e-9) if trades else 1.0
        cost = args.spread / med_risk
        report(name, trades, days, spread_cost_r=cost)
        buys = [t for t in trades if t.direction == "B"]
        sells = [t for t in trades if t.direction == "S"]
        if buys and sells:
            report(f"  {name} — BUY", buys, days, cost)
            report(f"  {name} — SELL", sells, days, cost)


if __name__ == "__main__":
    main()
