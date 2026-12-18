#!/usr/bin/env python3
"""Lot 8.6 — analyse du flux de ticks réel (bid/ask) et cohérence avec les bougies.

Ce que l'API publique permet et ne permet pas :
  * `ticks_history` ne renvoie que le **milieu** → pas de spread historique ;
  * le flux temps réel renvoie bid et ask → spread réel mesurable sur une fenêtre ;
  * aucune donnée MT5 n'est disponible ici et aucun identifiant n'est demandé.

Le script produit les statistiques de spread (global, par minute, par niveau d'ATR) et
compare les bougies M5 reconstruites depuis les ticks aux bougies M5 servies par l'API.
"""
import json
import math
import statistics as st
import sys

sys.path.insert(0, "/workspace/recovery/build/GoldSniperPro_Android_Source/tools/backtest")
from lot84_structure import new_york, session_of


def quantile(values, p):
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(p * len(ordered)))]


def load_ticks(path="/tmp/ticks_xauusd.json"):
    ticks = json.load(open(path))
    clean = [t for t in ticks if t.get("bid") and t.get("ask") and t["ask"] > t["bid"]]
    for t in clean:
        t["spread"] = t["ask"] - t["bid"]
        t["mid"] = (t["ask"] + t["bid"]) / 2.0
        t["latency"] = t["received"] - t["epoch"]
    return clean


def main():
    ticks = load_ticks()
    if len(ticks) < 100:
        print("échantillon trop court :", len(ticks))
        return
    spreads = [t["spread"] for t in ticks]
    span = ticks[-1]["epoch"] - ticks[0]["epoch"]
    print(f"## Échantillon\n")
    print(f"- Ticks valides : {len(ticks)}")
    print(f"- Fenêtre : {span} s ({span/60:.1f} min), du "
          f"{new_york(ticks[0]['epoch']):%d/%m %H:%M} au {new_york(ticks[-1]['epoch']):%H:%M} "
          f"heure de New York")
    print(f"- Session (heure de New York) : {session_of(ticks[0]['epoch'])}")
    print(f"- Débit : {len(ticks)/max(span,1):.2f} ticks/s\n")

    print("## Spread mesuré (USD)\n")
    print("| Statistique | Valeur |")
    print("|---|---|")
    for label, value in (("Médiane", st.median(spreads)), ("Moyenne", st.mean(spreads)),
                         ("Minimum", min(spreads)), ("P10", quantile(spreads, 0.10)),
                         ("P25", quantile(spreads, 0.25)), ("P75", quantile(spreads, 0.75)),
                         ("P90", quantile(spreads, 0.90)), ("P95", quantile(spreads, 0.95)),
                         ("Maximum", max(spreads))):
        print(f"| {label} | {value:.2f} |")
    for threshold in (0.60, 0.80, 0.92, 1.20):
        share = sum(1 for s in spreads if s > threshold) / len(spreads)
        print(f"| Part du temps au-dessus de {threshold:.2f} | {100*share:.1f} % |")

    latencies = [t["latency"] for t in ticks]
    floor = min(latencies)
    print(f"\n## Retard de réception\n")
    print(f"- Retard minimal observé : {floor:.2f} s (borne basse du décalage d'horloge)")
    print(f"- Retard médian au-dessus du minimum : {st.median(latencies) - floor:.2f} s")
    print(f"- P95 au-dessus du minimum : {quantile(latencies, 0.95) - floor:.2f} s")
    print("- L'horodatage serveur est à la seconde : cette mesure est une borne, pas une "
          "latence réseau exacte.")

    # ---------------------------------------------------- spread par minute
    by_minute = {}
    for t in ticks:
        key = new_york(t["epoch"]).strftime("%H:%M")
        by_minute.setdefault(key, []).append(t["spread"])
    print("\n## Spread par minute (heure de New York)\n")
    print("| Minute | Ticks | Spread médian | Spread max |")
    print("|---|---|---|---|")
    for key in sorted(by_minute)[:60]:
        values = by_minute[key]
        print(f"| {key} | {len(values)} | {st.median(values):.2f} | {max(values):.2f} |")

    # ------------------------------------------------------ spread par ATR
    import engine_backtest as eb
    m5 = json.load(open("/tmp/recent_m5.json"))
    atr_values = eb.atr(m5)
    atr_by_epoch = {c["epoch"]: atr_values[i] for i, c in enumerate(m5)}
    buckets = {}
    for t in ticks:
        bucket_epoch = t["epoch"] - (t["epoch"] % 300)
        atr = atr_by_epoch.get(bucket_epoch)
        if atr:
            buckets.setdefault(round(atr), []).append(t["spread"])
    if buckets:
        print("\n## Spread par niveau d'ATR M5\n")
        print("| ATR M5 arrondi (USD) | Ticks | Spread médian |")
        print("|---|---|---|")
        for atr in sorted(buckets):
            print(f"| {atr} | {len(buckets[atr])} | {st.median(buckets[atr]):.2f} |")

    # ------------------------------------ bougies reconstruites vs API
    print("\n## Bougies M5 : ticks reconstruits contre bougies de l'API\n")
    groups = {}
    for t in ticks:
        groups.setdefault(t["epoch"] - (t["epoch"] % 300), []).append(t["mid"])
    api = {c["epoch"]: c for c in m5}
    rows = []
    for epoch in sorted(groups):
        if epoch not in api:
            continue
        mids = groups[epoch]
        candle = api[epoch]
        rows.append((epoch, candle, min(mids), max(mids), mids[-1], len(mids)))
    if rows:
        print("| Bougie (NY) | Ticks | Clôture API | Clôture ticks | Écart | High API | High ticks | Low API | Low ticks |")
        print("|---|---|---|---|---|---|---|---|---|")
        for epoch, candle, low, high, last, count in rows:
            print(f"| {new_york(epoch):%H:%M} | {count} | {candle['close']:.2f} | {last:.2f} | "
                  f"{last - candle['close']:+.2f} | {candle['high']:.2f} | {high:.2f} | "
                  f"{candle['low']:.2f} | {low:.2f} |")
        close_gap = [abs(last - candle["close"]) for _, candle, _, _, last, _ in rows]
        print(f"\n- Écart absolu moyen des clôtures : {st.mean(close_gap):.3f} USD")
        print(f"- Écart maximal : {max(close_gap):.3f} USD")
        print("- Les deux flux publient le **milieu** ; l'écart vient de la fenêtre partielle "
              "(la première et la dernière bougie sont incomplètes).")
    print("\n- Aucune comparaison avec Deriv MT5 n'est possible ici : aucune donnée MT5 réelle "
          "n'est disponible et aucun identifiant n'est demandé. Je ne peux donc pas affirmer "
          "que les deux flux sont identiques.")


if __name__ == "__main__":
    main()
