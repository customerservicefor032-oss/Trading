#!/usr/bin/env python3
"""LOT 13 — audit d'exécution GOLD : ce qui est mesurable, ce qui reste inconnu.

Aucune spécification n'est supposée. Le script produit :
 1. le spread réel observé (distribution) ;
 2. la précision de cotation observée ;
 3. la distribution des distances de stop réellement observées sur 317 jours ;
 4. la table de risque paramétrée par les inconnues (contract_size x min_volume).
"""
import json, statistics as st, time, websocket

URL = "wss://api.derivws.com/trading/v1/options/ws/public"


def ticks(seconds=75):
    ws = websocket.create_connection(URL, timeout=30)
    try:
        ws.send(json.dumps({"ticks": "frxXAUUSD", "subscribe": 1}))
        out, dl = [], time.time() + seconds
        while time.time() < dl:
            m = json.loads(ws.recv())
            t = m.get("tick")
            if t and t.get("bid") and t.get("ask"):
                out.append((t["bid"], t["ask"], t["quote"]))
        return out
    finally:
        ws.close()


def pct(xs, q):
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(q * len(xs)))]


def main():
    # 1. spread réel
    ts = ticks()
    sp = [a - b for b, a, _ in ts]
    print("=== 1. SPREAD RÉEL OBSERVÉ (frxXAUUSD, %d ticks sur 75 s) ===" % len(ts))
    print("  p10=%.2f  médiane=%.2f  p90=%.2f  max=%.2f USD/oz" %
          (pct(sp, .10), st.median(sp), pct(sp, .90), max(sp)))
    # 2. précision de cotation observée
    dec = max(len(("%.10f" % q).rstrip("0").split(".")[1]) for _, _, q in ts)
    print("\n=== 2. PRÉCISION DE COTATION OBSERVÉE ===")
    print("  %d décimales sur les ticks publics (observation, pas une spec MT5)" % dec)
    print("  -> tick size MT5 : INCONNU (non publié par l'API)")

    # 3. distances de stop observées
    m5 = json.load(open("data/candles_m5_long.json"))
    trs = []
    for i in range(1, len(m5)):
        c, p = m5[i], m5[i - 1]
        trs.append(max(c["high"] - c["low"], abs(c["high"] - p["close"]), abs(c["low"] - p["close"])))
    atr = [st.mean(trs[max(0, i - 14):i]) for i in range(15, len(trs))]
    sl_atr = [1.2 * a for a in atr]
    struct = []
    for j in range(20, len(m5)):
        c = m5[j]; w = m5[j - 20:j]
        d = min(c["close"] - min(x["low"] for x in w), max(x["high"] for x in w) - c["close"])
        k = min(len(atr) - 1, j - 15)
        struct.append(max(1.2 * atr[k], d + 0.1 * atr[k]))
    print("\n=== 3. DISTANCES DE STOP RÉELLEMENT OBSERVÉES (317 jours, %d bougies) ===" % len(m5))
    for name, xs in (("1,2 x ATR", sl_atr), ("max(ATR ; structure)", struct)):
        print("  %-22s p10=%.2f  médiane=%.2f  p90=%.2f  max=%.2f USD/oz" %
              (name, pct(xs, .10), st.median(xs), pct(xs, .90), max(xs)))

    # 4. table paramétrée : produit contract_size x min_volume requis
    print("\n=== 4. CE QUE LE BUDGET IMPOSE (aucune spec supposée) ===")
    print("  budget = 50 USD x 1 % = 0.50 USD ; risque = (stop + coûts) x contract_size x min_volume")
    for label, sl in (("stop médian ATR", st.median(sl_atr)),
                      ("stop médian structurel", st.median(struct)),
                      ("stop p10 ATR (plus serré)", pct(sl_atr, .10))):
        for cost in (0.25, 0.50):
            total = sl + cost
            prod = 0.50 / total
            print("  %-26s + coûts %.2f -> produit contract_size x min_volume <= %.5f" %
                  (label, cost, prod))
            print("      avec min_volume=0.01 : contract_size <= %.2f oz | "
                  "avec contract_size=100 oz : min_volume <= %.5f lot" %
                  (prod / 0.01, prod / 100.0))
    # capital nécessaire sous hypothèse standard (affiché comme hypothèse)
    print("\n=== 5. CAPITAL NÉCESSAIRE — hypothèse standard 100 oz x 0.01 lot (NON vérifiée) ===")
    for label, sl in (("p10 ATR", pct(sl_atr, .10)), ("médiane ATR", st.median(sl_atr)),
                      ("p90 ATR", pct(sl_atr, .90)), ("médiane structure", st.median(struct))):
        risk = (sl + 0.25) * 100 * 0.01
        print("  %-18s risque au lot mini %.2f USD -> capital 0.5%%: %5.0f | 1%%: %5.0f | 2%%: %5.0f USD" %
              (label, risk, risk / 0.005, risk / 0.01, risk / 0.02))
    # 6. sensibilité spread/slippage
    print("\n=== 6. SENSIBILITÉ AU SPREAD ET AU SLIPPAGE (stop médian ATR, 100 oz x 0.01) ===")
    base = st.median(sl_atr)
    print("  %-12s" % "spread\\slip" + "".join("%10s" % ("%.2f" % s) for s in (0.0, 0.05, 0.10, 0.20, 0.30)))
    for sprd in (0.10, 0.20, 0.50, 1.00, 1.50):
        row = "  %-12.2f" % sprd
        for slip in (0.0, 0.05, 0.10, 0.20, 0.30):
            row += "%10.2f" % ((base + sprd + slip) * 100 * 0.01)
        print(row)
    print("  (valeurs = risque USD au lot minimum ; budget = 0.50 USD)")


if __name__ == "__main__":
    main()
