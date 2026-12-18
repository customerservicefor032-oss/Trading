package com.goldsniper.pro.engine.analysis

import com.goldsniper.pro.domain.Candle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MarketStructureTest {

    private fun candle(epoch: Long, open: Double, close: Double, high: Double, low: Double) =
        Candle(epoch, open, high, low, close)

    /** Escalier haussier : sommets et creux croissants, impulsion finale au-dessus. */
    private fun bullishStructure(): List<Candle> =
        AnalysisFixtures.trend(40, start = 0L, step = 1.0)

    /** Escalier baissier : sommets et creux décroissants. */
    private fun bearishStructure(): List<Candle> =
        AnalysisFixtures.trend(40, start = 0L, step = -1.0)

    @Test
    fun an_ascending_sequence_is_read_as_hh_hl() {
        val summary = MarketStructure.analyze(bullishStructure(), span = 2, lookback = 120)

        assertEquals(StructureTrend.HAUSSIERE, summary.trend)
        assertTrue(summary.lastSwingHigh!! > summary.lastSwingLow!!)
    }

    @Test
    fun a_break_of_the_last_swing_high_is_a_bos() {
        val base = bullishStructure().dropLast(1)
        val lastHigh = base.maxOf { it.high }
        val breakout = base + candle(base.size * 300L, lastHigh, lastHigh + 2.0, lastHigh + 2.5, lastHigh - 0.5)

        val summary = MarketStructure.analyze(breakout, span = 2, lookback = 120)

        assertTrue(summary.bosUp)
        assertFalse(summary.bosDown)
    }

    @Test
    fun a_wick_beyond_the_swing_is_not_a_break_of_structure() {
        val base = bullishStructure().dropLast(1)
        val lastHigh = base.maxOf { it.high }
        val wickOnly = base + candle(base.size * 300L, lastHigh, lastHigh - 3.0, lastHigh + 3.0, lastHigh - 3.5)

        val summary = MarketStructure.analyze(wickOnly, span = 2, lookback = 120)

        assertFalse("une mèche ne casse pas la structure", summary.bosUp)
    }

    @Test
    fun a_break_against_the_previous_trend_is_a_choch() {
        // Structure baissière établie (LH/LL), puis impulsion qui clôture au-dessus du dernier
        // sommet : changement de caractère, pas simple poursuite de tendance.
        val falling = bearishStructure().dropLast(1)
        val summaryBefore = MarketStructure.analyze(falling, span = 2, lookback = 120)
        val target = summaryBefore.lastSwingHigh!! + 2.0
        val reversal = falling + candle(
            falling.size * 300L,
            falling.last().close,
            target,
            target + 0.5,
            falling.last().close - 0.5,
        )

        val summary = MarketStructure.analyze(reversal, span = 2, lookback = 120)

        assertTrue("le marché baissier doit produire des LH/LL",
            summary.trend == StructureTrend.BAISSIERE)
        assertTrue("la clôture finale dépasse le dernier sommet", summary.bosUp)
        assertTrue("cassure contre la tendance = CHOCH", summary.chochUp)
    }

    @Test
    fun a_confirmed_downtrend_breaks_downward() {
        val falling = AnalysisFixtures.trend(
            40, start = 0L, step = -1.0,
        ).dropLast(1)

        val summary = MarketStructure.analyze(falling, span = 2, lookback = 120)

        assertEquals(StructureTrend.BAISSIERE, summary.trend)
    }

    @Test
    fun support_and_resistance_surround_the_price() {
        val summary = MarketStructure.analyze(bullishStructure(), span = 2, lookback = 120)
        val close = bullishStructure().last().close

        assertTrue(summary.support == null || summary.support!! <= close)
        assertTrue(summary.resistance == null || summary.resistance!! >= close)
    }

    @Test
    fun too_few_candles_give_an_undecided_structure_without_throwing() {
        val summary = MarketStructure.analyze(
            listOf(candle(0, 1.0, 1.0, 1.0, 1.0)),
            span = 2,
            lookback = 120,
        )

        assertEquals(StructureTrend.INDECISE, summary.trend)
        assertFalse(summary.hasBreakout)
    }
}
