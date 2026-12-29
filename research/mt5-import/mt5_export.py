#!/usr/bin/env python3
"""
Export MT5 → CSV + spécifications du symbole.

À exécuter sur un Windows où MetaTrader 5 est installé et connecté
(le paquet MetaTrader5 ne fonctionne pas sur Android ni sur Linux/macOS).

    pip install MetaTrader5 pandas
    python mt5_export.py --symbol XAUUSD --start 2021-01-01

Produit dans ./export_mt5/ :
    XAUUSD_M5.csv, XAUUSD_M15.csv, XAUUSD_H1.csv, XAUUSD_H4.csv
    XAUUSD_specs.json
    XAUUSD_account.json

Les horodatages sont en UTC (mt5.copy_rates_range renvoie des timestamps UTC),
ce qui évite toute ambiguïté de fuseau. Le CSV exporté à la main depuis MT5,
lui, est en heure serveur — voir le README.
"""

import argparse
import json
import os
from datetime import datetime, timezone

import pandas as pd

try:
    import MetaTrader5 as mt5
except ImportError:
    raise SystemExit(
        "Le paquet MetaTrader5 est absent.\n"
        "  pip install MetaTrader5 pandas\n"
        "Il ne fonctionne que sous Windows, avec le terminal MT5 installé."
    )

TIMEFRAMES = {
    "M5": mt5.TIMEFRAME_M5,
    "M15": mt5.TIMEFRAME_M15,
    "H1": mt5.TIMEFRAME_H1,
    "H4": mt5.TIMEFRAME_H4,
}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--symbol", default="XAUUSD")
    parser.add_argument("--start", default="2021-01-01")
    parser.add_argument("--end", default=None, help="défaut : maintenant")
    parser.add_argument("--out", default="export_mt5")
    args = parser.parse_args()

    if not mt5.initialize():
        raise SystemExit(f"Connexion MT5 impossible : {mt5.last_error()}")

    os.makedirs(args.out, exist_ok=True)

    if not mt5.symbol_select(args.symbol, True):
        raise SystemExit(
            f"Symbole {args.symbol} introuvable ou non sélectionné dans l'Observateur du marché."
        )

    date_from = datetime.fromisoformat(args.start).replace(tzinfo=timezone.utc)
    date_to = (
        datetime.fromisoformat(args.end).replace(tzinfo=timezone.utc)
        if args.end
        else datetime.now(timezone.utc)
    )

    # Spécifications du symbole
    info = mt5.symbol_info(args.symbol)
    if info is None:
        raise SystemExit(f"symbol_info vide pour {args.symbol}")
    specs = {
        "symbol": args.symbol,
        "broker": mt5.terminal_info().company,
        "server": mt5.account_info().server,
        "releve_le": datetime.now(timezone.utc).isoformat(),
        "contract_size_oz": info.trade_contract_size,
        "volume_min_lots": info.volume_min,
        "volume_max_lots": info.volume_max,
        "volume_step_lots": info.volume_step,
        "digits": info.digits,
        "point": info.point,
        "tick_size": info.trade_tick_size,
        "tick_value_usd": info.trade_tick_value,
        "spread_typique_points": info.spread,
        "commission_aller_retour_usd_par_lot": None,  # non exposé par MT5
        "swap_long": info.swap_long,
        "swap_short": info.swap_short,
        "marge_initiale_pct": info.margin_initial,
        "devise_du_compte": info.currency_profit,
        "stop_level_points": info.trade_stops_level,
        "freeze_level_points": info.trade_freeze_level,
        "levier": mt5.account_info().leverage,
    }
    with open(os.path.join(args.out, f"{args.symbol}_specs.json"), "w", encoding="utf-8") as fh:
        json.dump(specs, fh, indent=2, ensure_ascii=False)

    account = mt5.account_info()._asdict()
    account.pop("password", None)
    with open(os.path.join(args.out, f"{args.symbol}_account.json"), "w", encoding="utf-8") as fh:
        json.dump(account, fh, indent=2, ensure_ascii=False, default=str)

    print(f"{'timeframe':<10} {'bougies':>9}  {'debut':<20} {'fin':<20}")
    for name, mt5_tf in TIMEFRAMES.items():
        rates = mt5.copy_rates_range(args.symbol, mt5_tf, date_from, date_to)
        if rates is None or len(rates) == 0:
            print(f"{name:<10} {'0':>9}  aucune donnée — vérifiez l'historique téléchargé dans MT5")
            continue

        frame = pd.DataFrame(rates)
        frame["time"] = pd.to_datetime(frame["time"], unit="s", utc=True)
        frame = frame[["time", "open", "high", "low", "close", "tick_volume", "real_volume", "spread"]]
        frame = frame.rename(columns={"time": "datetime_utc"})

        path = os.path.join(args.out, f"{args.symbol}_{name}.csv")
        frame.to_csv(path, index=False)

        print(
            f"{name:<10} {len(frame):>9}  "
            f"{frame['datetime_utc'].iloc[0].isoformat():<20} "
            f"{frame['datetime_utc'].iloc[-1].isoformat():<20}"
        )

    mt5.shutdown()
    print(f"\nFichiers écrits dans {os.path.abspath(args.out)}")
    print("Horodatages en UTC. Transférez ce dossier sur la machine qui fait tourner l'import.")


if __name__ == "__main__":
    main()
