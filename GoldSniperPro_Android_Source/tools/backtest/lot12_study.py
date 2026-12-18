#!/usr/bin/env python3
"""LOT 12 — GOLD uniquement : tendance H1 + retracement M15 30-60 % + confirmation M5.

Contribution mesurée séparément : chaque déclencheur M5 est testé seul, avec et sans le
filtre anti-entrée-tardive (ablation). Sélection sur DEV+VALID, test final une seule fois.
Aucun code de production touché.
"""
import json, bisect, statistics as st
from engine_backtest import ema, atr, adx
import lot11_study as L

BUDGET, MIN_LOT, OZ = 0.50, 0.01, 100.0


def main():
    m5 = json.load(open("data/candles_m5_long.json"))
    m15, h1 = L.agg(m5, 900), L.agg(m5, 3600)
    cl5 = [c["close"] for c in m5]
    e9 = ema(cl5, 9)
    a5 = atr(m5, 14)
    m15c = [c["close"] for c in m15]
    m15_atr = atr(m15, 14)
    h1c = [c["close"] for c in h1]
    h1_e21, h1_e50, h1_atr = ema(h1c, 21), ema(h1c, 50), atr(h1, 14)
    h1_ep = [c["epoch"] for c in h1]; m15_ep = [c["epoch"] for c in m15]
    ih = [bisect.bisect_right(h1_ep, c["epoch"] + 300 - 3600) - 1 for c in m5]
    im = [bisect.bisect_right(m15_ep, c["epoch"] + 300 - 900) - 1 for c in m5]

    def trend(i):
        a, b, t = h1_e21[i], h1_e50[i], h1_atr[i]
        if a is None or b is None or t is None: return None
        sep = (a - b) / max(t * 0.5, 1e-9)
        return "B" if sep > 0.5 else ("S" if sep < -0.5 else None)

    def retrace(j, d):
        k = im[j]
        if k < 25 or m15_atr[k] is None: return False
        w = m15[max(0, k - 12):k + 1]
        lo = min(x["low"] for x in w); hi = max(x["high"] for x in w)
        rng = hi - lo
        if rng <= 0: return False
        pos = (m15[k]["close"] - lo) / rng
        return 0.30 <= pos <= 0.60 if d == "B" else 0.40 <= pos <= 0.70

    def trig(kind, j, d):
        c, p = m5[j], m5[j - 1]; rng = c["high"] - c["low"]
        if rng <= 0: return False
        body = abs(c["close"] - c["open"])
        lw = min(c["open"], c["close"]) - c["low"]; uw = c["high"] - max(c["open"], c["close"])
        if kind == "ENGULF/PIN":
            pin = body <= rng / 3 and ((lw >= 0.6 * rng) if d == "B" else (uw >= 0.6 * rng))
            eng = (d == "B" and c["close"] > p["open"] and c["close"] > p["close"] and p["close"] < p["open"]) or \
                  (d == "S" and c["close"] < p["open"] and c["close"] < p["close"] and p["close"] > p["open"])
            return bool(pin or eng)
        if kind == "REPRISE EMA9":
            return e9[j] is not None and ((c["close"] > e9[j]) if d == "B" else (c["close"] < e9[j]))
        if kind == "CASSURE LOCALE":
            w = m5[max(0, j - 3):j]
            return (c["close"] > max(x["high"] for x in w)) if d == "B" else (c["close"] < min(x["low"] for x in w))
        return True  # "AUCUN" : pullback seul, pour mesurer l'apport du déclencheur

    def late(j, d):
        k = im[j]
        if k < 4: return True
        w = m15[k - 2:k + 1]
        move = (w[-1]["close"] - w[0]["open"]) if d == "B" else (w[0]["open"] - w[-1]["close"])
        return move >= 1.5 * (m15_atr[k] or 1e-9)

    def sl(j, d):
        c = m5[j]; w = m5[max(0, j - 20):j]
        s = (c["close"] - min(x["low"] for x in w)) if d == "B" else (max(x["high"] for x in w) - c["close"])
        return max(1.2 * (a5[j] or 1.0), s + 0.1 * (a5[j] or 1.0))

    n1, n2 = int(len(m5) * 0.60), int(len(m5) * 0.80)
    variants = {}
    for kind in ("AUCUN", "ENGULF/PIN", "REPRISE EMA9", "CASSURE LOCALE"):
        for abl in (False, True):
            name = "%s%s" % (kind, " + anti-tard" if abl else "")
            variants[name] = [(j, d) for j in range(60, len(m5) - L.HORIZON)
                              for d in [trend(ih[j])]
                              if d and retrace(j, d) and trig(kind, j, d) and (late(j, d) if abl else True)]
    print("XAUUSD %d M5 — %.1f jours | budget %.2f USD (50 x 1 %%) | lot mini %.2f | contrat %d oz (hypothèse)"
          % (len(m5), (m5[-1]["epoch"] - m5[0]["epoch"]) / 86400, BUDGET, MIN_LOT, OZ))

    def row(name, sig, lo, hi, side):
        rs = [L.simulate(m5, j, d, sl(j, d)) for (j, d) in sig
              if lo <= j < hi and (side == "TOUS" or d == side)]
        m = L.stats(rs)
        print("  %-24s %-4s n=%4d WR=%5.1f%% PF=%5.2f E[R]=%+.4f DD=%5.1f netR=%+7.1f IC=[%2.0f;%2.0f] boot=[%+.3f;%+.3f]"
              % (name, side, m["n"], m["wr"], m["pf"], m["exp"], m["dd"], m["net"],
                 m["ci"][0] * 100, m["ci"][1] * 100, m["b"][0], m["b"][1]))
        return m

    print("\n=== DEVELOPPEMENT : apport de chaque déclencheur, et du filtre anti-tard ===")
    dev = {}
    for name, sig in variants.items():
        for side in ("TOUS", "B", "S"):
            dev[(name, side)] = row(name, sig, 0, n1, side)
    print("\n=== VALIDATION (aucune retouche) ===")
    val = {}
    for name, sig in variants.items():
        for side in ("TOUS", "B", "S"):
            val[(name, side)] = row(name, sig, n1, n2, side)

    cands = [(n, dev[(n, "TOUS")], val[(n, "TOUS")]) for n in variants
             if dev[(n, "TOUS")]["n"] >= 20 and val[(n, "TOUS")]["n"] >= 8
             and dev[(n, "TOUS")]["exp"] > 0 and val[(n, "TOUS")]["exp"] > 0]
    print("\nVariantes positives en DEV et VALID : %d" % len(cands))
    for n, d, v in cands:
        print("  %-24s DEV %+.4f (n=%d) VALID %+.4f (n=%d)" % (n, d["exp"], d["n"], v["exp"], v["n"]))
    if cands:
        best = max(cands, key=lambda x: (x[1]["exp"] + x[2]["exp"]) / 2)[0]
        print("\n=== TEST FINAL (une seule fois) : %s ===" % best)
        for side in ("TOUS", "B", "S"):
            row(best, variants[best], n2, len(m5), side)
    else:
        print("\nAucune variante positive en DEV et VALID : test final non consommé.")

    print("\n=== FINANÇABILITÉ À 50 USD (toutes variantes) ===")
    for name, sig in variants.items():
        risks = [(sl(j, d) + L.SPREAD + L.SLIP) * OZ * MIN_LOT for (j, d) in sig]
        if not risks: continue
        ok = sum(1 for r in risks if r <= BUDGET)
        med = st.median(risks)
        print("  %-24s signaux=%4d | risque médian=%6.2f USD | finançables=%3d (%.2f %%) | capital requis=%6.0f USD"
              % (name, len(risks), med, ok, 100 * ok / len(risks), med * 100))
    print("\nSensibilité à la taille du contrat (risque médian de la variante de référence) :")
    ref = variants["ENGULF/PIN + anti-tard"]
    med = st.median([(sl(j, d) + L.SPREAD + L.SLIP) for (j, d) in ref])
    for oz in (100, 50, 10, 5, 4):
        print("  contrat %3d oz -> risque au lot mini %.2f USD -> %s"
              % (oz, med * oz * MIN_LOT, "finançable" if med * oz * MIN_LOT <= BUDGET else "REFUSÉ"))


if __name__ == "__main__":
    main()
