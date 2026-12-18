#!/usr/bin/env python3
"""LOT 10.5 — comparaison Stop Loss / Take Profit sur les MÊMES signaux d'entrée.

Conventions (identiques pour toutes les variantes, seule la sortie change) :
  entrée au close + spread/2 (achat) ; toute sortie au niveau - spread/2 - slippage.
  Stop et cible dans la même bougie -> le stop est retenu (hypothèse conservatrice).
  Déplacement de stop effectif à la clôture de la bougie.
  R = distance réelle entrée -> stop ; les coûts sont dans le prix, pas dans R.
Le RiskGate est appliqué avant la simulation : si le lot minimum coûte plus que le budget
(50 USD x 1 % = 0,50 USD), le trade est compté « refusé lot mini » et n'est pas simulé.
"""
import json, math, statistics as st

from engine_backtest import Engine, Settings

SPREAD = 0.20
SLIPPAGE = 0.05
CAPITAL = 50.0
BUDGET = CAPITAL * 0.01
CONTRACT_OZ = 100.0
MIN_LOT = 0.01
M5_SL_ATR = 1.2
M15_SL_ATR = 1.5


def load(path):
    return json.load(open(path))


def aggregate(candles, bucket):
    out, cur = [], None
    for c in candles:
        key = c["epoch"] - c["epoch"] % bucket
        if cur is None or cur["epoch"] != key:
            cur = {"epoch": key, "open": c["open"], "high": c["high"],
                   "low": c["low"], "close": c["close"]}
            out.append(cur)
        else:
            cur["high"] = max(cur["high"], c["high"])
            cur["low"] = min(cur["low"], c["low"])
            cur["close"] = c["close"]
    return out


def swing(candles, j, direction, lookback=20):
    lo = max(0, j - lookback)
    if direction == "B":
        return min(c["low"] for c in candles[lo:j])
    return max(c["high"] for c in candles[lo:j])


def stop_distance(candles, j, direction, atr, variant, atr_mult):
    close = candles[j]["close"]
    atr_stop = atr_mult * atr
    if variant == "ATR":
        return atr_stop
    level = swing(candles, j, direction)
    structural = (close - level) if direction == "B" else (level - close)
    structural = max(structural, 0.05) + 0.1 * atr
    if variant == "SWING":
        return structural
    if variant == "ATR+STRUCT":
        return max(atr_stop, structural)
    if variant == "ADAPT":
        window = [candles[k]["high"] - candles[k]["low"] for k in range(max(0, j - 50), j)]
        med = st.median(window) if window else atr
        k = min(max(atr / med if med else 1.0, 0.9), 1.6)
        return atr_stop * k
    raise ValueError(variant)


def net_r(sign, level, entry, cost, risk):
    return sign * (level - sign * cost - entry) / risk


def simulate(candles, j, direction, risk, policy, atr, horizon=24):
    sign = 1.0 if direction == "B" else -1.0
    half = SPREAD / 2.0
    close = candles[j]["close"]
    entry = close + sign * half
    cost = half + SLIPPAGE
    stop = close - sign * risk
    be_level = close + sign * (SPREAD + SLIPPAGE)
    target = close + sign * policy.get("tp", 1.0) * risk
    tp1_level = None if policy.get("tp1") is None else close + sign * policy["tp1"] * risk
    trail = policy.get("trail")
    closed = realized = 0.0
    be_done = False
    best = close
    last = min(j + horizon, len(candles) - 1)
    for t in range(j + 1, last + 1):
        bar = candles[t]
        high, low, cl = bar["high"], bar["low"], bar["close"]
        best = max(best, high) if sign > 0 else min(best, low)
        if (low <= stop) if sign > 0 else (high >= stop):
            return realized + (1.0 - closed) * net_r(sign, stop, entry, cost, risk)
        if tp1_level is not None and closed == 0.0:
            if (high >= tp1_level) if sign > 0 else (low <= tp1_level):
                realized += policy["tp1_frac"] * net_r(sign, tp1_level, entry, cost, risk)
                closed = policy["tp1_frac"]
                stop = max(stop, be_level) if sign > 0 else min(stop, be_level)
                be_done = True
        if (high >= target) if sign > 0 else (low <= target):
            return realized + (1.0 - closed) * net_r(sign, target, entry, cost, risk)
        if policy.get("be") is not None and not be_done:
            if sign * (cl - close) / risk >= policy["be"]:
                stop = max(stop, be_level) if sign > 0 else min(stop, be_level)
                be_done = True
        if trail is not None:
            new_stop = best - sign * trail * atr
            stop = max(stop, new_stop) if sign > 0 else min(stop, new_stop)
        if policy.get("time") is not None and t - j >= policy["time"]:
            if abs(sign * (cl - close) / risk) < 0.30:
                return realized + (1.0 - closed) * net_r(sign, cl, entry, cost, risk)
    return realized + (1.0 - closed) * net_r(sign, candles[last]["close"], entry, cost, risk)


def wilson(k, n, z=1.96):
    if n == 0:
        return (0.0, 0.0)
    p = k / n
    den = 1 + z * z / n
    c = (p + z * z / (2 * n)) / den
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return (max(0.0, c - h), min(1.0, c + h))


def metrics(rs):
    n = len(rs)
    if n == 0:
        return dict(n=0, wr=0.0, pf=0.0, exp=0.0, dd=0.0, net=0.0, ci=(0.0, 0.0))
    wins = [r for r in rs if r > 0]
    losses = [r for r in rs if r <= 0]
    gw, gl = sum(wins), abs(sum(losses))
    cum = peak = dd = 0.0
    for r in rs:
        cum += r
        peak = max(peak, cum)
        dd = max(dd, peak - cum)
    return dict(n=n, wr=len(wins) / n * 100,
                pf=(gw / gl if gl > 0 else float("inf")),
                exp=sum(rs) / n, dd=dd, net=sum(rs), ci=wilson(len(wins), n))


SL_VARIANTS = ["ATR", "SWING", "ATR+STRUCT", "ADAPT"]
TP_POLICIES = {
    "TP1.0R": {"tp": 1.0},
    "TP1.5R": {"tp": 1.5},
    "TP2.0R": {"tp": 2.0},
    "PARTIEL": {"tp": 1.5, "tp1": 1.0, "tp1_frac": 0.5},
    "BE+1.5R": {"tp": 1.5, "be": 0.5},
    "TRAIL1ATR": {"tp": 4.0, "trail": 1.0},
    "TEMPS": {"tp": 2.0, "time": 12},
}


REF_BUDGET = 5.00  # capital 500 USD : sert UNIQUEMENT à comparer les sorties entre elles


def stop_report(entry, subset, atr_mult):
    print("%-12s%12s%14s%14s" % ("stop", "moy. USD", "refus@0.50", "refus@5.00"))
    for slv in SL_VARIANTS:
        ds = [stop_distance(entry, j, d, atr, slv, atr_mult) for (j, d, _s, atr) in subset]
        if not ds:
            continue
        r050 = sum(1 for x in ds if (x + SPREAD + SLIPPAGE) * CONTRACT_OZ * MIN_LOT > BUDGET)
        r500 = sum(1 for x in ds if (x + SPREAD + SLIPPAGE) * CONTRACT_OZ * MIN_LOT > REF_BUDGET)
        print("%-12s%12.2f%13d%%%13d%%" % (slv, st.mean(ds), round(100 * r050 / len(ds)),
                                            round(100 * r500 / len(ds))))


def run(entry, confirm, atr_mult, label, settings):
    engine = Engine(entry, confirm, settings)
    sig = []
    for j in range(len(entry)):
        res = engine.evaluate(j)
        if res:
            sig.append((j, res[0], res[1], res[2]))
    cut1, cut2 = int(len(entry) * 0.60), int(len(entry) * 0.80)
    print("\n### %s — %d signaux bruts sur %d bougies" % (label, len(sig), len(entry)))
    for split, lo, hi in (("DEV", 0, cut1), ("VALID", cut1, cut2), ("TEST", cut2, len(entry))):
        subset = [s for s in sig if lo <= s[0] < hi]
        print("\n-- %s : %d signaux" % (split, len(subset)))
        stop_report(entry, subset, atr_mult)
        print("\nComparaison des sorties avec un budget de référence %.2f USD (capital 500) :" % REF_BUDGET)
        print("%-22s%5s%6s%7s%6s%7s%6s%7s%8s  IC95" %
              ("variante", "n", "refus", "WR%", "PF", "E[R]", "DD", "netR", "risque$"))
        for slv in SL_VARIANTS:
            for tpname, pol in TP_POLICIES.items():
                rs, refused, risks = [], 0, []
                for (j, direction, score, atr) in subset:
                    d = stop_distance(entry, j, direction, atr, slv, atr_mult)
                    risk_usd = (d + SPREAD + SLIPPAGE) * CONTRACT_OZ * MIN_LOT
                    if risk_usd > REF_BUDGET + 1e-9:
                        refused += 1
                        continue
                    rs.append(simulate(entry, j, direction, d, pol, atr))
                    risks.append(risk_usd)
                m = metrics(rs)
                print("%-22s%5d%6d%7.1f%6.2f%7.3f%6.1f%7.1f%8.2f  [%.0f;%.0f]" %
                      (slv + "/" + tpname, m["n"], refused, m["wr"], m["pf"], m["exp"],
                       m["dd"], m["net"], (st.mean(risks) if risks else 0.0),
                       m["ci"][0] * 100, m["ci"][1] * 100))


if __name__ == "__main__":
    m5 = load("data/candles_m5.json")
    m15 = load("data/candles_m15.json")
    h1 = aggregate(m15, 3600)
    days = (m5[-1]["epoch"] - m5[0]["epoch"]) / 86400
    print("Données : %d M5, %d M15, %d H1 — %.1f jours" % (len(m5), len(m15), len(h1), days))
    print("Coûts : spread %.2f + slippage %.2f par once, commission 0" % (SPREAD, SLIPPAGE))
    print("Budget : %.2f USD (50 x 1 %%) — lot mini %.2f" % (BUDGET, MIN_LOT))
    settings = Settings(spread=SPREAD, min_score=0)
    run(m5, m15, M5_SL_ATR, "MODE M5 (entrée M5, confirmation M15)", settings)
    run(m15, h1, M15_SL_ATR, "MODE M15 (entrée M15, confirmation H1)", settings)
