#!/usr/bin/env python3
"""LOT 10.7 — recherche d'une stratégie à espérance positive sur XAUUSD (M5/M15).

Mêmes signaux d'entrée pour toutes les sorties et tous les filtres (Engine = SignalEngine.kt).
Coûts : spread 0,20 + slippage 0,05 USD/oz (hypothèses explicites), commission 0.
Découpage 60/20/20 chronologique ; test final parcouru une seule fois.
Bootstrap (2000 rééchantillonnages) sur l'espérance en R + intervalle de Wilson sur le WR.
"""
import json, math, random, statistics as st
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
from engine_backtest import Engine, Settings

SPREAD, SLIP = 0.20, 0.05
HORIZON = 24
random.seed(20261127)


def aggregate(cs, bucket):
    out, cur = [], None
    for c in cs:
        k = c["epoch"] - c["epoch"] % bucket
        if cur is None or cur["epoch"] != k:
            cur = dict(epoch=k, open=c["open"], high=c["high"], low=c["low"], close=c["close"])
            out.append(cur)
        else:
            cur["high"] = max(cur["high"], c["high"]); cur["low"] = min(cur["low"], c["low"]); cur["close"] = c["close"]
    return out


def simulate(cs, j, d, risk, policy, atr):
    sign = 1.0 if d == "B" else -1.0
    close = cs[j]["close"]; half = SPREAD / 2
    entry = close + sign * half; cost = half + SLIP
    stop = close - sign * risk
    be = close + sign * (SPREAD + SLIP)
    target = close + sign * policy.get("tp", 1.0) * risk
    tp1 = None if policy.get("tp1") is None else close + sign * policy["tp1"] * risk
    trail = policy.get("trail"); closed = realized = 0.0; best = close; be_done = False

    def net(level):
        return sign * (level - sign * cost - entry) / risk

    last = min(j + HORIZON, len(cs) - 1)
    for t in range(j + 1, last + 1):
        c = cs[t]; h, l, cl = c["high"], c["low"], c["close"]
        best = max(best, h) if sign > 0 else min(best, l)
        if (l <= stop) if sign > 0 else (h >= stop):
            return realized + (1 - closed) * net(stop)
        if tp1 is not None and closed == 0.0:
            if (h >= tp1) if sign > 0 else (l <= tp1):
                realized += policy["tp1_frac"] * net(tp1); closed = policy["tp1_frac"]
                stop = max(stop, be) if sign > 0 else min(stop, be); be_done = True
        if (h >= target) if sign > 0 else (l <= target):
            return realized + (1 - closed) * net(target)
        if policy.get("be") and not be_done:
            if sign * (cl - close) / risk >= policy["be"]:
                stop = max(stop, be) if sign > 0 else min(stop, be); be_done = True
        if trail:
            ns = best - sign * trail * atr
            stop = max(stop, ns) if sign > 0 else min(stop, ns)
        if policy.get("struct") and t > j + 2:
            w = cs[max(0, t - 6):t]
            if sign > 0 and cl < min(x["low"] for x in w):
                return realized + (1 - closed) * net(cl)
            if sign < 0 and cl > max(x["high"] for x in w):
                return realized + (1 - closed) * net(cl)
    return realized + (1 - closed) * net(cs[last]["close"])


def wilson(k, n, z=1.96):
    if not n: return (0.0, 0.0)
    p = k / n; den = 1 + z * z / n
    c = (p + z * z / (2 * n)) / den
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return (max(0.0, c - h), min(1.0, c + h))


def boot(rs, n=2000):
    if len(rs) < 5: return (0.0, 0.0)
    means = [st.mean(random.choices(rs, k=len(rs))) for _ in range(n)]
    means.sort()
    return (means[int(0.025 * n)], means[int(0.975 * n) - 1])


def stats(rs):
    n = len(rs)
    if not n: return dict(n=0, wr=0, pf=0, exp=0, dd=0, net=0, ci=(0, 0), b=(0, 0))
    w = [r for r in rs if r > 0]; gw = sum(w); gl = abs(sum(r for r in rs if r <= 0))
    cum = peak = dd = 0.0
    for r in rs:
        cum += r; peak = max(peak, cum); dd = max(dd, peak - cum)
    return dict(n=n, wr=len(w) / n * 100, pf=(gw / gl if gl else float("inf")), exp=sum(rs) / n,
                dd=dd, net=sum(rs), ci=wilson(len(w), n), b=boot(rs))


# ---- filtres de price action, mêmes seuils que PriceAction.kt ----
def pin(c):
    r = c["high"] - c["low"]
    if r <= 0: return None
    b = abs(c["close"] - c["open"])
    lw = min(c["open"], c["close"]) - c["low"]; uw = c["high"] - max(c["open"], c["close"])
    if b > r / 3: return None
    if lw >= 0.6 * r: return "B"
    if uw >= 0.6 * r: return "S"
    return None


def rej(c):
    r = c["high"] - c["low"]
    if r <= 0: return None
    b = abs(c["close"] - c["open"])
    lw = min(c["open"], c["close"]) - c["low"]; uw = c["high"] - max(c["open"], c["close"])
    if lw >= 0.5 * r and lw >= 2 * b and uw <= 0.25 * r: return "B"
    if uw >= 0.5 * r and uw >= 2 * b and lw <= 0.25 * r: return "S"
    return None


def engulf(cs, j):
    if j < 1: return None
    p, c = cs[j - 1], cs[j]
    pb, cb = p["close"] > p["open"], c["close"] > c["open"]
    ph, pl = max(p["open"], p["close"]), min(p["open"], p["close"])
    if not pb and cb and c["close"] >= ph and c["open"] <= pl: return "B"
    if pb and not cb and c["close"] <= pl and c["open"] >= ph: return "S"
    return None


def fake(cs, j):
    if j < 4: return None
    w = cs[j - 3:j]; c = cs[j]
    ph = max(x["high"] for x in w); pl = min(x["low"] for x in w)
    if c["high"] > ph and c["close"] < ph: return "S"
    if c["low"] < pl and c["close"] > pl: return "B"
    return None


def session(epoch):
    h = datetime.fromtimestamp(epoch, ZoneInfo("America/New_York")).hour
    if 3 <= h < 8: return "LONDRES"
    if 8 <= h < 17: return "NEW YORK"
    return "ASIE"


EXITS = {
    "TP1R": {"tp": 1.0},
    "TP1.5R": {"tp": 1.5},
    "TP2R": {"tp": 2.0},
    "TRAIL1.0": {"tp": 6.0, "trail": 1.0},
    "TRAIL1.5": {"tp": 6.0, "trail": 1.5},
    "PARTIEL+TRAIL": {"tp": 3.0, "tp1": 1.0, "tp1_frac": 0.5, "trail": 1.0},
    "INVAL STRUCT": {"tp": 6.0, "struct": True},
}


def build(entry, confirm, atr_mult, label, settings):
    eng = Engine(entry, confirm, settings)
    sig = []
    for j in range(len(entry)):
        r = eng.evaluate(j)
        if r: sig.append((j, r[0], r[1], r[2]))
    return eng, sig


def table(title, rows, keyname="variante"):
    print("\n" + title)
    print("%-16s%5s%7s%6s%8s%7s%8s%8s  IC95 WR    bootstrap E[R]" %
          (keyname, "n", "WR%", "PF", "E[R]", "DD", "netR", "E[R]IC"))
    for name, m in rows:
        print("%-16s%5d%7.1f%6.2f%8.3f%7.1f%8.1f%8s  [%2.0f;%2.0f]  [%+.3f;%+.3f]" % (
            name, m["n"], m["wr"], m["pf"], m["exp"], m["dd"], m["net"],
            "%.2f" % m["pf"] if m["pf"] != float("inf") else "inf",
            m["ci"][0] * 100, m["ci"][1] * 100, m["b"][0], m["b"][1]))


def run_split(sig, entry, eng, atr_mult, lo, hi, policy, flt=None):
    rs = []
    for (j, d, score, atr) in sig:
        if not (lo <= j < hi): continue
        if flt and not flt(j, d): continue
        risk = atr_mult * atr
        rs.append(simulate(entry, j, d, risk, policy, atr))
    return rs


if __name__ == "__main__":
    import os
    path = "data/candles_m5_long.json" if os.path.exists("data/candles_m5_long.json") else "data/candles_m5.json"
    m5 = json.load(open(path))
    # M15 et H1 agrégés depuis le M5 long : alignement garanti, même période
    m15 = aggregate(m5, 900)
    h1 = aggregate(m5, 3600)
    days = (m5[-1]["epoch"] - m5[0]["epoch"]) / 86400
    print("XAUUSD : %d M5, %d M15 — %.1f jours | coûts spread %.2f + slippage %.2f" %
          (len(m5), len(m15), days, SPREAD, SLIP))
    s = Settings(spread=SPREAD, min_score=0)
    c1, c2 = int(len(m5) * 0.60), int(len(m5) * 0.80)
    for entry, confirm, mult, label in ((m5, m15, 1.2, "M5"), (m15, h1, 1.5, "M15")):
        eng, sig = build(entry, confirm, mult, label, s)
        n1, n2 = int(len(entry) * 0.60), int(len(entry) * 0.80)
        print("\n############ %s — %d signaux bruts" % (label, len(sig)))
        for seg, lo, hi in (("DEV", 0, n1), ("VALID", n1, n2), ("TEST", n2, len(entry))):
            rows = [(k, stats(run_split(sig, entry, eng, mult, lo, hi, p))) for k, p in EXITS.items()]
            table("-- %s : comparaison des sorties" % seg, rows)
            if seg != "TEST":
                continue
            # détail du test final, uniquement pour les deux meilleures sorties du DEV
        # filtres d'entrée (sur la sortie de référence TP1R et sur TRAIL1.0)
        def mk(kind):
            def f(j, d):
                c = entry[j]
                if kind == "pin": return pin(c) == d
                if kind == "rejet": return rej(c) == d
                if kind == "engulfing": return engulf(entry, j) == d
                if kind == "fausse cassure": return fake(entry, j) == d
                if kind == "pullback EMA21":
                    e = eng.e21[j]
                    return e is not None and ((d == "B" and c["low"] <= e <= c["high"]) or
                                              (d == "S" and c["low"] <= e <= c["high"]))
                if kind == "BOS/CHOCH":
                    w = entry[max(0, j - 10):j]
                    return (d == "B" and c["close"] > max(x["high"] for x in w)) or \
                           (d == "S" and c["close"] < min(x["low"] for x in w))
                return True
            return f
        for exname in ("TP1R", "TRAIL1.0"):
            rows = [("aucun filtre", stats(run_split(sig, entry, eng, mult, 0, n1, EXITS[exname])))]
            for kind in ("pin", "rejet", "engulfing", "fausse cassure", "pullback EMA21", "BOS/CHOCH"):
                rows.append((kind, stats(run_split(sig, entry, eng, mult, 0, n1, EXITS[exname], mk(kind)))))
            table("\n-- DEV : filtres d'entrée sur %s" % exname, rows, "filtre")
        # séparations BUY/SELL, session, score
        for exname in ("TP1R", "TRAIL1.0"):
            base = EXITS[exname]
            for seg, lo, hi in (("DEV", 0, n1), ("VALID", n1, n2), ("TEST", n2, len(entry))):
                rows = []
                for side in ("B", "S"):
                    rs = [simulate(entry, j, d, mult * atr, base, atr)
                          for (j, d, sc, atr) in sig if lo <= j < hi and d == side]
                    rows.append(("sens " + side, stats(rs)))
                for sess in ("ASIE", "LONDRES", "NEW YORK"):
                    rs = [simulate(entry, j, d, mult * atr, base, atr)
                          for (j, d, sc, atr) in sig if lo <= j < hi and session(entry[j]["epoch"]) == sess]
                    rows.append((sess, stats(rs)))
                for name, f in (("score <60", lambda s_: s_ < 60), ("score 60-74", lambda s_: 60 <= s_ < 75),
                                ("score >=75", lambda s_: s_ >= 75)):
                    rs = [simulate(entry, j, d, mult * atr, base, atr)
                          for (j, d, sc, atr) in sig if lo <= j < hi and f(sc)]
                    rows.append((name, stats(rs)))
                table("\n-- %s : %s par sens / session / score" % (seg, exname), rows, "groupe")
