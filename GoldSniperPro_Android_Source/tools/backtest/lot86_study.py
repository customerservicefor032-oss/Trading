#!/usr/bin/env python3
"""Lot 8.6 — coûts d'exécution réels et filtre économique.

Les entrées sont celles de la v1.8.3, inchangées. Seul le **coût** varie.

Scénarios, tous appliqués aux mêmes 351 signaux :
  A  spread 0,92 + slippage 0,10  (hypothèse utilisée dans les lots 8.2 à 8.5)
  B  spread médian mesuré + slippage 0,10
  C  spread médian mesuré, sans slippage
  D  conditions favorables : P25 mesuré + slippage 0,05
  E  conditions défavorables : P95 mesuré + slippage 0,30
  F  coût tiré au hasard dans la distribution mesurée (300 répétitions)

Puis le filtre économique : refuser un trade dont le coût dépasse x % du risque.
"""
import json
import math
import random
import statistics as st
import sys

sys.path.insert(0, "/workspace/recovery/build/GoldSniperPro_Android_Source/tools/backtest")
import engine_backtest as eb
from lot83_study import classify, variants
from lot85_exits import Policy, simulate
from lot86_ticks import load_ticks, quantile

random.seed(20261126)
SLIP_REF = 0.10
HORIZON = 24
E0 = Policy("E0 TP 1R")


def wilson(k, n):
    if n == 0:
        return 0.0, 0.0
    z, p = 1.96, k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return max(0.0, c - h), min(1.0, c + h)


def stats(results, costs=None):
    n = len(results)
    if n == 0:
        return None
    rs = [r.r_net for r in results]
    wins = [r for r in rs if r > 0]
    gw = sum(r for r in rs if r > 0)
    gl = -sum(r for r in rs if r < 0)
    eq = peak = dd = 0.0
    for r in rs:
        eq += r
        peak = max(peak, eq)
        dd = max(dd, peak - eq)
    lo, hi = wilson(len(wins), n)
    sd = st.stdev(rs) if n > 1 else 0.0
    return {"n": n, "win": len(wins) / n, "lo": lo, "hi": hi,
            "pf": gw / gl if gl > 0 else float("inf"), "ev": st.mean(rs), "dd": dd,
            "sd": sd, "mde": 2.8 * sd / math.sqrt(n) if n > 1 else float("inf"),
            "cost": st.median(costs) if costs else float("nan")}


def line(label, m, extra=""):
    if m is None:
        return f"| {label} | 0 | — | — | — | — | — |"
    return (f"| {label} | {m['n']} | {100*m['win']:.1f} % [{100*m['lo']:.0f}-{100*m['hi']:.0f}] | "
            f"{m['pf']:.2f} | {m['ev']:+.3f} | {m['dd']:.1f} | {m['cost']:.3f} |{extra}")


HEADER = ("| Scénario | N | Réussite [IC] | PF | Espérance | DD | Coût médian (R) |\n"
          "|---|---|---|---|---|---|---|")


def bootstrap(a, b, n=10000):
    d = []
    for _ in range(n):
        d.append(st.mean([random.choice(a) for _ in range(len(a))])
                 - st.mean([random.choice(b) for _ in range(len(b))]))
    d.sort()
    return d[int(0.025 * n)], d[int(0.975 * n)], st.mean(d)


def main():
    m5 = json.load(open("/tmp/long_m5.json"))
    m15 = json.load(open("/tmp/long_m15.json"))
    days = (m5[-1]["epoch"] - m5[0]["epoch"]) / 86400
    cuts = [int(len(m5) * 0.5), int(len(m5) * 0.75)]
    segs = {"DÉVELOPPEMENT": (0, cuts[0]), "VALIDATION": (cuts[0], cuts[1]),
            "TEST": (cuts[1], len(m5))}

    ticks = load_ticks()
    spreads = [t["spread"] for t in ticks]
    obs = {"med": st.median(spreads), "p25": quantile(spreads, 0.25),
           "p95": quantile(spreads, 0.95), "min": min(spreads), "max": max(spreads)}
    print(f"Spread mesuré : médiane {obs['med']:.2f} · P25 {obs['p25']:.2f} · "
          f"P95 {obs['p95']:.2f} · min {obs['min']:.2f} · max {obs['max']:.2f} "
          f"sur {len(ticks)} ticks\n")

    _, s0, g0 = variants()[0]
    eng = eb.Engine(m5, m15, s0)
    entries = []
    for j in range(len(m5)):
        v = classify(eng, j, s0, g0)
        if v[0] == "SIGNAL":
            entries.append((j, v[1], v[2]))
    print(f"Entrées v1.8.3 : {len(entries)} signaux\n")

    scenarios = {
        "A · 0,92 + 0,10 (référence des lots 8.2-8.5)": (0.92, 0.10),
        "B · médian mesuré + 0,10": (obs["med"], 0.10),
        "C · médian mesuré, sans slippage": (obs["med"], 0.0),
        "D · favorable (P25 + 0,05)": (obs["p25"], 0.05),
        "E · défavorable (P95 + 0,30)": (obs["p95"], 0.30),
        "G · sans frais (contrefactuel, non négociable)": (0.0, 0.0),
    }

    results, costs = {}, {}
    for name, (spread, slip) in scenarios.items():
        rows, cst = [], []
        for j, d, atr in entries:
            hours = max(1.2 * atr, 2.0 * spread)
            cst.append((spread + slip) / hours)
            rows.append(simulate(m5, j, d, atr, spread, slip, E0, HORIZON))
        results[name] = rows
        costs[name] = cst

    for segment, (a, b) in segs.items():
        print(f"## {segment} ({days * (b - a) / len(m5):.0f} jours)\n")
        print(HEADER)
        for name in scenarios:
            idx = [i for i, (j, _, _) in enumerate(entries) if a <= j < b]
            print(line(name, stats([results[name][i] for i in idx], [costs[name][i] for i in idx])))
        print()

    # ------------------------------------------------- scénario stochastique
    print("## F · coût tiré dans la distribution mesurée (300 répétitions)\n")
    print("| Segment | Espérance moyenne | IC 90 % des répétitions |")
    print("|---|---|---|")
    for segment, (a, b) in segs.items():
        idx = [i for i, (j, _, _) in enumerate(entries) if a <= j < b]
        totals = []
        for _ in range(300):
            rows = []
            for i in idx:
                j, d, atr = entries[i]
                spread = random.choice(spreads)
                rows.append(simulate(m5, j, d, atr, spread, SLIP_REF, E0, HORIZON))
            totals.append(st.mean([r.r_net for r in rows]))
        totals.sort()
        print(f"| {segment} | {st.mean(totals):+.3f} R | "
              f"[{totals[15]:+.3f} ; {totals[284]:+.3f}] |")

    # ------------------------------------------------- filtre économique
    print("\n## Filtre économique (coût estimé > x % du risque → refus)\n")
    base_name = "B · médian mesuré + 0,10"
    spread_b, slip_b = scenarios[base_name]
    print("| Seuil | Signaux gardés | Part refusée | Développement | Validation | Test |")
    print("|---|---|---|---|---|---|")
    for threshold in (0.10, 0.12, 0.15, 0.20):
        kept = []
        for i, (j, d, atr) in enumerate(entries):
            hours = max(1.2 * atr, 2.0 * spread_b)
            if (spread_b + slip_b) / hours <= threshold:
                kept.append(i)
        cells = []
        for segment, (a, b) in segs.items():
            idx = [i for i in kept if a <= entries[i][0] < b]
            m = stats([results[base_name][i] for i in idx])
            cells.append("—" if m is None else f"{m['ev']:+.3f} R (n={m['n']})")
        print(f"| {threshold:.2f} | {len(kept)} | {100*(1-len(kept)/len(entries)):.1f} % | "
              + " | ".join(cells) + " |")

    print("\n### Bootstrap du filtre le plus favorable, contre le scénario B complet\n")
    for threshold in (0.12, 0.15):
        kept = []
        for i, (j, d, atr) in enumerate(entries):
            hours = max(1.2 * atr, 2.0 * spread_b)
            if (spread_b + slip_b) / hours <= threshold:
                kept.append(i)
        for segment in ("VALIDATION", "TEST"):
            a, b = segs[segment]
            ref = [results[base_name][i].r_net for i in kept if a <= entries[i][0] < b]
            full = [results[base_name][i].r_net
                    for i in range(len(entries)) if a <= entries[i][0] < b]
            if len(ref) < 10:
                print(f"| seuil {threshold:.2f} · {segment} | {len(ref)} | — | — | trop peu |")
                continue
            lo, hi, mid = bootstrap(ref, full)
            verdict = "favorable" if lo > 0 else ("défavorable" if hi < 0 else "indistinguable")
            print(f"| seuil {threshold:.2f} · {segment} | {len(ref)} | {mid:+.3f} R | "
                  f"[{lo:+.3f} ; {hi:+.3f}] | {verdict} |")

    # -------------------------- recouvrement avec le plancher ATR du moteur
    print("\n### Recouvrement avec la barrière de volatilité du moteur\n")
    atr_floor_index = [i for i, (j, d, atr) in enumerate(entries)]
    thresholds_atr = sorted(e[2] for e in entries)
    floor = thresholds_atr[int(0.20 * len(thresholds_atr))]
    for threshold in (0.12, 0.15):
        rejected = [i for i in atr_floor_index
                    if (spread_b + slip_b) / max(1.2 * entries[i][2], 2 * spread_b) > threshold]
        atr_low = [i for i in atr_floor_index if entries[i][2] < floor]
        common = len(set(rejected) & set(atr_low))
        print(f"- Seuil {threshold:.2f} : {len(rejected)} refus, dont {common} auraient aussi "
              f"été refusés par un plancher ATR à {floor:.2f} "
              f"({100*common/max(len(rejected),1):.0f} %)")


if __name__ == "__main__":
    main()
