#!/usr/bin/env python3
"""Export des données MT5 Deriv (indices synthétiques) — à exécuter PAR L'UTILISATEUR.

Ne demande et n'enregistre AUCUN identifiant : le script se connecte au terminal MT5
déjà ouvert et déjà connecté sur la machine.

Sortie : <projet>/export_mt5/  (voir --out pour changer)
  specs.csv              spécifications contractuelles + décalage horaire serveurmesuré
  <SYM>_<TF>.csv         barres M1/M5/M15/H1 (entête # source=MT5_REAL)
  ticks_<SYM>.csv        ticks bid/ask
  quality_report.csv     rapport qualité par fichier (lignes, doublons, trous, invalides)
  export_log.txt         journal complet de l'exécution
"""

from __future__ import annotations

import argparse
import csv
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterable, Sequence

TIMEFRAMES = {"M1": 1, "M5": 5, "M15": 15, "H1": 60}   # minutes
TF_CONST_NAME = {"M1": "TIMEFRAME_M1", "M5": "TIMEFRAME_M5", "M15": "TIMEFRAME_M15", "H1": "TIMEFRAME_H1"}
TF_SECONDS = {k: v * 60 for k, v in TIMEFRAMES.items()}

DISPLAY_NAMES = [
    "Boom 1000 Index", "Crash 1000 Index", "Boom 500 Index", "Crash 500 Index",
    "Volatility 10 Index", "Volatility 25 Index", "Volatility 50 Index",
    "Volatility 75 Index", "Volatility 100 Index", "Step Index",
]

PROVENANCE = "MT5_REAL"

# ---------------------------------------------------------------- utilitaires

def configure_stdout() -> None:
    """Évite UnicodeEncodeError sur console Windows en cp1252."""
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
    except Exception:
        pass


def log(lines: list[str], message: str) -> None:
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%SZ")
    line = f"[{stamp}] {message}"
    print(line)
    lines.append(line)


def require_mt5() -> Any:
    """Import retardé : le module reste importable et testable sans MT5 installé."""
    try:
        import MetaTrader5 as mt5  # noqa: PLC0415
    except ImportError as exc:  # pragma: no cover - dépend de la machine
        raise SystemExit(
            "Le paquet MetaTrader5 est absent.\n"
            "  PowerShell : py -m pip install -r tools/mt5/requirements.txt\n"
            "  (sous Windows uniquement : le paquet n'existe pas sous Linux/macOS)"
        ) from exc
    return mt5


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Export MT5 des indices Deriv.")
    parser.add_argument("--out", default=None, help="dossier de sortie (défaut: <projet>/export_mt5)")
    parser.add_argument("--months", type=int, default=18, help="profondeur des barres en mois")
    parser.add_argument("--tick-days", type=int, default=14, help="profondeur des ticks en jours")
    parser.add_argument("--symbols", nargs="*", default=None, help="sous-ensemble de noms affichés")
    parser.add_argument("--no-resume", action="store_true", help="réécrit les fichiers existants")
    parser.add_argument("--no-ticks", action="store_true", help="ignore l'export des ticks")
    return parser.parse_args(argv)


def resolve_out_dir(explicit: str | None) -> Path:
    """<projet>/export_mt5 : projet = dossier contenant tools/ (donc la racine du dépôt)."""
    if explicit:
        return Path(explicit).expanduser().resolve()
    return Path(__file__).resolve().parent.parent.parent / "export_mt5"


# ---------------------------------------------------------------- qualité

def quality_stats(rows: Iterable[dict[str, str]], timeframe_seconds: int | None) -> dict[str, Any]:
    """Statistiques d'un fichier déjà écrit. Aucune donnée n'est inventée ni complétée."""
    stamps: list[int] = []
    duplicates = 0
    invalid = 0
    seen: set[int] = set()
    for row in rows:
        raw = row.get("epoch") or row.get("time") or ""
        try:
            ts = int(float(raw))
        except (TypeError, ValueError):
            invalid += 1
            continue
        if ts <= 0:
            invalid += 1
            continue
        if ts in seen:
            duplicates += 1
            continue
        seen.add(ts)
        stamps.append(ts)
    gaps = 0
    if timeframe_seconds and len(stamps) > 1:
        ordered = sorted(stamps)
        expected = (ordered[-1] - ordered[0]) // timeframe_seconds + 1
        gaps = max(0, expected - len(ordered))
    return {
        "rows": len(stamps),
        "duplicates": duplicates,
        "invalid": invalid,
        "gaps": gaps,
        "monotonic": all(b > a for a, b in zip(stamps, stamps[1:])),
        "first_epoch": min(stamps) if stamps else "",
        "last_epoch": max(stamps) if stamps else "",
    }


def write_csv_atomic(path: Path, header: list[str], rows: Iterable[list[Any]], comment: str | None = None) -> int:
    """Écrit dans .tmp puis renomme : une interruption ne laisse jamais un fichier tronqué."""
    tmp = path.with_suffix(path.suffix + ".tmp")
    count = 0
    with tmp.open("w", newline="", encoding="utf-8") as handle:
        if comment:
            handle.write(f"# {comment}\n")
        writer = csv.writer(handle)
        writer.writerow(header)
        for row in rows:
            writer.writerow(row)
            count += 1
    os.replace(tmp, path)
    return count


def read_csv_rows(path: Path) -> list[dict[str, str]]:
    with path.open("r", newline="", encoding="utf-8") as handle:
        lines = [ln for ln in handle if not ln.startswith("#")]
    return list(csv.DictReader(lines))


def is_complete(path: Path) -> bool:
    """Reprise après interruption : fichier présent, lisible, au moins 2 lignes de données."""
    if not path.exists() or path.stat().st_size == 0:
        return False
    try:
        return len(read_csv_rows(path)) >= 2
    except Exception:
        return False


# ---------------------------------------------------------------- MT5

def connect(mt5: Any) -> tuple[bool, str]:
    """Se connecte au terminal DÉJÀ ouvert. Aucun chemin, aucun identifiant demandé."""
    if not mt5.initialize():
        return False, f"initialize() a échoué : {mt5.last_error()}"
    info = mt5.terminal_info()
    if info is None:
        return False, f"terminal_info() indisponible : {mt5.last_error()}"
    if not info.connected:
        return False, "le terminal est ouvert mais NON connecté au serveur Deriv"
    return True, f"terminal connecté ({info.company}) — chemin : {info.path}"


def resolve_symbols(mt5: Any, wanted: Sequence[str]) -> tuple[dict[str, str], list[str]]:
    """Résout le nom technique exact. Aucune supposition : correspondance stricte ou rien."""
    found: dict[str, str] = {}
    missing: list[str] = []
    all_symbols = mt5.symbols_get() or []
    by_description = {}
    for sym in all_symbols:
        key = (sym.description or "").strip().lower()
        if key:
            by_description.setdefault(key, sym.name)
    for display in wanted:
        if mt5.symbol_info(display) is not None:
            tech = display
        else:
            tech = by_description.get(display.strip().lower(), "")
        if not tech:
            missing.append(display)
            continue
        if not mt5.symbol_select(tech, True):
            missing.append(display)
            continue
        found[display] = tech
    return found, missing


def detect_server_offset_hours(mt5: Any, symbol: str) -> float | None:
    """Décalage horaire du serveur MT5, mesuré et non supposé."""
    tick = mt5.symbol_info_tick(symbol)
    if tick is None or not tick.time:
        return None
    return round((tick.time - time.time()) / 3600.0, 2)


def write_specs(mt5: Any, symbols: dict[str, str], offset_hours: float | None, out: Path, lines: list[str]) -> Path:
    path = out / "specs.csv"
    header = [
        "display_name", "technical_symbol", "path", "currency_profit", "currency_margin",
        "contract_size", "volume_min", "volume_step", "volume_max",
        "tick_size", "tick_value", "stops_level_points", "digits",
        "spread_current_points", "spread_float", "server_offset_hours_measured",
        "source", "exported_at_utc",
    ]
    rows: list[list[Any]] = []
    exported = datetime.now(timezone.utc).isoformat(timespec="seconds")
    for display, tech in symbols.items():
        info = mt5.symbol_info(tech)
        if info is None:
            log(lines, f"specs: {tech} introuvable au moment de l'écriture")
            continue
        rows.append([
            display, tech, info.path, info.currency_profit, info.currency_margin,
            info.trade_contract_size, info.volume_min, info.volume_step, info.volume_max,
            info.trade_tick_size, info.trade_tick_value, info.trade_stops_level, info.digits,
            info.spread, int(bool(info.spread_float)), offset_hours,
            PROVENANCE, exported,
        ])
    write_csv_atomic(path, header, rows, comment=f"source={PROVENANCE} exported_at={exported}")
    log(lines, f"specs.csv : {len(rows)} instruments")
    return path


def fetch_bars(mt5: Any, tech: str, tf_name: str, months: int, lines: list[str]) -> list[Any]:
    """Récupère par fenêtres mensuelles : les grandes plages échouent ou reviennent partielles."""
    tf = getattr(mt5, TF_CONST_NAME[tf_name])
    now = datetime.now(timezone.utc)
    start = now - timedelta(days=int(months * 30.5))
    collected: dict[int, Any] = {}
    cursor = start
    while cursor < now:
        chunk_end = min(cursor + timedelta(days=31), now)
        rates = mt5.copy_rates_range(tech, tf, cursor, chunk_end)
        if rates is None:
            log(lines, f"  {tech} {tf_name}: fenêtre {cursor.date()} -> {chunk_end.date()} : {mt5.last_error()}")
        else:
            for rate in rates:
                collected[int(rate["time"])] = rate
        cursor = chunk_end
    return [collected[k] for k in sorted(collected)]


def write_bars(mt5: Any, tech: str, tf_name: str, months: int, out: Path, lines: list[str], resume: bool) -> Path | None:
    path = out / f"{tech}_{tf_name}.csv"
    if resume and is_complete(path):
        log(lines, f"  {tech} {tf_name}: déjà présent, conservé (--no-resume pour refaire)")
        return path
    rates = fetch_bars(mt5, tech, tf_name, months, lines)
    if not rates:
        log(lines, f"  {tech} {tf_name}: AUCUNE barre — fichier non écrit")
        return None
    exported = datetime.now(timezone.utc).isoformat(timespec="seconds")
    count = write_csv_atomic(
        path,
        ["epoch", "open", "high", "low", "close", "volume", "spread"],
        ([int(r["time"]), r["open"], r["high"], r["low"], r["close"], int(r["tick_volume"]), int(r["spread"])] for r in rates),
        comment=f"source={PROVENANCE} symbol={tech} timeframe={tf_name} exported_at={exported}",
    )
    log(lines, f"  {tech} {tf_name}: {count} barres")
    return path


def write_ticks(mt5: Any, tech: str, days: int, out: Path, lines: list[str], resume: bool) -> Path | None:
    path = out / f"ticks_{tech}.csv"
    if resume and is_complete(path):
        log(lines, f"  {tech} ticks: déjà présent, conservé")
        return path
    now = datetime.now(timezone.utc)
    start = now - timedelta(days=days)
    ticks = mt5.copy_ticks_range(tech, start, now, mt5.COPY_TICKS_ALL)
    if ticks is None or len(ticks) == 0:
        log(lines, f"  {tech} ticks: aucun tick ({mt5.last_error()}) — fichier non écrit")
        return None
    exported = datetime.now(timezone.utc).isoformat(timespec="seconds")
    count = write_csv_atomic(
        path, ["epoch", "bid", "ask"],
        ([int(t["time"]), t["bid"], t["ask"]] for t in ticks),
        comment=f"source={PROVENANCE} symbol={tech} kind=ticks exported_at={exported}",
    )
    log(lines, f"  {tech} ticks: {count} lignes")
    return path


def write_quality_report(files: list[tuple[Path, str | None]], out: Path, lines: list[str]) -> Path:
    path = out / "quality_report.csv"
    header = ["file", "symbol", "timeframe", "source", "rows", "duplicates", "invalid", "gaps", "monotonic", "first_epoch", "last_epoch", "verdict"]
    rows: list[list[Any]] = []
    for file_path, tf_name in files:
        try:
            stats = quality_stats(read_csv_rows(file_path), TF_SECONDS.get(tf_name or "", None))
        except Exception as exc:  # fichier illisible
            log(lines, f"qualité: {file_path.name} illisible ({exc})")
            continue
        verdict = "INUTILISABLE" if stats["rows"] == 0 else ("DOUTEUSE" if stats["invalid"] or not stats["monotonic"] else ("ACCEPTABLE (trous)" if stats["gaps"] else "BONNE"))
        stem = file_path.stem
        symbol = stem[6:] if stem.startswith("ticks_") else stem.rsplit("_", 1)[0]
        rows.append([file_path.name, symbol, tf_name or "ticks", PROVENANCE,
                     stats["rows"], stats["duplicates"], stats["invalid"], stats["gaps"],
                     str(stats["monotonic"]), stats["first_epoch"], stats["last_epoch"], verdict])
    write_csv_atomic(path, header, rows, comment=f"source={PROVENANCE} rapport qualité")
    log(lines, f"quality_report.csv : {len(rows)} fichiers")
    return path


def main(argv: Sequence[str] | None = None) -> int:
    configure_stdout()
    args = parse_args(argv)
    out = resolve_out_dir(args.out)
    out.mkdir(parents=True, exist_ok=True)
    lines: list[str] = []
    log(lines, f"sortie : {out}")

    mt5 = require_mt5()
    ok, message = connect(mt5)
    log(lines, message)
    if not ok:
        log(lines, "ARRÊT : aucun export effectué.")
        (out / "export_log.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
        return 2

    wanted = args.symbols or DISPLAY_NAMES
    symbols, missing = resolve_symbols(mt5, wanted)
    for name in missing:
        log(lines, f"[ABSENT] {name} : introuvable dans MT5")
    if not symbols:
        log(lines, "ARRÊT : aucun symbole résolu.")
        (out / "export_log.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
        return 3

    first = next(iter(symbols.values()))
    offset = detect_server_offset_hours(mt5, first)
    log(lines, f"décalage serveur mesuré : {offset} h (à confirmer pour l'interprétation des sessions)")

    write_specs(mt5, symbols, offset, out, lines)

    produced: list[tuple[Path, str | None]] = []
    for tech in symbols.values():
        for tf_name in TIMEFRAMES:
            path = write_bars(mt5, tech, tf_name, args.months, out, lines, not args.no_resume)
            if path:
                produced.append((path, tf_name))
        if not args.no_ticks:
            tick_path = write_ticks(mt5, tech, args.tick_days, out, lines, not args.no_resume)
            if tick_path:
                produced.append((tick_path, None))

    write_quality_report(produced, out, lines)
    (out / "export_log.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")

    log(lines, f"TERMINÉ : {len(produced)} fichiers de données dans {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
