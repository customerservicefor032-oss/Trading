#!/usr/bin/env python3
"""Lot 8.3 — le plancher ATR retire-t-il des signaux utiles ?

Mesure ciblée : on garde toutes les autres barrières et on retire seulement le plancher
bas d'ATR (le plafond P95 reste). Si l'espérance ne se dégrade pas, le plancher coûte des
opportunités sans rien apporter. Bootstrap apparié sur validation et test.
"""
import json
import random
import statistics as st
import sys

sys.path.insert(0, "/workspace/recovery/build/GoldSniperPro_Android_Source/tools/backtest")
import engine_backtest as eb
from lot82_study import exits_of
from lot83_study import (SLIPPAGE, atr_gate_economic, atr_gate_percentile, classify, line,
                         metrics, variant, variants)

random.seed(20261126)


def gate_no_floor(eng, j, s):
    band = eng._band(j)
    if band and eng.atr[j] > band[1] * (1 + s.atr_tolerance):
        return False, "ATR haut"
    return True, None


def gate_absolute(eng, j, s, floor=3.0):
    band = eng._band(j)
    if band and eng.atr[j] > band[1] * (1 + s.atr_tolerance):
        return False, "ATR haut"
    if eng.atr[j] < floor:
        return False, "ATR bas"
    return True, None


def collect(m5, m15, settings, gate):
    eng = eb.Engine(m5, m15, settings)
    out = []
    for j in range(len(m5)):
        verdict = classify(eng, j, settings, gate)
        if verdict[0] == "SIGNAL":
            out.append((j, verdict[1], verdict[2], exits_of(eng, j, verdict[1], verdict[2], 0.92, SLIPPAGE, "E1")))
    return out


def bootstrap(a, b, n=10000):
    """Différence d'espérance (a - b), rééchantillonnée par trade dans chaque groupe."""
    diffs = []
    for _ in range(n):
        sa = [random.choice(a)[0] for _ in range(len(a))]
        sb = [random.choice(b)[0] for _ in range(len(b))]
        diffs.append(st.mean(sa) - st.mean(sb))
    diffs.sort()
    return diffs[int(0.025 * n)], diffs[int(0.975 * n)], st.mean(diffs)


def main():
    m5 = json.load(open("/tmp/long_m5.json"))
    m15 = json.load(open("/tmp/long_m15.json"))
    days = (m5[-1]["epoch"] - m5[0]["epoch"]) / 86400
    cuts = [int(len(m5) * 0.5), int(len(m5) * 0.75)]
    segs = {"DÉVELOPPEMENT": (0, cuts[0]), "VALIDATION": (cuts[0], cuts[1]), "TEST": (cuts[1], len(m5))}

    name0, s0, g0 = variants()[0]
    name2, s2, g2 = variants()[2]
    name4, s4, g4 = variants()[4]
    name6, s6, g6 = variant("V6 SANS plancher ATR (P95 seul)", atr_gate=gate_no_floor)
    name7, s7, g7 = variant("V7 plancher absolu 3,00 USD", atr_gate=gate_absolute)

    sets = {}
    for name, s, g in [(name0, s0, g0), (name2, s2, g2), (name4, s4, g4), (name6, s6, g6), (name7, s7, g7)]:
        sets[name] = collect(m5, m15, s, g)
        print(f"{name}: {len(sets[name])} signaux ({len(sets[name])/days:.2f}/j)")

    for seg, (a, b) in segs.items():
        seg_days = (m5[b - 1]["epoch"] - m5[a]["epoch"]) / 86400
        print(f"\n#### {seg} ({seg_days:.0f} jours)\n")
        print("| Variante | Signaux | TP1 | PF | Espérance (R) | DD (R) | Série | MFE / MAE |")
        print("|---|---|---|---|---|---|---|---|")
        for name, trades in sets.items():
            subset = [t for t in trades if a <= t[0] < b]
            print(line(name, metrics([t[3] for t in subset], seg_days)))

    print("\n#### Bootstrap apparié, différence d'espérance (IC 95 %)\n")
    for seg in ("VALIDATION", "TEST"):
        a, b = segs[seg]
        ref = [t[3] for t in sets[name0] if a <= t[0] < b]
        print(f"\n{seg} — référence {len(ref)} trades")
        for name in (name6, name7, name2, name4):
            alt = [t[3] for t in sets[name] if a <= t[0] < b]
            lo, hi, mid = bootstrap(alt, ref)
            verdict = "favorable" if lo > 0 else ("défavorable" if hi < 0 else "indistinguable")
            print(f"| {name} ({len(alt)}) | {mid:+.3f} R | [{lo:+.3f} ; {hi:+.3f}] | {verdict} |")


if __name__ == "__main__":
    main()
