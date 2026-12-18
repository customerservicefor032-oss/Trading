#!/usr/bin/env python3
"""Lot 8.2 — étude des sorties, protocole développement / validation / test.

Entrées figées : moteur v1.8 (RSI 52-70 / 30-48, score v2, seuil 50).
Aucune règle d'entrée n'est modifiée par ce script ; seule la sortie change.

Découpage chronologique strict, sans recouvrement :
  développement : première moitié de l'historique  (choix des variantes)
  validation    : quart suivant                     (confirmation)
  test final    : dernier quart                     (évaluation unique, jamais utilisée pour régler)

Coûts : spread + slippage déduits de chaque trade, en R.
Aucune conclusion de rentabilité n'est tirée : les chiffres sont des mesures avec IC 95 %.
"""
import argparse
import json
import math
import statistics as st
import sys

sys.path.insert(0, "/workspace/recovery/build/GoldSniperPro_Android_Source/tools/backtest")
import engine_backtest as eb
from lot81_study import score_v2, wilson

HORIZON = 24


def exits_of(eng, j, direction, atr, spread, slippage, kind, horizon=HORIZON):
    """Simule une sortie. Retourne (R net, durée en bougies, motif, MFE, MAE)."""
    s = eng.s
    sign = 1.0 if direction == "B" else -1.0
    entry = eng.closes[j]
    risk = max(s.sl_atr * atr, s.sl_spread * spread)
    cost = (spread + slippage) / risk
    stop = entry - sign * risk
    ema21 = eng.e21
    m5 = eng.m5

    activation = {"E3a": 0.5, "E3b": 1.0, "E3c": 1.0}.get(kind, 0.0)
    distance = {"E3a": 1.0, "E3b": 1.5, "E3c": 1.5}.get(kind, 0.0)
    extreme = entry
    active = False

    if kind == "E6":
        window = m5[max(0, j - 6):j]
        invalidation = min(c["low"] for c in window) if sign > 0 else max(c["high"] for c in window)

    def r_of(price):
        return sign * (price - entry) / risk

    mfe = mae = 0.0
    for t in range(j + 1, min(j + 1 + horizon, len(m5))):
        bar = m5[t]
        high, low, close = bar["high"], bar["low"], bar["close"]
        mfe = max(mfe, r_of(high if sign > 0 else low))
        mae = min(mae, r_of(low if sign > 0 else high))
        hit_stop = (low <= stop) if sign > 0 else (high >= stop)

        if kind == "E1":
            if hit_stop:
                return -1.0 - cost, t - j, "SL", mfe, mae
            if (high >= entry + sign * 1.0 * risk) if sign > 0 else (low <= entry + sign * 1.0 * risk):
                return 1.0 - cost, t - j, "TP1", mfe, mae

        elif kind in ("E3a", "E3b", "E3c"):
            if hit_stop:
                return r_of(stop) - cost, t - j, "STOP", mfe, mae
            if not active and r_of(close) >= activation:
                active = True
            if active:
                if kind == "E3c":
                    extreme = max(extreme, high) if sign > 0 else min(extreme, low)
                    candidate = extreme - sign * distance * atr
                else:
                    candidate = close - sign * distance * atr
                stop = max(stop, candidate) if sign > 0 else min(stop, candidate)

        elif kind == "E5":
            if hit_stop:
                return -1.0 - cost, t - j, "SL", mfe, mae
            if ema21[t] is not None and ((sign > 0 and close < ema21[t]) or (sign < 0 and close > ema21[t])):
                return r_of(close) - cost, t - j, "STRUCT", mfe, mae

        elif kind == "E6":
            if hit_stop:
                return -1.0 - cost, t - j, "SL", mfe, mae
            if (close < invalidation) if sign > 0 else (close > invalidation):
                return r_of(close) - cost, t - j, "INVALID", mfe, mae

    last = min(j + horizon, len(m5) - 1)
    return r_of(m5[last]["close"]) - cost, last - j, "TEMPS", mfe, mae


def stats(rows, days):
    n = len(rows)
    if n == 0:
        return None
    rs = [r[0] for r in rows]
    wins = [r for r in rs if r > 0]
    gw = sum(r for r in rs if r > 0)
    gl = -sum(r for r in rs if r < 0)
    eq = peak = dd = 0.0
    streak = worst = 0
    for r in rs:
        eq += r
        peak = max(peak, eq)
        dd = max(dd, peak - eq)
        streak = streak + 1 if r < 0 else 0
        worst = max(worst, streak)
    lo, hi = wilson(len(wins), n)
    return {
        "n": n, "per_day": n / days, "win": len(wins) / n, "lo": lo, "hi": hi,
        "pf": gw / gl if gl > 0 else float("inf"), "ev": st.mean(rs), "dd": dd,
        "streak": worst, "mfe": st.median([r[3] for r in rows]),
        "mae": st.median([r[4] for r in rows]), "dur": st.median([r[1] for r in rows]),
    }


def line(label, m):
    if m is None:
        return f"{label:26s} | aucun trade"
    return (f"{label:26s} | {m['n']:4d} ({m['per_day']:4.2f}/j) | gagnants {100*m['win']:5.1f} % "
            f"[{100*m['lo']:4.1f}-{100*m['hi']:4.1f}] | PF {m['pf']:4.2f} | EV {m['ev']:+.3f} R | "
            f"DD {m['dd']:5.1f} R | série {m['streak']:2d} | MFE {m['mfe']:+.2f} R | MAE {m['mae']:+.2f} R")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--m5", default="/tmp/long_m5.json")
    ap.add_argument("--m15", default="/tmp/long_m15.json")
    ap.add_argument("--spread", type=float, default=0.92)
    ap.add_argument("--slippage", type=float, default=0.10)
    args = ap.parse_args()

    m5 = json.load(open(args.m5))
    m15 = json.load(open(args.m15))
    days_total = (m5[-1]["epoch"] - m5[0]["epoch"]) / 86400
    settings = eb.Settings(
        spread=args.spread, min_score=0,
        rsi_buy_min=52.0, rsi_buy_max=70.0, rsi_sell_min=30.0, rsi_sell_max=48.0,
    )
    eng = eb.Engine(m5, m15, settings)

    entries = []
    for j in range(len(m5)):
        result = eng.evaluate(j)
        if result is None:
            continue
        direction, _, atr = result
        if score_v2(eng, j, direction, atr, settings.spread) < 50:
            continue
        entries.append((j, direction, atr))
    print(f"Historique : {len(m5)} bougies M5, {days_total:.0f} jours | entrées v1.8 : {len(entries)}")

    cuts = [len(m5) * 0.50, len(m5) * 0.75]
    segments = {
        "DÉVELOPPEMENT": [e for e in entries if e[0] < cuts[0]],
        "VALIDATION": [e for e in entries if cuts[0] <= e[0] < cuts[1]],
        "TEST FINAL": [e for e in entries if e[0] >= cuts[1]],
    }
    kinds = ["E1", "E3a", "E3b", "E3c", "E5", "E6"]

    for name, subset in segments.items():
        if not subset:
            print(f"\n=== {name} : aucune entrée")
            continue
        start = m5[0]["epoch"] if name == "DÉVELOPPEMENT" else m5[int(subset[0][0])]["epoch"]
        end = m5[int(subset[-1][0])]["epoch"]
        days = max(1.0, (end - start) / 86400)
        print(f"\n=== {name} — {len(subset)} entrées, {days:.0f} jours ===")
        for kind in kinds:
            rows = [exits_of(eng, j, d, atr, args.spread, args.slippage, kind) for j, d, atr in subset]
            print(line(kind, stats(rows, days)))
        print("  -- par sens (E1 / E3a) --")
        for kind in ("E1", "E3a"):
            for side in ("B", "S"):
                sub = [(j, d, atr) for j, d, atr in subset if d == side]
                rows = [exits_of(eng, j, d, atr, args.spread, args.slippage, kind) for j, d, atr in sub]
                print(line(f"{kind} {'BUY' if side == 'B' else 'SELL'}", stats(rows, days)))

    print("\n=== Sensibilité au coût (E1 vs E3a, toutes périodes) ===")
    for spread in (0.50, 0.92, 1.24, 1.80):
        for kind in ("E1", "E3a"):
            rows = [exits_of(eng, j, d, atr, spread, args.slippage, kind) for j, d, atr in entries]
            m = stats(rows, days_total)
            print(f"  spread {spread:.2f} {kind:4s} | EV {m['ev']:+.3f} R | PF {m['pf']:.2f} | "
                  f"gagnants {100*m['win']:.1f} %")


if __name__ == "__main__":
    main()
