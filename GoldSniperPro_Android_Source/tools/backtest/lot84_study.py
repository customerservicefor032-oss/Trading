#!/usr/bin/env python3
"""Lot 8.4 — sessions et structures de marché appliquées aux signaux de la v1.8.3.

Aucune règle d'entrée n'est modifiée : on mesure les signaux existants, puis on regarde
ce qu'un filtre de session ou de structure aurait retiré ou ajouté.

Découpage : développement 184 j (seul segment où un filtre peut être choisi),
validation 90 j, test 90 j. Coûts : spread 0,92 + slippage 0,10 USD, TP fixe 1R.
"""
import json
import math
import random
import statistics as st
import sys
from collections import defaultdict

sys.path.insert(0, "/workspace/recovery/build/GoldSniperPro_Android_Source/tools/backtest")
import engine_backtest as eb
from lot82_study import exits_of
from lot83_study import SLIPPAGE, atr_gate_percentile, classify, variants
from lot84_structure import Structure, session_of, weekday_of

random.seed(20261126)
SESSIONS = ("Asie", "Londres", "Chevauchement", "New York", "Fermé")


def wilson(k, n):
    if n == 0:
        return 0.0, 0.0
    z = 1.96
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return max(0.0, c - h), min(1.0, c + h)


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
    sd = st.stdev(rs) if n > 1 else 0.0
    mde = 2.8 * sd / math.sqrt(n) if n > 1 else float("inf")
    return {"n": n, "per_day": n / days, "win": len(wins) / n, "lo": lo, "hi": hi,
            "pf": gw / gl if gl > 0 else float("inf"), "ev": st.mean(rs), "dd": dd,
            "streak": worst, "mfe": st.median([r[3] for r in rows]),
            "mae": st.median([r[4] for r in rows]), "sd": sd, "mde": mde}


def row(label, m):
    if m is None:
        return f"| {label} | 0 | — | — | — | — | — | — | — | — |"
    return (f"| {label} | {m['n']} | {m['per_day']:.2f} | {100*m['win']:.1f} % "
            f"[{100*m['lo']:.0f}-{100*m['hi']:.0f}] | {m['pf']:.2f} | {m['ev']:+.3f} | "
            f"{m['dd']:.1f} | {m['streak']} | {m['mfe']:+.2f}/{m['mae']:+.2f} | ±{m['mde']:.2f} |")


HEADER = ("| Groupe | N | /jour | TP1 [IC] | PF | Espérance | DD | Série | MFE/MAE | MDE |\n"
          "|---|---|---|---|---|---|---|---|---|---|")


def bootstrap(a, b, n=10000):
    diffs = []
    for _ in range(n):
        diffs.append(st.mean([random.choice(a)[0] for _ in range(len(a))])
                     - st.mean([random.choice(b)[0] for _ in range(len(b))]))
    diffs.sort()
    return diffs[int(0.025 * n)], diffs[int(0.975 * n)], st.mean(diffs)


def main():
    m5 = json.load(open("/tmp/long_m5.json"))
    m15 = json.load(open("/tmp/long_m15.json"))
    days = (m5[-1]["epoch"] - m5[0]["epoch"]) / 86400
    cuts = [int(len(m5) * 0.5), int(len(m5) * 0.75)]
    segs = {"DÉVELOPPEMENT": (0, cuts[0]), "VALIDATION": (cuts[0], cuts[1]), "TEST": (cuts[1], len(m5))}

    # ---------------------------------------------------------- signaux v1.8.3
    name0, s0, g0 = variants()[0]
    eng = eb.Engine(m5, m15, s0)
    structure = Structure(m5, eng.atr)
    signals = []
    for j in range(len(m5)):
        v = classify(eng, j, s0, g0)
        if v[0] != "SIGNAL":
            continue
        direction, atr = v[1], v[2]
        outcome = exits_of(eng, j, direction, atr, 0.92, SLIPPAGE, "E1")
        state = structure.states[j]
        signals.append({
            "j": j, "dir": direction, "r": outcome,
            "session": session_of(m5[j]["epoch"]),
            "weekday": weekday_of(m5[j]["epoch"]),
            "trend": state.trend, "bos": state.bos, "choch": state.choch,
            "retest": state.retest, "false_breakout": state.false_breakout,
            "pullback": structure.pullback_at(j, eng.e21, eng.e50),
            "hh": state.hh, "hl": state.hl, "lh": state.lh, "ll": state.ll,
        })
    print(f"Signaux v1.8.3 : {len(signals)} sur {days:.0f} jours ({len(signals)/days:.2f}/j)\n")

    # ------------------------------------------------------- A. sessions
    print("## A. Sessions (heure de New York, DST inclus)\n")
    print(HEADER)
    for session in SESSIONS:
        subset = [s for s in signals if s["session"] == session]
        print(row(session, metrics([s["r"] for s in subset], days)))
    print()
    for session in SESSIONS:
        subset = [s for s in signals if s["session"] == session]
        for side in ("B", "S"):
            part = [s for s in subset if s["dir"] == side]
            if part:
                print(row(f"{session} · {'BUY' if side == 'B' else 'SELL'}",
                          metrics([s["r"] for s in part], days)))
    print("\n## A bis. Jours de la semaine\n")
    print(HEADER)
    for day in ("Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi"):
        subset = [s for s in signals if s["weekday"] == day]
        print(row(day, metrics([s["r"] for s in subset], days)))

    # ------------------------------------------- A ter. stabilité par segment
    print("\n## A ter. Espérance par session et par segment (stabilité)\n")
    print("| Session | Développement | Validation | Test |")
    print("|---|---|---|---|")
    for session in SESSIONS:
        cells = []
        for _, (a, b) in segs.items():
            subset = [s["r"] for s in signals if s["session"] == session and a <= s["j"] < b]
            m = metrics(subset, 1)
            cells.append("—" if m is None else f"{m['ev']:+.3f} R (n={m['n']})")
        print(f"| {session} | " + " | ".join(cells) + " |")

    # ------------------------------------------------------- B. structures
    print("\n## B. Structures de marché\n")
    total_bars = len(structure.states)
    counts = defaultdict(int)
    for s in structure.states:
        counts["BOS " + (s.bos or "aucun")] += 1
        counts["CHOCH " + (s.choch or "aucun")] += 1
        counts["trend " + s.trend] += 1
        counts["retest"] += 1 if s.retest else 0
        counts["fausse cassure"] += 1 if s.false_breakout else 0
    print("| État | Bougies | Part |")
    print("|---|---|---|")
    for key in ("trend BULL", "trend BEAR", "trend RANGE", "BOS B", "BOS S", "BOS aucun",
                "CHOCH B", "CHOCH S", "CHOCH aucun", "retest", "fausse cassure"):
        print(f"| {key} | {counts[key]} | {100*counts[key]/total_bars:.1f} % |")

    # taux d'échec des cassures : propriété du détecteur, sur toutes les cassures
    bos_events = sum(1 for j, s in enumerate(structure.states)
                     if s.bars_since_bos == 0 and s.bos)
    fails = sum(1 for j, s in enumerate(structure.states)
                if s.false_breakout and s.bars_since_bos is not None and s.bars_since_bos <= 3)
    print(f"\nCassures confirmées : {bos_events} · dont invalidées sous 3 bougies : {fails} "
          f"({100*fails/max(bos_events,1):.1f} %)")

    print("\n### Résultat des signaux selon la structure au moment du signal\n")
    print(HEADER)
    groups = {
        "Structure alignée (tendance = sens)": lambda s: (s["trend"] == "BULL" and s["dir"] == "B")
        or (s["trend"] == "BEAR" and s["dir"] == "S"),
        "Structure opposée": lambda s: (s["trend"] == "BEAR" and s["dir"] == "B")
        or (s["trend"] == "BULL" and s["dir"] == "S"),
        "Structure neutre (RANGE)": lambda s: s["trend"] == "RANGE",
        "BOS dans le sens du signal": lambda s: s["bos"] == s["dir"],
        "CHOCH dans le sens": lambda s: s["choch"] == s["dir"],
        "Retest validé": lambda s: s["retest"],
        "Fausse cassure en cours": lambda s: s["false_breakout"],
        "Pullback vers EMA21": lambda s: s["pullback"],
    }
    for label, predicate in groups.items():
        subset = [s for s in signals if predicate(s)]
        print(row(label, metrics([s["r"] for s in subset], days)))

    # ------------------------------------------------- C. combinaisons
    print("\n## C. Combinaisons\n")

    # le filtre de session est choisi sur le développement uniquement
    dev_ev = {}
    for session in SESSIONS:
        subset = [s["r"] for s in signals
                  if s["session"] == session and s["j"] < cuts[0]]
        m = metrics(subset, 1)
        dev_ev[session] = (m["ev"], m["n"]) if m else (-9.9, 0)
    kept = [s for s in SESSIONS if dev_ev[s][0] > 0 and dev_ev[s][1] >= 20]
    print("Choix sur le développement seul (espérance > 0 et au moins 20 signaux) :")
    for session in SESSIONS:
        print(f"- {session} : {dev_ev[session][0]:+.3f} R sur {dev_ev[session][1]} signaux"
              f"{' → retenue' if session in kept else ''}")
    print()

    def structure_ok(s):
        return (s["trend"] == "BULL" and s["dir"] == "B") or (s["trend"] == "BEAR" and s["dir"] == "S")

    def bos_retest_ok(s):
        return s["bos"] == s["dir"] and s["retest"] and not s["false_breakout"]

    def pullback_ok(s):
        return s["pullback"] and structure_ok(s)

    combos = {
        "1. Référence v1.8.3": lambda s: True,
        "2. Filtre de session": lambda s: s["session"] in kept,
        "3. Structure alignée": structure_ok,
        "4. Session + structure": lambda s: s["session"] in kept and structure_ok(s),
        "5. BOS/CHOCH + retest": bos_retest_ok,
        "6. Pullback + structure": pullback_ok,
    }
    for segment, (a, b) in segs.items():
        seg_days = (m5[b - 1]["epoch"] - m5[a]["epoch"]) / 86400
        print(f"### {segment} ({seg_days:.0f} jours)\n")
        print(HEADER)
        for label, predicate in combos.items():
            subset = [s for s in signals if a <= s["j"] < b and predicate(s)]
            print(row(label, metrics([s["r"] for s in subset], seg_days)))
        print()

    # ------------------------------------------------- D. statistiques
    print("## D. Validation statistique\n")
    ref = {seg: [s["r"] for s in signals if a <= s["j"] < b]
           for seg, (a, b) in segs.items()}
    for seg in ("VALIDATION", "TEST"):
        a, b = segs[seg]
        print(f"\n### {seg} — référence {len(ref[seg])} trades\n")
        print("| Variante | N | Différence d'espérance | IC 95 % | Verdict |")
        print("|---|---|---|---|---|")
        for label, predicate in combos.items():
            if label.startswith("1."):
                continue
            alt = [s["r"] for s in signals if a <= s["j"] < b and predicate(s)]
            if len(alt) < 10:
                print(f"| {label} | {len(alt)} | — | — | échantillon trop faible |")
                continue
            lo, hi, mid = bootstrap(alt, ref[seg])
            verdict = "favorable" if lo > 0 else ("défavorable" if hi < 0 else "indistinguable")
            print(f"| {label} | {len(alt)} | {mid:+.3f} R | [{lo:+.3f} ; {hi:+.3f}] | {verdict} |")

    print("\n### Puissance statistique\n")
    m_ref = metrics(ref["TEST"], 1)
    print(f"- Écart-type d'un trade : {m_ref['sd']:.2f} R")
    print(f"- Effet minimal détectable (80 %, n={m_ref['n']}) : ±{m_ref['mde']:.2f} R")
    print("- Un filtre qui divise n par 3 ne peut pas démontrer un gain inférieur à ±0,45 R.")


if __name__ == "__main__":
    main()
