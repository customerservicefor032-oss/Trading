#!/usr/bin/env python3
"""Télécharge l'historique public Deriv (XAUUSD) pour le banc de mesure.

Aucune authentification : endpoint public, données de marché uniquement.
`ticks_history` renvoie au plus ~1341 bougies par appel ; la pagination par `end`
permet d'accumuler plusieurs mois.

    python3 fetch_history.py --granularity 300 --pages 12 --out candles_m5.json
"""
import argparse
import json
import time

import websocket

URL = "wss://api.derivws.com/trading/v1/options/ws/public"
SYMBOL = "frxXAUUSD"


def fetch(granularity, end=None, count=5000, timeout=45, symbol=None):
    ws = websocket.create_connection(URL, timeout=timeout)
    try:
        request = {
            "ticks_history": symbol or SYMBOL,
            "granularity": granularity,
            "style": "candles",
            "count": count,
            "end": end if end is not None else "latest",
        }
        ws.send(json.dumps(request))
        deadline = time.time() + timeout
        while time.time() < deadline:
            message = json.loads(ws.recv())
            if "candles" in message:
                return message["candles"]
            if message.get("error"):
                raise RuntimeError(message["error"])
        raise RuntimeError("timeout")
    finally:
        ws.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--granularity", type=int, default=300)
    ap.add_argument("--pages", type=int, default=12)
    ap.add_argument("--out", required=True)
    ap.add_argument("--symbol", default=None)
    args = ap.parse_args()

    candles = {}
    end = None
    for page in range(args.pages):
        batch = fetch(args.granularity, end=end, symbol=args.symbol)
        if not batch:
            break
        for candle in batch:
            candles[candle["epoch"]] = candle
        end = batch[0]["epoch"] - args.granularity
        print(f"page {page + 1}: {len(batch)} bougies", flush=True)
        time.sleep(0.6)

    ordered = [candles[epoch] for epoch in sorted(candles)]
    json.dump(ordered, open(args.out, "w"))
    days = (ordered[-1]["epoch"] - ordered[0]["epoch"]) / 86400
    print(f"{len(ordered)} bougies ({days:.1f} jours) -> {args.out}")


if __name__ == "__main__":
    main()
