#!/usr/bin/env python3
"""Enregistre les ticks publics Deriv (bid/ask) pendant N secondes.

`ticks_history` ne publie **que le milieu** : le spread historique n'est pas disponible via
l'API publique. Le flux temps réel, lui, contient bid et ask. Ce script mesure donc le spread
réel sur une fenêtre, avec l'heure locale de réception pour estimer le retard.

    python3 fetch_ticks_live.py --seconds 1800 --out /tmp/ticks_xauusd.json
"""
import argparse
import json
import time

import websocket

URL = "wss://api.derivws.com/trading/v1/options/ws/public"
SYMBOL = "frxXAUUSD"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seconds", type=int, default=1800)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    ws = websocket.create_connection(URL, timeout=60)
    ws.send(json.dumps({"ticks": SYMBOL, "subscribe": 1}))
    samples = []
    start = time.time()
    while time.time() - start < args.seconds:
        try:
            message = json.loads(ws.recv())
        except Exception:
            continue
        tick = message.get("tick")
        if not tick:
            continue
        samples.append({
            "epoch": tick["epoch"],
            "bid": tick.get("bid"),
            "ask": tick.get("ask"),
            "quote": tick.get("quote"),
            "received": time.time(),
        })
        if len(samples) % 25 == 0:
            with open(args.out, "w", encoding="utf-8") as handle:
                json.dump(samples, handle)
                print(f"{len(samples)} ticks", flush=True)
    ws.close()
    with open(args.out, "w", encoding="utf-8") as handle:
        json.dump(samples, handle)
    print(f"{len(samples)} ticks sur {args.seconds} s -> {args.out}")


if __name__ == "__main__":
    main()
