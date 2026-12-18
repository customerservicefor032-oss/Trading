#!/usr/bin/env python3
"""Tests du lot 8.6 : mesure du spread, filtrage des ticks, coût en R, filtre économique.

Exécution : python3 lot86_tests.py
"""
import json
import statistics as st
import sys
import tempfile
import unittest

sys.path.insert(0, "/workspace/recovery/build/GoldSniperPro_Android_Source/tools/backtest")
from lot84_structure import session_of
from lot86_ticks import load_ticks, quantile


def cost_r(spread, slippage, atr):
    """La règle du moteur : risque = max(1,2 × ATR ; 2 × spread)."""
    return (spread + slippage) / max(1.2 * atr, 2.0 * spread)


class TickLoadingTests(unittest.TestCase):

    def write(self, ticks):
        handle = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False)
        json.dump(ticks, handle)
        handle.close()
        return handle.name

    def test_invalid_quotes_are_dropped(self):
        path = self.write([
            {"epoch": 1, "bid": 3500.0, "ask": 3500.6, "received": 1.4},
            {"epoch": 2, "bid": 3500.0, "ask": None, "received": 2.4},      # ask absent
            {"epoch": 3, "bid": 3500.7, "ask": 3500.2, "received": 3.4},    # ask < bid
            {"epoch": 4, "bid": 3500.2, "ask": 3500.8, "received": 4.4},
        ])
        ticks = load_ticks(path)

        self.assertEqual(2, len(ticks))
        self.assertAlmostEqual(0.6, ticks[0]["spread"], places=6)
        self.assertAlmostEqual(3500.3, ticks[0]["mid"], places=6)

    def test_latency_is_measured_against_the_receive_time(self):
        path = self.write([{"epoch": 100, "bid": 1.0, "ask": 1.2, "received": 100.75}])
        ticks = load_ticks(path)

        self.assertAlmostEqual(0.75, ticks[0]["latency"], places=6)

    def test_quantiles_do_not_read_past_the_end(self):
        values = [0.1, 0.2, 0.3, 0.4]

        self.assertEqual(0.1, quantile(values, 0.0))
        self.assertEqual(0.4, quantile(values, 0.999))
        self.assertEqual(0.3, quantile(values, 0.5))
        odd = [0.1, 0.2, 0.3, 0.4, 0.5]
        self.assertEqual(st.median(odd), quantile(odd, 0.5))


class CostTests(unittest.TestCase):

    def test_cost_falls_when_volatility_rises(self):
        low = cost_r(0.62, 0.10, 3.0)
        high = cost_r(0.62, 0.10, 8.0)

        self.assertLess(high, low)
        self.assertAlmostEqual(0.72 / 3.6, low, places=6)
        self.assertAlmostEqual(0.72 / 9.6, high, places=6)

    def test_the_risk_floor_uses_twice_the_spread(self):
        # ATR très faible : le plancher 2 × spread prend la main.
        self.assertAlmostEqual(0.72 / 1.24, cost_r(0.62, 0.10, 0.1), places=6)

    def test_no_cost_scenario_costs_nothing(self):
        self.assertEqual(0.0, cost_r(0.0, 0.0, 5.0))

    def test_the_measured_spread_is_cheaper_than_the_old_assumption(self):
        self.assertLess(cost_r(0.62, 0.10, 5.0), cost_r(0.92, 0.10, 5.0))
        self.assertAlmostEqual(0.05, cost_r(0.92, 0.10, 5.0) - cost_r(0.62, 0.10, 5.0), places=6)


class EconomicFilterTests(unittest.TestCase):

    def test_a_quiet_market_is_refused_and_a_volatile_one_is_kept(self):
        threshold = 0.15

        self.assertGreater(cost_r(0.62, 0.10, 3.0), threshold)
        self.assertLessEqual(cost_r(0.62, 0.10, 8.0), threshold)

    def test_the_filter_is_almost_a_volatility_floor(self):
        """Le filtre de coût est arithmétiquement proche d'un plancher d'ATR."""
        threshold = 0.15
        implied_atr = (0.62 + 0.10) / (threshold * 1.2)

        self.assertAlmostEqual(4.0, implied_atr, places=1)


class SessionTests(unittest.TestCase):

    def test_the_sample_was_taken_in_the_london_session(self):
        # 06:08 heure de New York : session de Londres (03:00-08:00).
        epoch = 1795691280
        self.assertEqual("Londres", session_of(epoch))


if __name__ == "__main__":
    unittest.main(verbosity=2)
