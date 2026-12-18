#!/usr/bin/env python3
"""Tests du lot 8.5 : séquence intrabougie, coûts, prise partielle, break-even.

Exécution : python3 lot85_tests.py
"""
import sys
import unittest

sys.path.insert(0, "/workspace/recovery/build/GoldSniperPro_Android_Source/tools/backtest")
from lot85_exits import Policy, simulate

SPREAD = 0.92
SLIP = 0.10
ATR = 5.0          # risque = max(1,2 × 5 ; 2 × 0,92) = 6,00 USD
RISK = 6.0
COST_R = (SPREAD + SLIP) / RISK   # 0,17 R


def bar(o, h, l, c):
    return {"open": o, "high": h, "low": l, "close": c}


def series(*bars):
    """Bougie 0 = signal (close 3500), les suivantes sont simulées."""
    out = [bar(3500, 3500.5, 3499.5, 3500)]
    for b in bars:
        out.append(b)
    return out


E0 = Policy(name="E0")


class SequencingTests(unittest.TestCase):

    def test_stop_wins_when_stop_and_target_are_in_the_same_bar(self):
        m5 = series(bar(3500, 3506.5, 3493.5, 3500))   # touche +1R et -1R
        result = simulate(m5, 0, "B", ATR, SPREAD, SLIP, E0)

        self.assertEqual("SL", result.reason)
        self.assertAlmostEqual(-1.0 - COST_R, result.r_net, places=6)

    def test_a_clean_target_gives_one_r_minus_costs(self):
        m5 = series(bar(3500, 3501, 3499, 3500), bar(3500, 3506.5, 3499.5, 3506))
        result = simulate(m5, 0, "B", ATR, SPREAD, SLIP, E0)

        self.assertEqual("TP", result.reason)
        self.assertAlmostEqual(1.0 - COST_R, result.r_net, places=6)

    def test_a_clean_stop_gives_minus_one_r_minus_costs(self):
        m5 = series(bar(3500, 3501, 3493.5, 3494))
        result = simulate(m5, 0, "B", ATR, SPREAD, SLIP, E0)

        self.assertEqual("SL", result.reason)
        self.assertAlmostEqual(-1.0 - COST_R, result.r_net, places=6)

    def test_sell_side_is_mirrored(self):
        m5 = series(bar(3500, 3501, 3493.5, 3494))
        result = simulate(m5, 0, "S", ATR, SPREAD, SLIP, E0)

        self.assertEqual("TP", result.reason)
        self.assertAlmostEqual(1.0 - COST_R, result.r_net, places=6)

    def test_the_horizon_closes_at_the_last_close(self):
        m5 = series(*[bar(3500, 3501, 3499, 3500) for _ in range(40)])
        result = simulate(m5, 0, "B", ATR, SPREAD, SLIP, E0)

        self.assertEqual("HORIZON", result.reason)
        self.assertEqual(24, result.bars)
        self.assertAlmostEqual(0.0 - COST_R, result.r_net, places=6)


class BreakEvenTests(unittest.TestCase):

    def test_break_even_is_placed_net_of_costs(self):
        # Le prix monte à +0,5R puis revient toucher le stop déplacé.
        m5 = series(bar(3500, 3503.2, 3499.8, 3503), bar(3503, 3503.5, 3500.5, 3501))
        policy = Policy(name="E2", be_trigger_r=0.5)
        result = simulate(m5, 0, "B", ATR, SPREAD, SLIP, policy)

        self.assertEqual("BE", result.reason)
        # sortie à entrée + coût, donc exactement 0 R net : ni gain ni perte
        self.assertAlmostEqual(0.0, result.r_net, places=6)

    def test_break_even_does_not_protect_within_the_trigger_bar(self):
        # La même bougie monte à +0,5R puis revient au stop d'origine : le stop tient.
        m5 = series(bar(3500, 3503.2, 3493.5, 3494))
        policy = Policy(name="E2", be_trigger_r=0.5)
        result = simulate(m5, 0, "B", ATR, SPREAD, SLIP, policy)

        self.assertEqual("SL", result.reason)
        self.assertAlmostEqual(-1.0 - COST_R, result.r_net, places=6)

    def test_a_trigger_that_is_never_reached_leaves_the_stop_alone(self):
        m5 = series(bar(3500, 3501, 3499, 3500), bar(3500, 3501, 3493.5, 3494))
        policy = Policy(name="E2", be_trigger_r=0.75)
        result = simulate(m5, 0, "B", ATR, SPREAD, SLIP, policy)

        self.assertEqual("SL", result.reason)
        self.assertAlmostEqual(-1.0 - COST_R, result.r_net, places=6)


class PartialTests(unittest.TestCase):

    def test_partial_close_weights_the_two_parts(self):
        # +0,5R atteint (partiel 50 %), puis +2R : 0,5×0,5 + 0,5×2 − coût
        m5 = series(bar(3500, 3503.2, 3499.8, 3503), bar(3503, 3512.5, 3502, 3512))
        policy = Policy(name="E1", tp1_r=0.5, tp1_fraction=0.5, final_tp_r=2.0)
        result = simulate(m5, 0, "B", ATR, SPREAD, SLIP, policy)

        self.assertEqual("TP", result.reason)
        self.assertAlmostEqual(0.5 * (0.5 - COST_R) + 0.5 * (2.0 - COST_R), result.r_net, places=6)

    def test_partial_then_stop_at_break_even(self):
        # partiel à +0,5R sur 50 %, puis retour au break-even
        m5 = series(bar(3500, 3503.2, 3499.8, 3503), bar(3503, 3503.4, 3500.4, 3501))
        policy = Policy(name="E1", tp1_r=0.5, tp1_fraction=0.5, final_tp_r=2.0)
        result = simulate(m5, 0, "B", ATR, SPREAD, SLIP, policy)

        self.assertEqual("BE", result.reason)
        # la part partielle paie ses frais dans son prix ; la part restante sort à 0 R net
        self.assertAlmostEqual(0.5 * (0.5 - COST_R), result.r_net, places=6)

    def test_a_full_partial_closes_the_trade(self):
        m5 = series(bar(3500, 3503.2, 3499.8, 3503), bar(3503, 3512.5, 3502, 3512))
        policy = Policy(name="E1", tp1_r=0.5, tp1_fraction=1.0)
        result = simulate(m5, 0, "B", ATR, SPREAD, SLIP, policy)

        self.assertEqual("TP1", result.reason)
        self.assertAlmostEqual(0.5 - COST_R, result.r_net, places=6)

    def test_the_partial_never_fires_before_the_stop_check(self):
        # La bougie touche le stop et +0,5R : le stop doit primer.
        m5 = series(bar(3500, 3503.2, 3493.5, 3494))
        policy = Policy(name="E1", tp1_r=0.5, tp1_fraction=0.5, final_tp_r=2.0)
        result = simulate(m5, 0, "B", ATR, SPREAD, SLIP, policy)

        self.assertEqual("SL", result.reason)
        self.assertAlmostEqual(-1.0 - COST_R, result.r_net, places=6)


class TimeExitTests(unittest.TestCase):

    def test_a_flat_trade_is_closed_at_the_time_limit(self):
        m5 = series(*[bar(3500, 3501, 3499, 3500) for _ in range(10)])
        policy = Policy(name="E4", time_exit_bars=3, time_exit_min_r=0.30)
        result = simulate(m5, 0, "B", ATR, SPREAD, SLIP, policy)

        self.assertEqual("TEMPS", result.reason)
        self.assertEqual(3, result.bars)

    def test_a_trade_that_has_moved_is_kept(self):
        m5 = series(bar(3500, 3503.5, 3499, 3503), bar(3503, 3504, 3502.5, 3503.5),
                    bar(3503.5, 3504, 3503, 3503.5), bar(3503.5, 3504, 3503, 3503.5))
        policy = Policy(name="E4", time_exit_bars=2, time_exit_min_r=0.30)
        result = simulate(m5, 0, "B", ATR, SPREAD, SLIP, policy)

        self.assertNotEqual("TEMPS", result.reason)


if __name__ == "__main__":
    unittest.main(verbosity=2)
