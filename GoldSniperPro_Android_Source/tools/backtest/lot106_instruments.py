#!/usr/bin/env python3
"""LOT 10.6 — quels instruments Deriv publics permettent un risque <= 0,50 USD ?

Ne suppose AUCUNE spécification : tout ce qui vient de l'API est étiqueté « API ».
Les tailles de contrat MT5 (100 000 unités forex, 100 onces or) ne sont PAS publiées par
l'API publique : elles sont donc traitées comme une hypothèse à confirmer dans MT5, et le
script calcule aussi la taille de contrat MAXIMALE compatible avec le budget.
"""
import json, statistics as st, time, websocket

URL = "wss://api.derivws.com/trading/v1/options/ws/public"
BUDGET = 0.50          # 50 USD x 1 %
MIN_LOT = 0.01         # hypothèse MT5 standard, à confirmer
SLIPPAGE_PIPS = 0.5    # hypothèse : 0,5 pip
CANDIDATES = ["frxEURUSD", "frxGBPUSD", "frxUSDJPY", "frxAUDUSD", "frxUSDCAD",
              "frxUSDCHF", "frxNZDUSD", "frxEURJPY", "frxGBPJPY", "frxXAUUSD",
              "frxXAGUSD"]


def call(payload, keys, timeout=30):
    ws = websocket.create_connection(URL, timeout=timeout)
    try:
        ws.send(json.dumps(payload))
        deadline = time.time() + timeout
        while time.time() < deadline:
            msg = json.loads(ws.recv())
            if msg.get("error"):
                raise RuntimeError(msg["error"])
            if any(k in msg for k in keys):
                return msg
        raise RuntimeError("timeout")
    finally:
        ws.close()


def symbols():
    msg = call({"active_symbols": "brief"}, ["active_symbols"])
    return {s["underlying_symbol"]: s for s in msg["active_symbols"]}


def candles(symbol, granularity, count=5000):
    msg = call({"ticks_history": symbol, "granularity": granularity,
                "style": "candles", "count": count, "end": "latest"}, ["candles"])
    return msg["candles"]


def spread_ticks(symbol, seconds=12):
    ws = websocket.create_connection(URL, timeout=20)
    try:
        ws.send(json.dumps({"ticks": symbol, "subscribe": 1}))
        spreads, deadline = [], time.time() + seconds
        while time.time() < deadline:
            msg = json.loads(ws.recv())
            t = msg.get("tick")
            if t and t.get("bid") and t.get("ask"):
                spreads.append(t["ask"] - t["bid"])
        return spreads
    finally:
        ws.close()


def atr(candles_, period=14):
    trs = []
    for i in range(1, len(candles_)):
        c, p = candles_[i], candles_[i - 1]
        trs.append(max(c["high"] - c["low"], abs(c["high"] - p["close"]),
                       abs(c["low"] - p["close"])))
    if len(trs) < period:
        return None
    return st.mean(trs[-2000:])


def aggregate(candles_, bucket):
    out, cur = [], None
    for c in candles_:
        key = c["epoch"] - c["epoch"] % bucket
        if cur is None or cur["epoch"] != key:
            cur = dict(epoch=key, open=c["open"], high=c["high"], low=c["low"], close=c["close"])
            out.append(cur)
        else:
            cur["high"] = max(cur["high"], c["high"])
            cur["low"] = min(cur["low"], c["low"])
            cur["close"] = c["close"]
    return out


def main():
    syms = symbols()
    print("API : %d symboles actifs" % len(syms))
    print("%-11s %-26s %-8s %6s %9s %9s %9s %9s" %
          ("symbole", "nom", "pip (API)", "spread", "ATR M5", "ATR M15", "risque/0.01", "cap.min"))
    rows = []
    for s in CANDIDATES:
        info = syms.get(s)
        if not info:
            print("%-11s absent de active_symbols" % s)
            continue
        pip = info.get("pip", 0.0)
        try:
            m5 = candles(s, 300)
            m15 = aggregate(m5, 900)
        except Exception as exc:  # pas d'historique public : on le dit
            print("%-11s %-26s historique indisponible (%s)" % (s, info.get("display_name", ""), exc))
            continue
        try:
            sp = spread_ticks(s)
            spread = st.median(sp) if sp else None
        except Exception:
            spread = None
        a5, a15 = atr(m5), atr(m15)
        # Coût aller-retour en prix : spread mesuré (ou 1 pip par défaut, signalé)
        cost = (spread if spread else pip) + SLIPPAGE_PIPS * pip
        risk5 = (1.2 * a5 + cost) if a5 else None
        risk15 = (1.5 * a15 + cost) if a15 else None
        # Taille de contrat MAXIMALE compatible avec 0,50 USD au lot mini
        contract_max = BUDGET / (risk5 * MIN_LOT) if risk5 else None
        # Risque avec l'hypothèse MT5 : forex 100 000, or 100 oz, argent 5 000 oz
        mt5 = 100000.0 if s not in ("frxXAUUSD", "frxXAGUSD") else (100.0 if s == "frxXAUUSD" else 5000.0)
        risk_mt5 = risk5 * mt5 * MIN_LOT if risk5 else None
        cap_min = risk_mt5 * 100 if risk_mt5 else None   # capital pour que 1 % couvre ce risque
        rows.append((s, info.get("display_name", ""), pip, spread, a5, a15, risk_mt5, cap_min, contract_max))
        print("%-11s %-26s %-8.5f %6s %9.5f %9.5f %9s %9s" % (
            s, info.get("display_name", ""), pip,
            ("%.5f" % spread) if spread else "n/d",
            a5 or 0, a15 or 0,
            ("%.2f" % risk_mt5) if risk_mt5 else "n/d",
            ("%.0f" % cap_min) if cap_min else "n/d"))
    print("\nHypothèse MT5 utilisée pour 'risque/0.01' : forex 100 000 unités, or 100 oz, argent 5 000 oz.")
    print("'cap.min' = capital nécessaire pour que 1 %% couvre le risque du lot minimum.")
    json.dump([dict(symbol=r[0], name=r[1], pip=r[2], spread=r[3], atr_m5=r[4],
                    atr_m15=r[5], risk_min_lot=r[6], capital_min=r[7],
                    contract_max_050=r[8]) for r in rows],
              open("data/lot106_instruments.json", "w"), indent=1)
    print("\nRésultats écrits dans data/lot106_instruments.json")


if __name__ == "__main__":
    main()
