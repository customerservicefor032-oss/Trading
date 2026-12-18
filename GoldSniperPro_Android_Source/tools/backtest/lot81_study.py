#!/usr/bin/env python3
"""Étude lot 8.1 : distribution des scores, seuil minScore, et stratégies de sortie.

Mêmes entrées pour toutes les variantes de sortie (règle d'entrée figée) : c'est la
condition pour comparer les sorties sans mélanger deux effets.
Aucune conclusion de rentabilité n'est tirée : les chiffres sont des mesures avec IC.
"""
import argparse
import json
import math
import statistics as st
import sys

sys.path.insert(0, "/workspace/recovery/build/GoldSniperPro_Android_Source/tools/backtest")
import engine_backtest as eb


def wilson(k, n, z=1.96):
    if n == 0:
        return (0.0, 0.0)
    p = k / n
    den = 1 + z * z / n
    c = (p + z * z / (2 * n)) / den
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return max(0.0, c - h), min(1.0, c + h)


def score_v1(eng, j, direction, atr, spread):
    """Score actuel (v1.7) : recopié de SignalEngine.score."""
    s = eng.s
    sign = 1.0 if direction == "B" else -1.0
    m15j = eng._map[j][1]
    m15atr = eng.m15_atr[m15j] if m15j is not None else None
    trend_sep = sign * (eng.e50[j] - eng.e200[j]) / max(atr * 0.5, 1e-9)
    mom_sep = sign * (eng.e9[j] - eng.e21[j]) / max(atr * 0.3, 1e-9)
    m15_ref = (m15atr if m15atr else atr) * 0.5
    m15_sep = sign * (eng.m15_f[m15j] - eng.m15_s[m15j]) / max(m15_ref, 1e-9)
    macd_ratio = abs(eng.macd_hist[j]) / max(atr * 0.15, 1e-9)
    adx_ratio = (eng.adx[j] - s.adx_min) / max(s.adx_strong - s.adx_min, 1e-9)
    rmin, rmax = (s.rsi_buy_min, s.rsi_buy_max) if direction == "B" else (s.rsi_sell_min, s.rsi_sell_max)
    centre, half = (rmin + rmax) / 2, max((rmax - rmin) / 2, 1e-9)
    rsi_q = 1 - abs(eng.rsi[j] - centre) / half
    spread_q = 1 - spread / max(s.max_spread_atr_ratio * atr, 1e-9)

    def pts(r, mx):
        return round(min(max(r, 0.0), 1.0) * mx)

    return min(100, pts(trend_sep, 20) + pts(m15_sep, 20) + pts(mom_sep, 15)
               + pts(macd_ratio, 15) + pts(adx_ratio, 15) + pts(rsi_q, 10) + pts(spread_q, 5))


def score_v2(eng, j, direction, atr, spread):
    """Score v2 : quatre familles, une seule fois chacune.

    Tendance M5 40 · Confirmation M15 30 · Momentum (MACD seul) 20 · RSI 10.
    ADX et spread ne rapportent plus de points : ce sont des filtres binaires.
    """
    s = eng.s
    sign = 1.0 if direction == "B" else -1.0
    m15j = eng._map[j][1]
    m15atr = eng.m15_atr[m15j] if m15j is not None else None
    trend_ratio = abs(eng.e50[j] - eng.e200[j]) / max(atr * 1.5, 1e-9)
    m15_ratio = abs(eng.m15_f[m15j] - eng.m15_s[m15j]) / max((m15atr or atr) * 0.75, 1e-9)
    macd_ratio = abs(eng.macd_hist[j]) / max(atr * 0.5, 1e-9)
    rmin, rmax = (s.rsi_buy_min, s.rsi_buy_max) if direction == "B" else (s.rsi_sell_min, s.rsi_sell_max)
    centre, half = (rmin + rmax) / 2, max((rmax - rmin) / 2, 1e-9)
    rsi_ratio = 1 - abs(eng.rsi[j] - centre) / half

    def pts(r, mx):
        return round(min(max(r, 0.0), 1.0) * mx)

    return min(100, pts(trend_ratio, 40) + pts(m15_ratio, 30) + pts(macd_ratio, 20) + pts(rsi_ratio, 10))


# ------------------------------------------------------------------ sorties
def simulate_exit(eng, j, direction, atr, spread, kind, horizon=24, slippage=0.10):
    """Simule une stratégie de sortie. Retourne (R net, durée, étiquette)."""
    s = eng.s
    sign = 1.0 if direction == "B" else -1.0
    entry = eng.closes[j]
    risk = max(s.sl_atr * atr, s.sl_spread * spread)
    cost = (spread + slippage) / risk
    stop = entry - sign * risk
    ema21 = eng.e21

    def r_of(price):
        return sign * (price - entry) / risk

    partial_done = False
    be_done = False
    trail = stop

    for t in range(j + 1, min(j + 1 + horizon, len(eng.m5))):
        c = eng.m5[t]
        high, low, close = c["high"], c["low"], c["close"]
        hit_stop = (low <= stop) if sign > 0 else (high >= stop)

        if kind == "E1_TP_FIXE":
            if hit_stop:
                return -1.0 - cost, t - j, "SL"
            if (high >= entry + sign * 1.0 * risk) if sign > 0 else (low <= entry + sign * 1.0 * risk):
                return 1.0 - cost, t - j, "TP1"

        elif kind == "E2_PARTIEL":
            if not partial_done and ((high >= entry + sign * 1.0 * risk) if sign > 0
                                     else (low <= entry + sign * 1.0 * risk)):
                partial_done = True
                stop = entry  # break-even sur le reste
                if (high >= entry + sign * s.tp2 * risk) if sign > 0 else (low <= entry + sign * s.tp2 * risk):
                    return 0.5 * 1.0 + 0.5 * s.tp2 - cost, t - j, "TP2"
                continue
            if hit_stop:
                base = -1.0 if not partial_done else 0.0
                return base - cost, t - j, "SL" if not partial_done else "BE"

        elif kind == "E3_TRAIL":
            if hit_stop:
                return r_of(stop) - cost, t - j, "TRAIL" if trail > stop - 1e-9 else "SL"
            if (close - entry) * sign >= 0.5 * risk:
                trail = max(trail, close - sign * 1.0 * atr) if sign > 0 else min(trail, close + 1.0 * atr)
                stop = max(stop, trail) if sign > 0 else min(stop, trail)

        elif kind == "E4_BREAK_EVEN":
            if hit_stop:
                return (-1.0 if not be_done else 0.0) - cost, t - j, "SL" if not be_done else "BE"
            if (high - entry) * sign >= 0.75 * risk:
                be_done = True
                stop = entry
            if (high >= entry + sign * s.tp3 * risk) if sign > 0 else (low <= entry + sign * s.tp3 * risk):
                return s.tp3 - cost, t - j, "TP3"

        elif kind == "E5_STRUCTURE":
            if hit_stop:
                return -1.0 - cost, t - j, "SL"
            if ema21[t] is not None and ((sign > 0 and close < ema21[t]) or (sign < 0 and close > ema21[t])):
                return r_of(close) - cost, t - j, "STRUCT"

    last = min(j + horizon, len(eng.m5) - 1)
    return r_of(eng.m5[last]["close"]) - cost, last - j, "TEMPS"


def summarize(name, rows, days):
    n = len(rows)
    if n == 0:
        print(f"{name:28s} | aucun trade")
        return
    rs = [r[0] for r in rows]
    wins = [r for r in rs if r > 0]
    eq = peak = dd = 0.0
    streak = worst = 0
    for r in rs:
        eq += r
        peak = max(peak, eq)
        dd = max(dd, peak - eq)
        if r < 0:
            streak += 1
            worst = max(worst, streak)
        else:
            streak = 0
    gw = sum(r for r in rs if r > 0)
    gl = -sum(r for r in rs if r < 0)
    pf = gw / gl if gl > 0 else float("inf")
    lo, hi = wilson(len(wins), n)
    dur = st.median([r[1] for r in rows])
    print(f"{name:28s} | {n:4d} trades ({n/days:5.2f}/j) | gagnants {100*len(wins)/n:5.1f} % "
          f"[{100*lo:4.1f}-{100*hi:4.1f}] | PF {pf:4.2f} | EV {st.mean(rs):+.3f} R | "
          f"DD {dd:5.1f} R | série perdante {worst} | durée médiane {dur} bougies")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--m5", required=True)
    ap.add_argument("--m15", required=True)
    ap.add_argument("--spread", type=float, default=0.92)
    ap.add_argument("--slippage", type=float, default=0.10)
    args = ap.parse_args()

    m5 = json.load(open(args.m5))
    m15 = json.load(open(args.m15))
    days = (m5[-1]["epoch"] - m5[0]["epoch"]) / 86400
    s = eb.Settings(spread=args.spread)
    eng = eb.Engine(m5, m15, s)

    entries = []
    for j in range(len(m5)):
        res = eng.evaluate(j)
        if res is not None:
            d, sc, atr = res
            entries.append((j, d, atr, score_v1(eng, j, d, atr, s.spread),
                            score_v2(eng, j, d, atr, s.spread)))
    print(f"Échantillon : {len(m5)} M5, {days:.1f} jours | entrées (règle actuelle) : {len(entries)}")
    print(f"Spread {args.spread:.2f} USD + slippage {args.slippage:.2f} USD\n")

    print("=== A. Distribution des scores ===")
    for label, idx in (("score v1 (actuel)", 3), ("score v2 (familles)", 4)):
        vals = sorted(e[idx] for e in entries)
        print(f"{label:20s} min {vals[0]:3d} | p10 {vals[int(0.1*len(vals))]:3d} | "
              f"médiane {st.median(vals):5.1f} | p90 {vals[int(0.9*len(vals))]:3d} | max {vals[-1]:3d}")

    print("\n=== B. Effet d'un seuil minScore (proxy TP1 1R avant SL 1,2 ATR, 24 bougies) ===")
    rows = [(eb.simulate(eng, j, d, atr, horizon=24), sv2) for j, d, atr, _, sv2 in entries]
    for thr in (0, 40, 50, 55, 60, 65, 70, 75):
        kept = [(t, sc) for t, sc in rows if sc >= thr]
        if not kept:
            print(f"  seuil {thr:3d} : aucun trade conservé")
            continue
        rs = [t.r - (args.spread + args.slippage) / max(s.sl_atr * eng.atr[t.index], 1e-9)
              for t, _ in kept]
        wins = [r for r in rs if r > 0]
        gw = sum(r for r in rs if r > 0)
        gl = -sum(r for r in rs if r < 0)
        lo, hi = wilson(len(wins), len(rs))
        print(f"  seuil {thr:3d} : {len(rs):3d} trades ({100*len(rs)/len(rows):4.0f} % conservés) | "
              f"gagnants {100*len(wins)/len(rs):5.1f} % [{100*lo:4.1f}-{100*hi:4.1f}] | "
              f"PF {gw/gl if gl else float('inf'):4.2f} | EV {st.mean(rs):+.3f} R")

    print("\n=== C. Stratégies de sortie (mêmes entrées, mêmes coûts) ===")
    for kind in ("E1_TP_FIXE", "E2_PARTIEL", "E3_TRAIL", "E4_BREAK_EVEN", "E5_STRUCTURE"):
        rows_exit = [simulate_exit(eng, j, d, atr, s.spread, kind, horizon=24, slippage=args.slippage)[:2]
                     for j, d, atr, _, _ in entries]
        summarize(kind, rows_exit, days)

    print("\n=== D. Sorties par sens (E1 vs E5) ===")
    for kind in ("E1_TP_FIXE", "E5_STRUCTURE"):
        for side in ("B", "S"):
            sub = [simulate_exit(eng, j, d, atr, s.spread, kind, horizon=24, slippage=args.slippage)[:2]
                   for j, d, atr, _, _ in entries if d == side]
            summarize(f"{kind} {'BUY' if side == 'B' else 'SELL'}", sub, days)


if __name__ == "__main__":
    main()
