#!/usr/bin/env python3
"""Lot 8.3 — diagnostic des refus et variantes du filtre de volatilité.

Répond à un diagnostic réel : ATR 4,98 < seuil 5,69 (P20 des 100 dernières bougies),
donc « volatilité trop faible » et aucun signal.

Deux mesures :
 1. histogramme des motifs de refus, dans l'ordre exact des barrières du moteur v1.8.2 ;
 2. comparaison de six variantes (référence, P10, plancher économique, ACTIF,
    CONSERVATEUR) sur développement / validation / test, coûts inclus.

Entrées et sortie inchangées : TP fixe 1R. Aucune règle de risque.
"""
import argparse
import json
import statistics as st
import sys
from datetime import datetime, timezone

sys.path.insert(0, "/workspace/recovery/build/GoldSniperPro_Android_Source/tools/backtest")
import engine_backtest as eb
from lot81_study import score_v2, wilson
from lot82_study import exits_of

SLIPPAGE = 0.10


# --------------------------------------------------------------- barrières
def atr_gate_percentile(eng, j, s):
    band = eng._band(j)
    if not band:
        return True, None
    lo = band[0] * (1 - s.atr_tolerance)
    hi = band[1] * (1 + s.atr_tolerance)
    atr_now = eng.atr[j]
    if atr_now < lo:
        return False, "ATR bas"
    if atr_now > hi:
        return False, "ATR haut"
    return True, None


def atr_gate_economic(eng, j, s, max_cost_r=0.20, absolute_floor=3.0):
    """Plancher économique : la volatilité doit couvrir le coût du trade.

    Coût en R = (spread + slippage) / (1,2 × ATR) ; on exige ≤ max_cost_r, ce qui donne
    ATR ≥ (spread + slippage) / (1,2 × max_cost_r). Aucun paramètre n'est réglé sur les
    résultats : c'est une contrainte de coût, pas une optimisation.
    """
    atr_now = eng.atr[j]
    band = eng._band(j)
    if band and atr_now > band[1] * (1 + s.atr_tolerance):
        return False, "ATR haut"
    floor = max(absolute_floor, (s.spread + SLIPPAGE) / (s.sl_atr * max_cost_r))
    if atr_now < floor:
        return False, "ATR bas"
    return True, None


def classify(eng, j, s, atr_gate):
    """Première barrière qui bloque, dans l'ordre du moteur v1.8.2."""
    atr_now = eng.atr[j]
    if atr_now is None or eng.e200[j] is None or eng.e50[j] is None:
        return ("données insuffisantes",)
    spread = s.spread
    if spread > s.max_spread_usd:
        return ("spread",)
    if spread > s.max_spread_atr_ratio * atr_now:
        return ("spread/ATR",)
    ok, reason = atr_gate(eng, j, s)
    if not ok:
        return (reason,)
    if eng.rsi[j] is None or eng.macd_hist[j] is None or eng.adx[j] is None:
        return ("données insuffisantes",)
    m15 = eng._map[j]
    if m15 is None:
        return ("données insuffisantes",)
    trend = eng.trend_rule(j)
    if trend not in ("B", "S"):
        return ("tendance",)
    if m15[0] != trend:
        return ("M15",)
    bullish = trend == "B"
    if not eng._cross_recent(j, bullish):
        return ("croisement",)
    if eng.adx[j] < s.adx_min:
        return ("ADX",)
    if bullish and eng.plus_di[j] <= eng.minus_di[j]:
        return ("DI",)
    if not bullish and eng.minus_di[j] <= eng.plus_di[j]:
        return ("DI",)
    if bullish and not (s.rsi_buy_min <= eng.rsi[j] <= s.rsi_buy_max):
        return ("RSI",)
    if not bullish and not (s.rsi_sell_min <= eng.rsi[j] <= s.rsi_sell_max):
        return ("RSI",)
    if bullish and eng.macd_hist[j] <= 0:
        return ("MACD",)
    if not bullish and eng.macd_hist[j] >= 0:
        return ("MACD",)
    score = score_v2(eng, j, trend, atr_now, spread)
    if score < s.min_score:
        return ("score",)
    return ("SIGNAL", trend, atr_now, score)


LABELS = {
    "données insuffisantes": "Données insuffisantes",
    "spread": "Spread excessif (USD)",
    "spread/ATR": "Spread trop large face à l'ATR",
    "ATR bas": "Volatilité trop faible",
    "ATR haut": "Volatilité extrême",
    "tendance": "Tendance M5 indécise / repli",
    "M15": "Confirmation M15 absente ou contraire",
    "croisement": "Aucun croisement EMA9/EMA21 récent",
    "ADX": "ADX insuffisant",
    "DI": "DI dominants inversés",
    "RSI": "RSI hors zone",
    "MACD": "MACD défavorable",
    "score": "Score insuffisant",
    "SIGNAL": "SIGNAL ÉMIS",
}


def histogram(eng, s, atr_gate, stride=1):
    counts = {}
    total = 0
    for j in range(0, len(eng.m5), stride):
        verdict = classify(eng, j, s, atr_gate)
        counts[verdict[0]] = counts.get(verdict[0], 0) + 1
        total += 1
    return counts, total


# --------------------------------------------------------------- variantes
def variant(name, **overrides):
    settings = eb.Settings(
        spread=0.92, min_score=50,
        rsi_buy_min=52.0, rsi_buy_max=70.0, rsi_sell_min=30.0, rsi_sell_max=48.0,
    )
    gate = atr_gate_percentile
    for key, value in overrides.items():
        if key == "atr_gate":
            gate = value
        else:
            setattr(settings, key, value)
    return name, settings, gate


def variants():
    return [
        variant("V0 PROFESSIONNEL (référence)"),
        variant("V1 ATR P10", atr_p20=0.10),
        variant("V2 ATR économique (coût ≤ 0,20 R)", atr_gate=atr_gate_economic),
        variant("V3 CONSERVATEUR", atr_p20=0.40, adx_min=25.0, cross_lookback=1, min_score=60),
        variant(
            "V4 ACTIF (ATR économique)",
            atr_gate=atr_gate_economic, adx_min=18.0, cross_lookback=3, min_score=40,
            rsi_buy_min=50.0, rsi_buy_max=75.0, rsi_sell_min=25.0, rsi_sell_max=50.0,
        ),
        variant(
            "V5 ACTIF (ATR P10)",
            atr_p20=0.10, adx_min=18.0, cross_lookback=3, min_score=40,
            rsi_buy_min=50.0, rsi_buy_max=75.0, rsi_sell_min=25.0, rsi_sell_max=50.0,
        ),
    ]


def session_of(epoch):
    hour = datetime.fromtimestamp(epoch, tz=timezone.utc).hour
    if hour < 7:
        return "Asie (00-07)"
    if hour < 12:
        return "Londres (07-12)"
    if hour < 16:
        return "Chevauchement (12-16)"
    if hour < 21:
        return "New York (16-21)"
    return "Nuit (21-24)"


def metrics(rows, days):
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
        "mae": st.median([r[4] for r in rows]),
    }


def line(label, m):
    if m is None:
        return f"| {label} | 0 | — | — | — | — | — | — | — |"
    return (f"| {label} | {m['n']} ({m['per_day']:.2f}/j) | {100*m['win']:.1f} % "
            f"[{100*m['lo']:.1f}-{100*m['hi']:.1f}] | {m['pf']:.2f} | {m['ev']:+.3f} | "
            f"{m['dd']:.1f} | {m['streak']} | {m['mfe']:+.2f} / {m['mae']:+.2f} |")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--m5", default="/tmp/long_m5.json")
    ap.add_argument("--m15", default="/tmp/long_m15.json")
    args = ap.parse_args()

    m5 = json.load(open(args.m5))
    m15 = json.load(open(args.m15))
    days = (m5[-1]["epoch"] - m5[0]["epoch"]) / 86400

    # --- 1. histogramme des refus, moteur de référence
    _, s0, g0 = variants()[0]
    eng0 = eb.Engine(m5, m15, s0)
    counts, total = histogram(eng0, s0, g0)
    print(f"### Motifs de refus — référence v1.8.2, {total} bougies M5, {days:.0f} jours\n")
    print("| Motif | Bougies | Part |")
    print("|---|---|---|")
    for key, value in sorted(counts.items(), key=lambda kv: -kv[1]):
        print(f"| {LABELS.get(key, key)} | {value} | {100*value/total:.1f} % |")
    print()

    # --- 2. comparaison des variantes
    cuts = [int(len(m5) * 0.5), int(len(m5) * 0.75)]
    segments = {
        "DÉVELOPPEMENT": (0, cuts[0]),
        "VALIDATION": (cuts[0], cuts[1]),
        "TEST": (cuts[1], len(m5)),
    }
    results = {}
    for name, settings, gate in variants():
        eng = eb.Engine(m5, m15, settings)
        entries = []
        for j in range(len(m5)):
            verdict = classify(eng, j, settings, gate)
            if verdict[0] == "SIGNAL":
                entries.append((j, verdict[1], verdict[2]))
        results[name] = (entries, eng)
        print(f"\n### {name} — {len(entries)} signaux ({len(entries)/days:.2f}/j)")

    for segment, (start, end) in segments.items():
        seg_days = (m5[end - 1]["epoch"] - m5[start]["epoch"]) / 86400
        print(f"\n#### {segment} ({seg_days:.0f} jours)\n")
        print("| Variante | Signaux | TP1 | PF | Espérance (R) | DD (R) | Série | MFE / MAE |")
        print("|---|---|---|---|---|---|---|---|")
        for name, (entries, eng) in results.items():
            subset = [e for e in entries if start <= e[0] < end]
            rows = [exits_of(eng, j, d, atr, 0.92, SLIPPAGE, "E1") for j, d, atr in subset]
            print(line(name, metrics(rows, seg_days)))

    # --- 3. BUY / SELL et sessions sur l'année, référence et meilleure variante
    for name in ("V0 PROFESSIONNEL (référence)", "V4 ACTIF (ATR économique)"):
        entries, eng = results[name]
        rows = [(d, exits_of(eng, j, d, atr, 0.92, SLIPPAGE, "E1")) for j, d, atr in entries]
        print(f"\n### {name} — détail sur l'année ({len(rows)} signaux)\n")
        for side in ("B", "S"):
            subset = [r for d, r in rows if d == side]
            m = metrics(subset, days)
            print(line("BUY" if side == "B" else "SELL", m))
        print()
        print("| Session (UTC) | Signaux | TP1 | Espérance |")
        print("|---|---|---|---|")
        for session in ("Asie (00-07)", "Londres (07-12)", "Chevauchement (12-16)",
                        "New York (16-21)", "Nuit (21-24)"):
            subset = [r for (j, d, atr), (_, r) in zip(entries, rows) if session_of(m5[j]["epoch"]) == session]
            m = metrics(subset, days)
            if m is None:
                print(f"| {session} | 0 | — | — |")
            else:
                print(f"| {session} | {m['n']} | {100*m['win']:.1f} % | {m['ev']:+.3f} R |")


if __name__ == "__main__":
    main()
