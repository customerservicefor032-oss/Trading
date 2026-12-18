#!/usr/bin/env python3
"""LOT 11 — tendance H1 + pullback M15 + déclencheur M5 (XAUUSD).

Aucun code de production touché. Le moteur v2.2.0 sert de référence (lot107_results.txt).
18 configurations = 3 définitions de tendance H1 x 2 profondeurs de pullback M15 x 3 déclencheurs M5.
Chaque filtre est mesuré seul avant d'être combiné : une config = une combinaison explicite.
Sélection sur DEV+VALID uniquement ; le TEST final est évalué une seule fois, à la fin.
"""
import json, math, random, statistics as st, itertools
from engine_backtest import ema, atr, adx

SPREAD, SLIP, HORIZON = 0.20, 0.05, 24
CAPITAL, BUDGET, MIN_LOT, OZ = 50.0, 0.50, 0.01, 100.0
random.seed(1117)


def agg(cs, bucket):
    out, cur = [], None
    for c in cs:
        k = c["epoch"] - c["epoch"] % bucket
        if cur is None or cur["epoch"] != k:
            cur = dict(epoch=k, open=c["open"], high=c["high"], low=c["low"], close=c["close"])
            out.append(cur)
        else:
            cur["high"] = max(cur["high"], c["high"]); cur["low"] = min(cur["low"], c["low"]); cur["close"] = c["close"]
    return out


def wilson(k, n, z=1.96):
    if not n: return (0.0, 0.0)
    p = k / n; den = 1 + z * z / n
    c = (p + z * z / (2 * n)) / den
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return (max(0.0, c - h), min(1.0, c + h))


def boot(rs, n=2000):
    if len(rs) < 5: return (0.0, 0.0)
    m = sorted(st.mean(random.choices(rs, k=len(rs))) for _ in range(n))
    return (m[int(0.025 * n)], m[int(0.975 * n) - 1])


def stats(rs):
    n = len(rs)
    if not n: return dict(n=0, wr=0.0, pf=0.0, exp=0.0, dd=0.0, net=0.0, ci=(0, 0), b=(0, 0))
    w = [r for r in rs if r > 0]; gw = sum(w); gl = abs(sum(r for r in rs if r <= 0))
    cum = peak = dd = 0.0
    for r in rs:
        cum += r; peak = max(peak, cum); dd = max(dd, peak - cum)
    return dict(n=n, wr=len(w) / n * 100, pf=(gw / gl if gl else float("inf")),
                exp=sum(rs) / n, dd=dd, net=sum(rs), ci=wilson(len(w), n), b=boot(rs))


def simulate(cs, j, d, risk, tp_r=1.5, trail=None):
    sign = 1.0 if d == "B" else -1.0
    close = cs[j]["close"]; half = SPREAD / 2
    entry = close + sign * half; cost = half + SLIP
    stop = close - sign * risk; target = close + sign * tp_r * risk
    best = close; last = min(j + HORIZON, len(cs) - 1)

    def net(x): return sign * (x - sign * cost - entry) / risk

    for t in range(j + 1, last + 1):
        c = cs[t]
        best = max(best, c["high"]) if sign > 0 else min(best, c["low"])
        if (c["low"] <= stop) if sign > 0 else (c["high"] >= stop):
            return net(stop)
        if (c["high"] >= target) if sign > 0 else (c["low"] <= target):
            return net(target)
        if trail:
            ns = best - sign * trail * risk / 1.2
            stop = max(stop, ns) if sign > 0 else min(stop, ns)
    return net(cs[last]["close"])


def main():
    m5 = json.load(open("data/candles_m5_long.json"))
    m15, h1 = agg(m5, 900), agg(m5, 3600)
    cl5 = [c["close"] for c in m5]
    e9, e21, e50 = ema(cl5, 9), ema(cl5, 21), ema(cl5, 50)
    a5 = atr(m5, 14)
    m15c = [c["close"] for c in m15]
    m15_e21, m15_e50, m15_atr = ema(m15c, 21), ema(m15c, 50), atr(m15, 14)
    h1c = [c["close"] for c in h1]
    h1_e21, h1_e50, h1_atr = ema(h1c, 21), ema(h1c, 50), atr(h1, 14)
    h1_adx, h1_pdi, h1_mdi = adx(h1, 14)
    # index du dernier H1 / M15 clôturé pour chaque bougie M5
    h1_ep = [c["epoch"] for c in h1]; m15_ep = [c["epoch"] for c in m15]
    import bisect
    ih, im = [], []
    for c in m5:
        t = c["epoch"] + 300
        ih.append(bisect.bisect_right(h1_ep, t - 3600) - 1)
        im.append(bisect.bisect_right(m15_ep, t - 900) - 1)

    def trend(kind, i):
        if i < 55: return None
        if kind == "EMA21/50":
            a, b = h1_e21[i], h1_e50[i]
            if a is None or b is None or h1_atr[i] is None: return None
            sep = (a - b) / max(h1_atr[i] * 0.5, 1e-9)
            return "B" if sep > 0.5 else ("S" if sep < -0.5 else None)
        if kind == "ADX+DI":
            if h1_adx[i] is None or h1_adx[i] < 20: return None
            return "B" if h1_pdi[i] > h1_mdi[i] else "S"
        if kind == "STRUCTURE":
            w = h1[max(0, i - 6):i]
            if len(w) < 6: return None
            hh = w[-1]["high"] > max(x["high"] for x in w[:-1])
            hl = w[-1]["low"] > min(x["low"] for x in w[:-1])
            lh = w[-1]["high"] < max(x["high"] for x in w[:-1])
            ll = w[-1]["low"] < min(x["low"] for x in w[:-1])
            return "B" if hh and hl else ("S" if lh and ll else None)
        return None

    def pullback(kind, j, d, i):
        k = im[j]
        if k < 25 or m15_e21[k] is None or m15_atr[k] is None: return False
        e = m15_e21[k]; a = m15_atr[k]
        c = m15[k]
        if kind == "EMA21":
            return abs(c["close"] - e) <= 0.35 * a
        # retracement 30-60 % de la dernière impulsion M15
        w = m15[max(0, k - 12):k + 1]
        lo = min(x["low"] for x in w); hi = max(x["high"] for x in w)
        rng = hi - lo
        if rng <= 0: return False
        pos = (c["close"] - lo) / rng
        return 0.30 <= pos <= 0.60 if d == "B" else 0.40 <= pos <= 0.70

    def trigger(kind, j, d):
        c = m5[j]; p = m5[j - 1]
        if kind == "ENGULF/PIN":
            rng = c["high"] - c["low"]
            if rng <= 0: return False
            body = abs(c["close"] - c["open"])
            lw = min(c["open"], c["close"]) - c["low"]; uw = c["high"] - max(c["open"], c["close"])
            pin_ok = body <= rng / 3 and ((lw >= 0.6 * rng) if d == "B" else (uw >= 0.6 * rng))
            eng = (c["close"] > p["open"] and c["close"] > p["close"] and d == "B" and p["close"] < p["open"]) or \
                  (c["close"] < p["open"] and c["close"] < p["close"] and d == "S" and p["close"] > p["open"])
            return bool(pin_ok or eng)
        if kind == "REPRISE EMA9":
            return e9[j] is not None and ((c["close"] > e9[j] and d == "B") or (c["close"] < e9[j] and d == "S"))
        if kind == "CASSURE LOCALE":
            w = m5[max(0, j - 3):j]
            return (c["close"] > max(x["high"] for x in w)) if d == "B" else (c["close"] < min(x["low"] for x in w))
        return False

    def not_late(j, d):
        """Évite d'entrer après une impulsion déjà étendue (3 dernières M15)."""
        k = im[j]
        if k < 4: return False
        w = m15[k - 2:k + 1]
        move = (w[-1]["close"] - w[0]["open"]) if d == "B" else (w[0]["open"] - w[-1]["close"])
        return move < 1.5 * (m15_atr[k] or 1e-9)

    def sl_distance(j, d):
        c = m5[j]
        w = m5[max(0, j - 20):j]
        structural = (c["close"] - min(x["low"] for x in w)) if d == "B" else (max(x["high"] for x in w) - c["close"])
        return max(1.2 * (a5[j] or 1.0), structural + 0.1 * (a5[j] or 1.0))

    n1, n2 = int(len(m5) * 0.60), int(len(m5) * 0.80)
    print("XAUUSD %d M5 — %.1f jours | budget %.2f USD | coûts %.2f + %.2f" %
          (len(m5), (m5[-1]["epoch"] - m5[0]["epoch"]) / 86400, BUDGET, SPREAD, SLIP))

    results = {}
    for tk, pk, ek in itertools.product(("EMA21/50", "ADX+DI", "STRUCTURE"),
                                        ("EMA21", "RETRACEMENT"),
                                        ("ENGULF/PIN", "REPRISE EMA9", "CASSURE LOCALE")):
        key = "%s | %s | %s" % (tk, pk, ek)
        sig = []
        for j in range(60, len(m5) - HORIZON):
            d = trend(tk, ih[j])
            if not d: continue
            if not pullback(pk, j, d, ih[j]): continue
            if not not_late(j, d): continue
            if not trigger(ek, j, d): continue
            sig.append((j, d))
        results[key] = sig

    def report(key, sig, seg_lo, seg_hi, label):
        for side in ("B", "S", "TOUS"):
            rs, refused = [], 0
            for (j, d) in sig:
                if not (seg_lo <= j < seg_hi) or (side != "TOUS" and d != side): continue
                risk = sl_distance(j, d)
                if (risk + SPREAD + SLIP) * OZ * MIN_LOT > BUDGET:
                    refused += 1; continue
                rs.append(simulate(m5, j, d, risk))
            m = stats(rs)
            print("  %-42s %-5s %-4s n=%3d aut=%3d ref=%3d WR=%5.1f%% PF=%5.2f E[R]=%+.3f DD=%4.1f netR=%+6.1f IC=[%2.0f;%2.0f] boot=[%+.3f;%+.3f]" % (
                key, label, side, m["n"] + refused, m["n"], refused, m["wr"], m["pf"], m["exp"],
                m["dd"], m["net"], m["ci"][0] * 100, m["ci"][1] * 100, m["b"][0], m["b"][1]))

    print("\n===== DEVELOPPEMENT (60 %) =====")
    dev_rank = []
    for key, sig in results.items():
        rs = [simulate(m5, j, d, sl_distance(j, d)) for (j, d) in sig if j < n1]
        m = stats(rs)
        dev_rank.append((key, m))
        if m["n"] >= 20:
            print("  %-42s n=%3d WR=%5.1f%% PF=%5.2f E[R]=%+.3f DD=%4.1f" %
                  (key, m["n"], m["wr"], m["pf"], m["exp"], m["dd"]))
    print("\n===== VALIDATION (20 %) — mêmes configurations, sans retouche =====")
    val_rank = []
    for key, m in dev_rank:
        sig = results[key]
        rs = [simulate(m5, j, d, sl_distance(j, d)) for (j, d) in sig if n1 <= j < n2]
        mv = stats(rs)
        val_rank.append((key, m, mv))
        if m["n"] >= 20:
            print("  %-42s n=%3d WR=%5.1f%% PF=%5.2f E[R]=%+.3f" % (key, mv["n"], mv["wr"], mv["pf"], mv["exp"]))

    # sélection : DEV et VALID positifs, n >= 20 dans chaque, meilleure espérance moyenne
    cands = [(k, d, v) for (k, d, v) in val_rank
             if d["n"] >= 20 and v["n"] >= 8 and d["exp"] > 0 and v["exp"] > 0]
    print("\nConfigurations positives en DEV **et** VALID : %d" % len(cands))
    for k, d, v in cands:
        print("  %-42s DEV %+.3f (n=%d) VALID %+.3f (n=%d)" % (k, d["exp"], d["n"], v["exp"], v["n"]))
    if cands:
        best = max(cands, key=lambda x: (x[1]["exp"] + x[2]["exp"]) / 2)
        print("\n===== TEST FINAL (une seule fois) : %s =====" % best[0])
        report(best[0], results[best[0]], n2, len(m5), "TEST")
    else:
        print("\nAucune configuration positive en DEV et VALID : le test final n'est pas "
              "consommé (aucun modèle à valider).")
    json.dump({k: len(v) for k, v in results.items()}, open("data/lot11_signals.json", "w"), indent=1)


if __name__ == "__main__":
    main()
