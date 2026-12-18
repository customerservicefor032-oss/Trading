#!/usr/bin/env python3
"""LOT 10.6b — la stratégie v2.2.0 sur NZDUSD, USDJPY, EURUSD, AUDUSD (M5).

Moteur : engine_backtest.Engine (portage de SignalEngine.kt), réglages inchangés.
Entrées identiques pour tous les instruments et toutes les mesures.
Coûts : spread MESURÉ (ticks bid/ask réels, lot 10.6) + slippage 0,5 pip (hypothèse).
RiskGate : budget 50 x 1 % = 0,50 USD, lot minimum 0,01, risque = (stop + coûts) x contrat x lot.
Sortie : SL 1,2 x ATR, TP 1R (règles actuelles). Stop prioritaire si SL et TP dans la bougie.
"""
import json, math, statistics as st
from engine_backtest import Engine, Settings

CAPITAL, RISK_PCT, MIN_LOT = 50.0, 0.01, 0.01
BUDGET = CAPITAL * RISK_PCT
SLIP_PIPS = 0.5
SPECS = {  # taille de contrat MT5 (hypothèse, non publiée par l'API)
    "NZDUSD": 100000.0, "EURUSD": 100000.0, "AUDUSD": 100000.0, "USDJPY": 100000.0,
}
SPREADS = {"NZDUSD": 0.00009, "USDJPY": 0.011, "EURUSD": 0.00009, "AUDUSD": 0.00008}
PIP = {"NZDUSD": 0.0001, "EURUSD": 0.0001, "AUDUSD": 0.0001, "USDJPY": 0.01}


def aggregate(candles, bucket):
    out, cur = [], None
    for c in candles:
        key = c["epoch"] - c["epoch"] % bucket
        if cur is None or cur["epoch"] != key:
            cur = dict(epoch=key, open=c["open"], high=c["high"], low=c["low"], close=c["close"])
            out.append(cur)
        else:
            cur["high"] = max(cur["high"], c["high"])
            cur["low"] = min(cur["low"], c["low"])
            cur["close"] = c["close"]
    return out


def simulate(candles, j, direction, risk, spread, slip):
    """SL 1,2 ATR / TP 1R, coûts réels, stop prioritaire."""
    sign = 1.0 if direction == "B" else -1.0
    half = spread / 2.0
    close = candles[j]["close"]
    entry = close + sign * half
    cost = half + slip
    stop = close - sign * risk
    target = close + sign * risk
    last = min(j + 24, len(candles) - 1)
    for t in range(j + 1, last + 1):
        c = candles[t]
        if (c["low"] <= stop) if sign > 0 else (c["high"] >= stop):
            return sign * (stop - sign * cost - entry) / risk
        if (c["high"] >= target) if sign > 0 else (c["low"] <= target):
            return sign * (target - sign * cost - entry) / risk
    return sign * (candles[last]["close"] - sign * cost - entry) / risk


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
    gw, gl = sum(wins), abs(sum(r for r in rs if r <= 0))
    cum = peak = dd = 0.0
    for r in rs:
        cum += r
        peak = max(peak, cum)
        dd = max(dd, peak - cum)
    return dict(n=n, wr=len(wins) / n * 100, pf=(gw / gl if gl else float("inf")),
                exp=sum(rs) / n, dd=dd, net=sum(rs), ci=wilson(len(wins), n))


def study(name):
    m5 = json.load(open("data/m5_%s.json" % name))
    m15 = aggregate(m5, 900)
    spread, slip = SPREADS[name], SLIP_PIPS * PIP[name]
    settings = Settings(spread=spread, min_score=0)
    engine = Engine(m5, m15, settings)
    sig = []
    for j in range(len(m5)):
        res = engine.evaluate(j)
        if res:
            sig.append((j, res[0]))
    days = (m5[-1]["epoch"] - m5[0]["epoch"]) / 86400
    print("\n===== %s — %d bougies M5 (%.1f jours), %d signaux bruts" % (name, len(m5), days, len(sig)))
    cut1, cut2 = int(len(m5) * 0.60), int(len(m5) * 0.80)
    out = {}
    for split, lo, hi in (("DEV", 0, cut1), ("VALID", cut1, cut2), ("TEST", cut2, len(m5))):
        for side in ("B", "S", "TOUS"):
            rs, refused = [], 0
            for (j, d) in sig:
                if not (lo <= j < hi) or (side != "TOUS" and d != side):
                    continue
                risk = 1.2 * engine.atr[j]
                conv = m5[j]["close"] if name.endswith("JPY") else 1.0
                risk_usd = (risk + spread + slip) * SPECS[name] * MIN_LOT / conv
                if risk_usd > BUDGET + 1e-9:
                    refused += 1
                    continue
                rs.append(simulate(m5, j, d, risk, spread, slip))
            m = metrics(rs)
            out[(split, side)] = (m, refused)
            print("  %-6s %-4s signaux=%3d autorisés=%3d refusés=%3d WR=%5.1f%% PF=%5.2f "
                  "E[R]=%+.3f DD=%4.1f netR=%+6.1f IC95=[%.0f;%.0f]" % (
                      split, side, m["n"] + refused, m["n"], refused, m["wr"], m["pf"],
                      m["exp"], m["dd"], m["net"], m["ci"][0] * 100, m["ci"][1] * 100))
    return out


if __name__ == "__main__":
    print("Capital %.0f USD | risque 1 %% = %.2f USD | lot mini %.2f | SL 1,2 ATR | TP 1R" %
          (CAPITAL, BUDGET, MIN_LOT))
    print("Spreads MESURÉS (ticks réels) + slippage %.1f pip (hypothèse) ; contrats MT5 (hypothèse)" % SLIP_PIPS)
    all_out = {}
    for s in ("NZDUSD", "USDJPY", "EURUSD", "AUDUSD"):
        all_out[s] = {("%s|%s" % k): v for k, v in study(s).items()}
    json.dump(all_out,
              open("data/lot106b_results.json", "w"), indent=1, default=str)
    print("\nRésultats écrits dans data/lot106b_results.json")
