#!/usr/bin/env python3
"""Lot 8.5 — étude des sorties sur les entrées de la v1.8.3 (inchangées).

Protocole : le paramétrage de chaque famille est choisi **sur le développement seul**,
puis appliqué tel quel à la validation et au test final. Le test n'est ouvert qu'une fois.

Exécution : python3 lot85_study.py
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

random.seed(20261126)
SPREAD, SLIP = 0.92, 0.10
HORIZON = 24


def wilson(k, n):
    if n == 0:
        return 0.0, 0.0
    z, p = 1.96, k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return max(0.0, c - h), min(1.0, c + h)


def stats(rows):
    n = len(rows)
    if n == 0:
        return None
    rs = [r.r_net for r in rows]
    wins = [r for r in rs if r > 0]
    gw = sum(r for r in rs if r > 0)
    gl = -sum(r for r in rs if r < 0)
    eq = peak = dd = 0.0
    for r in rs:
        eq += r
        peak = max(peak, eq)
        dd = max(dd, peak - eq)
    streak_loss = streak_win = worst_loss = best_win = 0
    for r in rs:
        streak_loss = streak_loss + 1 if r < 0 else 0
        streak_win = streak_win + 1 if r > 0 else 0
        worst_loss = max(worst_loss, streak_loss)
        best_win = max(best_win, streak_win)
    lo, hi = wilson(len(wins), n)
    sd = st.stdev(rs) if n > 1 else 0.0
    ordered = sorted(rs, reverse=True)
    top5 = sum(ordered[:5])
    total = sum(rs)
    return {
        "n": n, "win": len(wins) / n, "lo": lo, "hi": hi,
        "pf": gw / gl if gl > 0 else float("inf"), "ev": st.mean(rs),
        "dd": dd, "loss": worst_loss, "wins": best_win,
        "mfe": st.median([r.mfe for r in rows]), "mae": st.median([r.mae for r in rows]),
        "bars": st.median([r.bars for r in rows]), "sd": sd,
        "mde": 2.8 * sd / math.sqrt(n) if n > 1 else float("inf"),
        "top5_sum": top5,
        "ev_no_top5": st.mean(ordered[5:]) if n > 5 else float("nan"),
    }


def line(label, m):
    if m is None:
        return f"| {label} | 0 | — | — | — | — | — | — | — |"
    return (f"| {label} | {m['n']} | {100*m['win']:.1f} % [{100*m['lo']:.0f}-{100*m['hi']:.0f}] | "
            f"{m['pf']:.2f} | {m['ev']:+.3f} | {m['dd']:.1f} | {m['loss']}/{m['wins']} | "
            f"{m['mfe']:+.2f}/{m['mae']:+.2f} | {m['bars']:.0f} |")


HEADER = ("| Stratégie | N | Réussite [IC] | PF | Espérance | DD | Série P/G | MFE/MAE | Durée |\n"
          "|---|---|---|---|---|---|---|---|---|")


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

    _, s0, g0 = variants()[0]
    eng = eb.Engine(m5, m15, s0)
    entries = []
    for j in range(len(m5)):
        v = classify(eng, j, s0, g0)
        if v[0] == "SIGNAL":
            entries.append((j, v[1], v[2]))
    print(f"Entrées v1.8.3 : {len(entries)} signaux sur {days:.0f} jours\n")

    def run(policy):
        return [simulate(m5, j, d, atr, SPREAD, SLIP, policy, HORIZON) for j, d, atr in entries]

    # ---------------------------------------------------------------- grilles
    grids = {"E1": [], "E2": [], "E3": [], "E4": []}
    for tp1 in (0.5, 0.75, 1.0):
        for frac in (0.25, 0.5, 0.75):
            grids["E1"].append(Policy(f"E1 tp1={tp1} · {int(frac*100)} %",
                                      tp1_r=tp1, tp1_fraction=frac, final_tp_r=2.0))
    for trigger in (0.25, 0.5, 0.75, 1.0):
        grids["E2"].append(Policy(f"E2 BE à {trigger} R", be_trigger_r=trigger))
    for bars in (3, 6, 12):
        for min_r in (0.2, 0.3):
            grids["E4"].append(Policy(f"E4 sortie à {bars} bougies si |R| < {min_r}",
                                      time_exit_bars=bars, time_exit_min_r=min_r))

    e0 = Policy("E0 référence TP 1R")
    dev = slice(*segs["DÉVELOPPEMENT"])

    def dev_rows(policy):
        return [r for (j, _, _), r in zip(entries, run(policy)) if j < cuts[0]]

    print("## Grille de développement (choix des paramètres)\n")
    for family in ("E1", "E2", "E4"):
        print(f"### {family}\n")
        print("| Paramètre | N | Réussite | PF | Espérance | DD |")
        print("|---|---|---|---|---|---|")
        best = None
        for policy in grids[family]:
            m = stats(dev_rows(policy))
            print(f"| {policy.name} | {m['n']} | {100*m['win']:.1f} % | {m['pf']:.2f} | "
                  f"{m['ev']:+.3f} | {m['dd']:.1f} |")
            if best is None or m["ev"] > best[1]["ev"]:
                best = (policy, m)
        grids[family] = [best[0]]
        print(f"\nRetenu sur le développement : **{best[0].name}** ({best[1]['ev']:+.3f} R)\n")

    # E3 = paramètres retenus de E1 + E2, plus trois combinaisons définies d'avance
    best_e1, best_e2 = grids["E1"][0], grids["E2"][0]
    grids["E3"] = [
        Policy(f"E3 retenu ({best_e1.name} + {best_e2.name})",
               tp1_r=best_e1.tp1_r, tp1_fraction=best_e1.tp1_fraction, final_tp_r=2.0,
               be_trigger_r=best_e2.be_trigger_r),
        Policy("E3 fixe tp1=0,5 · 50 % · BE 0,5 R", tp1_r=0.5, tp1_fraction=0.5,
               final_tp_r=2.0, be_trigger_r=0.5),
        Policy("E3 fixe tp1=0,75 · 50 % · BE 0,75 R", tp1_r=0.75, tp1_fraction=0.5,
               final_tp_r=2.0, be_trigger_r=0.75),
        Policy("E3 fixe tp1=1,0 · 50 % · BE 1,0 R", tp1_r=1.0, tp1_fraction=0.5,
               final_tp_r=2.0, be_trigger_r=1.0),
    ]
    print("### E3 — combinaisons définies à l'avance\n")
    print("| Paramètre | N | Réussite | PF | Espérance | DD |")
    print("|---|---|---|---|---|---|")
    best3 = None
    for policy in grids["E3"]:
        m = stats(dev_rows(policy))
        print(f"| {policy.name} | {m['n']} | {100*m['win']:.1f} % | {m['pf']:.2f} | "
              f"{m['ev']:+.3f} | {m['dd']:.1f} |")
        if best3 is None or m["ev"] > best3[1]["ev"]:
            best3 = (policy, m)
    print(f"\nRetenu sur le développement : **{best3[0].name}** ({best3[1]['ev']:+.3f} R)\n")

    selected = {"E0": e0, "E1": grids["E1"][0], "E2": grids["E2"][0],
                "E3": best3[0], "E4": grids["E4"][0]}
    results = {name: run(policy) for name, policy in selected.items()}

    # ------------------------------------------------------------- segments
    for segment, (a, b) in segs.items():
        print(f"## {segment} ({segment_days(m5, a, b):.0f} jours)\n")
        print(HEADER)
        for name, policy in selected.items():
            rows = [r for (j, _, _), r in zip(entries, results[name]) if a <= j < b]
            print(line(policy.name, stats(rows)))
        print()

    # -------------------------------------------------------------- détail
    print("## Détail année complète\n")
    for name in ("E0", "E1", "E2", "E3", "E4"):
        rows = results[name]
        print(f"### {selected[name].name}\n")
        print(HEADER)
        print(line("BUY", stats([r for (j, d, _), r in zip(entries, rows) if d == "B"])))
        print(line("SELL", stats([r for (j, d, _), r in zip(entries, rows) if d == "S"])))
        total = stats(rows)
        print(f"| Année | {total['n']} | {100*total['win']:.1f} % | {total['pf']:.2f} | "
              f"{total['ev']:+.3f} | {total['dd']:.1f} | {total['loss']}/{total['wins']} | "
              f"{total['mfe']:+.2f}/{total['mae']:+.2f} | {total['bars']:.0f} |")
        print(f"\n- Somme des 5 meilleurs trades : {total['top5_sum']:+.2f} R"
              f" sur un total de {sum(r.r_net for r in rows):+.2f} R")
        print(f"- Espérance sans les 5 meilleurs trades : {total['ev_no_top5']:+.3f} R\n")


    # -------------------------------------- variantes réellement différentes
    print("## Variantes non dégénérées (liste fixée d'avance)\n")
    realistic = {
        "E1 tp1=0,5 R · 25 %": Policy("E1 tp1=0,5 · 25 %", tp1_r=0.5, tp1_fraction=0.25, final_tp_r=2.0),
        "E1 tp1=0,5 R · 50 %": Policy("E1 tp1=0,5 · 50 %", tp1_r=0.5, tp1_fraction=0.5, final_tp_r=2.0),
        "E1 tp1=0,75 R · 50 %": Policy("E1 tp1=0,75 · 50 %", tp1_r=0.75, tp1_fraction=0.5, final_tp_r=2.0),
        "E2 BE à 0,5 R": Policy("E2 BE 0,5 R", be_trigger_r=0.5),
        "E2 BE à 0,75 R": Policy("E2 BE 0,75 R", be_trigger_r=0.75),
        "E3 tp1=0,5 · 50 % + BE 0,5 R": Policy("E3 0,5/50 % + BE 0,5", tp1_r=0.5,
                                               tp1_fraction=0.5, final_tp_r=2.0, be_trigger_r=0.5),
        "E4 sortie 6 bougies |R|<0,3": Policy("E4 6 bougies", time_exit_bars=6, time_exit_min_r=0.3),
        "E4 sortie 12 bougies |R|<0,3": Policy("E4 12 bougies", time_exit_bars=12, time_exit_min_r=0.3),
    }
    real_results = {name: run(policy) for name, policy in realistic.items()}
    for segment, (a, b) in segs.items():
        print(f"### {segment} ({segment_days(m5, a, b):.0f} jours)\n")
        print(HEADER)
        print(line("E0 référence TP 1R", stats(
            [r for (j, _, _), r in zip(entries, results["E0"]) if a <= j < b])))
        for name in realistic:
            print(line(name, stats([r for (j, _, _), r in zip(entries, real_results[name])
                                    if a <= j < b])))
        print()

    # ---------------------------------------------------- validation stat.
    print("## Validation statistique — bootstrap apparié vs E0\n")
    for segment in ("VALIDATION", "TEST"):
        a, b = segs[segment]
        ref = [r.r_net for (j, _, _), r in zip(entries, results["E0"]) if a <= j < b]
        print(f"### {segment} — référence {len(ref)} trades\n")
        print("| Stratégie | N | Différence | IC 95 % | Verdict |")
        print("|---|---|---|---|---|")
        for name in ("E1", "E2", "E3", "E4"):
            alt = [r.r_net for (j, _, _), r in zip(entries, results[name]) if a <= j < b]
            lo, hi, mid = bootstrap(alt, ref)
            verdict = "favorable" if lo > 0 else ("défavorable" if hi < 0 else "indistinguable")
            print(f"| {selected[name].name} | {len(alt)} | {mid:+.3f} R | "
                  f"[{lo:+.3f} ; {hi:+.3f}] | {verdict} |")
        for name in realistic:
            alt = [r.r_net for (j, _, _), r in zip(entries, real_results[name]) if a <= j < b]
            lo, hi, mid = bootstrap(alt, ref)
            verdict = "favorable" if lo > 0 else ("défavorable" if hi < 0 else "indistinguable")
            print(f"| {name} | {len(alt)} | {mid:+.3f} R | [{lo:+.3f} ; {hi:+.3f}] | {verdict} |")
        for name in realistic:
            alt = [r.r_net for (j, _, _), r in zip(entries, real_results[name]) if a <= j < b]
            lo, hi, mid = bootstrap(alt, ref)
            verdict = "favorable" if lo > 0 else ("défavorable" if hi < 0 else "indistinguable")
            print(f"| {name} | {len(alt)} | {mid:+.3f} R | [{lo:+.3f} ; {hi:+.3f}] | {verdict} |")
        print()
    m_ref = stats([r for (j, _, _), r in zip(entries, results["E0"]) if j >= cuts[1]])
    print(f"Écart-type d'un trade (test) : {m_ref['sd']:.2f} R · "
          f"effet minimal détectable : ±{m_ref['mde']:.2f} R\n")


def segment_days(m5, a, b):
    return (m5[b - 1]["epoch"] - m5[a]["epoch"]) / 86400


if __name__ == "__main__":
    main()
