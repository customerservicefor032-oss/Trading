#!/usr/bin/env python3
"""Auto-test HORS LIGNE du script d'export. Ne nécessite ni MT5, ni Windows, ni données de marché.

Les valeurs manipulées ici sont des nombres arbitraires servant à tester le CODE
(statistiques, écriture atomique, reprise), et non des cotations.
"""

from __future__ import annotations

import sys
from pathlib import Path

import export_deriv_indices as ex

FAILS: list[str] = []


def check(name: str, condition: bool, detail: str = "") -> None:
    status = "OK  " if condition else "ECHEC"
    print(f"[{status}] {name}{(' — ' + detail) if detail and not condition else ''}")
    if not condition:
        FAILS.append(name)


def fake_rows(epochs: list[int]) -> list[dict[str, str]]:
    """Lignes fabriquées pour tester le code — PAS des cotations."""
    return [{"epoch": str(e), "open": "1", "high": "2", "low": "0.5", "close": "1.5"} for e in epochs]


def main() -> int:
    # 1. import sans MetaTrader5 installé
    check("module importable sans MetaTrader5", True)

    # 2. statistiques de qualité
    stats = ex.quality_stats(fake_rows([60, 120, 180, 240]), 60)
    check("4 lignes consécutives -> 0 trou", stats["rows"] == 4 and stats["gaps"] == 0, str(stats))
    check("horodatages croissants détectés", stats["monotonic"] is True)

    stats_gap = ex.quality_stats(fake_rows([60, 300]), 60)
    check("trou de 3 barres détecté", stats_gap["gaps"] == 3, str(stats_gap))

    stats_dup = ex.quality_stats(fake_rows([60, 60, 120]), 60)
    check("doublon compté", stats_dup["duplicates"] == 1 and stats_dup["rows"] == 2, str(stats_dup))

    stats_bad = ex.quality_stats([{"epoch": "abc"}, {"epoch": "-5"}], 60)
    check("horodatages invalides comptés", stats_bad["invalid"] == 2 and stats_bad["rows"] == 0, str(stats_bad))

    stats_unsorted = ex.quality_stats(fake_rows([120, 60]), 60)
    check("désordre détecté (monotonic=False)", stats_unsorted["monotonic"] is False)

    # 3. écriture atomique + entête de provenance
    tmp_dir = Path(".selftest_tmp")
    tmp_dir.mkdir(exist_ok=True)
    target = tmp_dir / "R_TEST_M5.csv"
    count = ex.write_csv_atomic(
        target, ["epoch", "open"], [[60, 1.0], [120, 2.0]],
        comment=f"source={ex.PROVENANCE} symbol=R_TEST timeframe=M5",
    )
    text = target.read_text(encoding="utf-8")
    check("écriture atomique : 2 lignes", count == 2)
    check("fichier .tmp supprimé", not target.with_suffix(".csv.tmp").exists())
    check("entête de provenance MT5_REAL présente", text.startswith("# source=MT5_REAL"))
    check("relecture ignore le commentaire", len(ex.read_csv_rows(target)) == 2)

    # 4. reprise après interruption
    check("fichier complet -> reprise", ex.is_complete(target) is True)
    truncated = tmp_dir / "tronque.csv"
    truncated.write_text("epoch,open\n", encoding="utf-8")
    check("fichier vide de données -> non complet", ex.is_complete(truncated) is False)
    missing = tmp_dir / "absent.csv"
    check("fichier absent -> non complet", ex.is_complete(missing) is False)

    # 5. chemin de sortie
    out = ex.resolve_out_dir(None)
    check("sortie = <racine projet>/export_mt5", out.name == "export_mt5" and out.parent.name == "GoldSniperPro_Android_Source", str(out))
    explicit = ex.resolve_out_dir("./autre")
    check("--out respecté", explicit.name == "autre", str(explicit))

    # 6. arguments
    args = ex.parse_args([])
    check("défauts : 18 mois, 14 jours de ticks", args.months == 18 and args.tick_days == 14)
    check("reprise active par défaut", args.no_resume is False)
    check("10 instruments déclarés", len(ex.DISPLAY_NAMES) == 10)
    check("timeframes M1/M5/M15/H1", set(ex.TIMEFRAMES) == {"M1", "M5", "M15", "H1"})

    # 7. aucune identifiant dans le code
    source = Path("export_deriv_indices.py").read_text(encoding="utf-8").lower()
    check("aucun mot 'password'", "password" not in source)
    check("aucun 'login=' / 'investor'", "login=" not in source and "investor" not in source)
    check("provenance unique MT5_REAL", ex.PROVENANCE == "MT5_REAL")

    # 8. import retardé de MetaTrader5
    check("MetaTrader5 non importé au chargement", "MetaTrader5" not in sys.modules)

    for child in tmp_dir.glob("*"):
        child.unlink()
    tmp_dir.rmdir()

    print()
    if FAILS:
        print(f"ECHECS : {len(FAILS)} -> {FAILS}")
        return 1
    print("TOUS LES AUTO-TESTS PASSENT")
    return 0


if __name__ == "__main__":
    sys.exit(main())
