#!/usr/bin/env python3
"""Lot 8.3 — la fenêtre de croisement est la première barrière (36,9 % des bougies).

Mesure : élargir la fenêtre EMA9/EMA21 de 2 à 3–4 bougies ajoute-t-il des signaux sans
dégrader l'espérance ? Rien d'autre ne change.
"""
import json
import random
import statistics as st
import sys

sys.path.insert(0, "/workspace/recovery/build/GoldSniperPro_Android_Source/tools/backtest")
import engine_backtest as eb
from lot82_study import exits_of
from lot83_study import SLIPPAGE, atr_gate_percentile, classify, line, metrics, variant, variants

random.seed(7)


def collect(m5, m15, s, g):
    eng = eb.Engine(m5, m15, s)
    out = []
    for j in range(len(m5)):
        v = classify(eng, j, s, g)
        if v[0] == "SIGNAL":
            out.append((j, v[1], v[2], exits_of(eng, j, v[1], v[2], 0.92, SLIPPAGE, "E1")))
    return out


def boot(a, b, n=10000):
    d = []
    for _ in range(n):
        d.append(st.mean([random.choice(a)[0] for _ in range(len(a))])
                 - st.mean([random.choice(b)[0] for _ in range(len(b))]))
    d.sort()
    return d[int(0.025 * n)], d[int(0.975 * n)], st.mean(d)


m5 = json.load(open("/tmp/long_m5.json"))
m15 = json.load(open("/tmp/long_m15.json"))
days = (m5[-1]["epoch"] - m5[0]["epoch"]) / 86400
cuts = [int(len(m5) * 0.5), int(len(m5) * 0.75)]
segs = {"DÉVELOPPEMENT": (0, cuts[0]), "VALIDATION": (cuts[0], cuts[1]), "TEST": (cuts[1], len(m5))}

cands = [variants()[0],
         variant("V8 croisement 3 bougies", cross_lookback=3),
         variant("V9 croisement 4 bougies", cross_lookback=4),
         variant("V10 croisement 3 + score 45", cross_lookback=3, min_score=45)]

sets = {}
for name, s, g in cands:
    sets[name] = collect(m5, m15, s, g)
    print(f"{name}: {len(sets[name])} signaux ({len(sets[name])/days:.2f}/j)")

for seg, (a, b) in segs.items():
    seg_days = (m5[b - 1]["epoch"] - m5[a]["epoch"]) / 86400
    print(f"\n#### {seg} ({seg_days:.0f} jours)\n")
    print("| Variante | Signaux | TP1 | PF | Espérance (R) | DD (R) | Série | MFE / MAE |")
    print("|---|---|---|---|---|---|---|---|")
    for name, trades in sets.items():
        print(line(name, metrics([t[3] for t in trades if a <= t[0] < b], seg_days)))

ref_name = cands[0][0]
print("\n#### Bootstrap apparié (différence d'espérance, IC 95 %)\n")
for seg in ("VALIDATION", "TEST"):
    a, b = segs[seg]
    ref = [t[3] for t in sets[ref_name] if a <= t[0] < b]
    print(f"\n{seg} — référence {len(ref)} trades")
    for name in [c[0] for c in cands[1:]]:
        alt = [t[3] for t in sets[name] if a <= t[0] < b]
        lo, hi, mid = boot(alt, ref)
        v = "favorable" if lo > 0 else ("défavorable" if hi < 0 else "indistinguable")
        print(f"| {name} ({len(alt)}) | {mid:+.3f} R | [{lo:+.3f} ; {hi:+.3f}] | {v} |")
