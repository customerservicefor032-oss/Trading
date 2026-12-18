#!/usr/bin/env python3
"""Tests du lot 8.4 : sessions réelles (DST) et structure strictement causale.

Exécution : python3 lot84_tests.py
"""
import json
import sys
import unittest
from datetime import datetime, timezone

sys.path.insert(0, "/workspace/recovery/build/GoldSniperPro_Android_Source/tools/backtest")
from lot84_structure import (NEW_YORK, SESSIONS, Structure, minutes_of_day, session_of,
                             weekday_of)


def bar(epoch, o, h, l, c):
    return {"epoch": epoch, "open": o, "high": h, "low": l, "close": c}


class SessionTests(unittest.TestCase):

    def test_same_new_york_hour_gives_same_session_across_dst(self):
        # 12:00 UTC en hiver = 07:00 NY ; en été = 08:00 NY. Deux sessions différentes,
        # et c'est bien l'heure de New York qui décide.
        winter = int(datetime(2025, 1, 15, 12, 0, tzinfo=timezone.utc).timestamp())
        summer = int(datetime(2025, 7, 15, 12, 0, tzinfo=timezone.utc).timestamp())

        self.assertEqual(420, minutes_of_day(winter))
        self.assertEqual(480, minutes_of_day(summer))
        self.assertEqual("Londres", session_of(winter))
        self.assertEqual("Chevauchement", session_of(summer))

    def test_the_dst_switch_is_handled_by_the_timezone_database(self):
        # 13:00 UTC : 08:00 NY en hiver (EST), 09:00 NY en été (EDT).
        before = int(datetime(2025, 3, 8, 13, 0, tzinfo=timezone.utc).timestamp())
        after = int(datetime(2025, 3, 10, 13, 0, tzinfo=timezone.utc).timestamp())

        self.assertEqual(480, minutes_of_day(before))
        self.assertEqual(540, minutes_of_day(after))
        # EST = UTC-5, EDT = UTC-4 : c'est bien la base tz qui bascule.
        self.assertEqual(-5 * 3600, datetime.fromtimestamp(before, tz=NEW_YORK).utcoffset().total_seconds())
        self.assertEqual(-4 * 3600, datetime.fromtimestamp(after, tz=NEW_YORK).utcoffset().total_seconds())

    def test_every_minute_of_a_day_has_exactly_one_session(self):
        base = int(datetime(2025, 7, 15, 0, 0, tzinfo=timezone.utc).timestamp())
        names = set()
        for minute in range(0, 24 * 60):
            found = [name for name, start, end in SESSIONS
                     if (start <= (minute + 0) % 1440 < end if start < end
                         else ((minute % 1440) >= start or (minute % 1440) < end))]
            self.assertEqual(1, len(found), f"minute {minute} -> {found}")
            names.add(found[0])
        self.assertEqual({"Asie", "Londres", "Chevauchement", "New York", "Fermé"}, names)

    def test_weekday_uses_new_york_calendar(self):
        # Dimanche 23:30 UTC = dimanche 19:30 NY ; lundi 02:00 UTC = dimanche 22:00 NY.
        sunday = int(datetime(2025, 7, 20, 23, 30, tzinfo=timezone.utc).timestamp())
        monday_utc = int(datetime(2025, 7, 21, 2, 0, tzinfo=timezone.utc).timestamp())

        self.assertEqual("Dimanche", weekday_of(sunday))
        self.assertEqual("Dimanche", weekday_of(monday_utc))

    def test_the_asian_session_wraps_midnight(self):
        base = int(datetime(2025, 7, 15, 0, 0, tzinfo=timezone.utc).timestamp())
        self.assertEqual("Asie", session_of(base + 2 * 3600))     # 22:00 NY
        self.assertEqual("Londres", session_of(base + 8 * 3600))  # 04:00 NY


class StructureTests(unittest.TestCase):

    def series(self):
        # Montée, sommet net, repli, cassure du sommet, retest, puis baisse.
        prices = [100 + i * 0.5 for i in range(20)]        # 100 → 109,5
        prices += [109.5, 109.0, 108.0, 107.0]             # sommet en 109,5 (index 19)
        prices += [107.5, 108.5, 109.2, 110.0, 110.5]      # cassure en 110,0
        prices += [110.2, 109.7, 109.6, 110.4, 111.0]      # retest vers 109,6 puis reprise
        base = int(datetime(2025, 7, 15, 0, 0, tzinfo=timezone.utc).timestamp())
        out = []
        for i, price in enumerate(prices):
            out.append(bar(base + i * 300, price, price + 0.3, price - 0.3, price))
        return out

    def test_a_swing_is_only_known_after_its_confirmation_bars(self):
        structure = Structure(self.series())
        highs = [s for s in structure.swings if s.kind == "H"]
        self.assertTrue(highs, "au moins un sommet doit être détecté")
        for swing in highs:
            self.assertEqual(swing.index + 2, swing.confirmed_at)
            # l'état de la barre juste avant la confirmation ne doit pas encore le contenir
            before = structure.states[swing.confirmed_at - 1]
            after = structure.states[swing.confirmed_at]
            self.assertNotEqual(before.last_high, swing.price)
            self.assertEqual(after.last_high, swing.price)

    def test_a_close_above_the_last_swing_is_a_bos_only_on_that_bar(self):
        structure = Structure(self.series())
        bos_bars = [j for j, s in enumerate(structure.states) if s.bos == "B"]
        self.assertTrue(bos_bars, "une cassure haussière doit être détectée")
        first = bos_bars[0]
        self.assertGreater(self.series()[first]["close"], structure.states[first].last_high)
        self.assertIsNone(structure.states[first - 1].bos)

    def test_the_state_is_identical_on_truncated_data(self):
        """Preuve d'absence de donnée future : l'état à j ne dépend pas de j+1."""
        m5 = self.series()
        full = Structure(m5)
        for j in (10, 19, 22, 25, len(m5) - 1):
            partial = Structure(m5[: j + 1])
            self.assertEqual(full.states[j], partial.states[j], f"état différent à la barre {j}")

    def test_a_flat_market_has_no_structure(self):
        base = int(datetime(2025, 7, 15, 0, 0, tzinfo=timezone.utc).timestamp())
        flat = [bar(base + i * 300, 100.0, 100.2, 99.8, 100.0) for i in range(60)]
        structure = Structure(flat)
        self.assertEqual("RANGE", structure.states[-1].trend)
        self.assertIsNone(structure.states[-1].bos)

    def test_a_failed_breakout_is_flagged(self):
        base = int(datetime(2025, 7, 15, 0, 0, tzinfo=timezone.utc).timestamp())
        prices = [100, 101, 102, 103, 102.5, 101.5, 100.5, 101.0, 102.0, 103.5, 104.0, 103.8]
        prices += [101.0, 100.5, 100.0]   # retour franc sous le niveau cassé (103,0)
        m5 = [bar(base + i * 300, p, p + 0.2, p - 0.2, p) for i, p in enumerate(prices)]
        structure = Structure(m5, atr=[0.4] * len(m5))
        self.assertTrue(any(s.false_breakout for s in structure.states),
                        [s.false_breakout for s in structure.states])

    def test_a_retest_is_flagged_when_price_comes_back_and_holds(self):
        base = int(datetime(2025, 7, 15, 0, 0, tzinfo=timezone.utc).timestamp())
        prices = [100, 101, 102, 103, 102.6, 101.8, 101.2, 101.6, 102.4, 103.4, 104.2]
        # Le niveau cassé est la mèche du sommet (103,20) : le retest doit revenir dessus
        # et clôturer au-dessus.
        prices += [104.0, 103.6, 103.3, 103.8]
        m5 = [bar(base + i * 300, p, p + 0.2, p - 0.2, p) for i, p in enumerate(prices)]
        structure = Structure(m5, atr=[0.4] * len(m5))
        self.assertTrue(any(s.retest for s in structure.states),
                        [(s.bos, s.retest, s.false_breakout) for s in structure.states])


class RealDataTests(unittest.TestCase):
    """Contrôles sur l'historique réel, si le fichier est présent."""

    def setUp(self):
        try:
            self.m5 = json.load(open("/tmp/long_m5.json"))[:4000]
        except FileNotFoundError:
            self.skipTest("historique absent")

    def test_no_lookahead_on_real_data(self):
        full = Structure(self.m5)
        for j in (500, 1500, 2500, 3999):
            partial = Structure(self.m5[: j + 1])
            self.assertEqual(full.states[j], partial.states[j], f"barre {j}")

    def test_structure_is_not_degenerate(self):
        structure = Structure(self.m5)
        trends = {s.trend for s in structure.states}
        self.assertEqual({"BULL", "BEAR", "RANGE"}, trends)
        self.assertTrue(any(s.bos for s in structure.states))
        self.assertTrue(any(s.retest for s in structure.states))
        self.assertTrue(any(s.false_breakout for s in structure.states))


if __name__ == "__main__":
    unittest.main(verbosity=2)
