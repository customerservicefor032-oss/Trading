package com.goldsniper.pro.engine.analysis

import com.goldsniper.pro.domain.Candle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Les deux modes doivent rester indépendants : mêmes données d'entrée, deux analyses
 * distinctes, deux clés d'alerte distinctes, aucune contamination.
 */
class AnalysisModesTest {

    private val analyzer = DirectionalAnalyzer()

    private fun series(count: Int, seconds: Long, step: Double): List<Candle> {
        val start = AnalysisFixtures.alignTo(count, seconds)
        return AnalysisFixtures.trend(count, start = start, seconds = seconds, step = step)
    }

    @Test
    fun m5_and_m15_read_the_same_market_differently() {
        val m5 = series(400, 300L, 0.40)
        val m15 = CandleAggregator.aggregate(m5, 300L, 900L)
        val now = m5.last().epochSeconds + 300L

        val m5Snapshot = analyzer.analyze(
            AnalysisMode.M5_SCALPING, m5, m15, CandleAggregator.aggregate(m15, 900L, 3600L),
            bid = 3500.0, ask = 3500.62, nowEpochSeconds = now,
        )
        val m15Snapshot = analyzer.analyze(
            AnalysisMode.M15_SCALPING, m15, CandleAggregator.aggregate(m15, 900L, 3600L),
            CandleAggregator.aggregate(CandleAggregator.aggregate(m15, 900L, 3600L), 3600L, 14400L),
            bid = 3500.0, ask = 3500.62, nowEpochSeconds = now,
        )

        assertEquals(AnalysisMode.M5_SCALPING, m5Snapshot.mode)
        assertEquals(AnalysisMode.M15_SCALPING, m15Snapshot.mode)
        assertNotEquals(m5Snapshot.alertKey(), m15Snapshot.alertKey())
        assertNotEquals(m5Snapshot.triggerCandleEpoch, m15Snapshot.triggerCandleEpoch)
    }

    @Test
    fun the_entry_timeframe_differs_between_modes() {
        assertEquals(300L, AnalysisMode.M5_SCALPING.entrySeconds)
        assertEquals(900L, AnalysisMode.M5_SCALPING.confirmSeconds)
        assertEquals(3600L, AnalysisMode.M5_SCALPING.contextSeconds)
        assertEquals(900L, AnalysisMode.M15_SCALPING.entrySeconds)
        assertEquals(3600L, AnalysisMode.M15_SCALPING.confirmSeconds)
        assertEquals(14400L, AnalysisMode.M15_SCALPING.contextSeconds)
    }

    @Test
    fun the_m15_mode_needs_enough_h1_and_h4_history_without_inventing_any() {
        val m15 = series(60, 900L, 0.4)
        val now = m15.last().epochSeconds + 900L

        val prepared = AnalysisInputs.prepare(AnalysisMode.M15_SCALPING, m15, m15, now)

        assertEquals(60, prepared.entry.size)
        assertEquals(15, prepared.confirm.size)
        assertEquals(3, prepared.context.size)
        assertTrue("aucune bougie H4 ne peut être produite sans 4 heures complètes",
            prepared.context.size < 4)
    }

    @Test
    fun a_mode_does_not_reuse_the_other_mode_levels() {
        val m5 = series(400, 300L, 0.40)
        val m15 = CandleAggregator.aggregate(m5, 300L, 900L)
        val h1 = CandleAggregator.aggregate(m15, 900L, 3600L)
        val now = m5.last().epochSeconds + 300L

        val m5Snapshot = analyzer.analyze(
            AnalysisMode.M5_SCALPING, m5, m15, h1, 3500.0, 3500.62, now,
        )
        val m15Snapshot = analyzer.analyze(
            AnalysisMode.M15_SCALPING, m15, h1, CandleAggregator.aggregate(h1, 3600L, 14400L),
            3500.0, 3500.62, now,
        )

        if (m5Snapshot.levels != null && m15Snapshot.levels != null) {
            // Le stop du mode M15 est plus large (1,5 ATR de M15 contre 1,2 ATR de M5).
            assertNotEquals(
                m5Snapshot.levels!!.riskPerUnit,
                m15Snapshot.levels!!.riskPerUnit,
                1e-12,
            )
        }
    }
}
