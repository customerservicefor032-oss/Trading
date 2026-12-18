package com.goldsniper.pro.engine

import com.goldsniper.pro.domain.Candle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Gestion de sortie : conventions vérifiées une par une.
 *
 * Toutes les valeurs sont construites à la main : aucune bougie réelle n'est nécessaire
 * pour vérifier une règle arithmétique.
 */
class ExitManagerTest {

    private val entry = 3500.0
    private val risk = 5.0
    private val atr = 4.0

    private fun bar(high: Double, low: Double, close: Double = (high + low) / 2) =
        Candle(epochSeconds = 0L, open = close, high = high, low = low, close = close)

    private fun flat(count: Int, price: Double) = List(count) { bar(price + 0.5, price - 0.5, price) }

    @Test
    fun tpFixeExitsAtOneRiskWhenTargetTouchedFirst() {
        val decision = ExitManager.simulate(
            ExitPolicy.TP_FIXE, SignalDirection.BUY, entry, risk, atr,
            listOf(bar(high = 3506.0, low = 3501.0)),
        )

        assertEquals(ExitReason.TP1, decision.reason)
        assertEquals(3505.0, decision.price, 1e-9)
        assertEquals(1.0, ExitManager.resultInR(SignalDirection.BUY, entry, risk, decision), 1e-9)
    }

    @Test
    fun stopWinsWhenStopAndTargetAreInTheSameCandle() {
        val decision = ExitManager.simulate(
            ExitPolicy.TP_FIXE, SignalDirection.BUY, entry, risk, atr,
            listOf(bar(high = 3506.0, low = 3494.0)),
        )

        assertEquals("Le stop l'emporte : convention prudente", ExitReason.STOP, decision.reason)
        assertEquals(-1.0, ExitManager.resultInR(SignalDirection.BUY, entry, risk, decision), 1e-9)
    }

    @Test
    fun sellSideIsMirrored() {
        val decision = ExitManager.simulate(
            ExitPolicy.TP_FIXE, SignalDirection.SELL, entry, risk, atr,
            listOf(bar(high = 3499.0, low = 3494.0)),
        )

        assertEquals(ExitReason.TP1, decision.reason)
        assertEquals(3495.0, decision.price, 1e-9)
        assertEquals(1.0, ExitManager.resultInR(SignalDirection.SELL, entry, risk, decision), 1e-9)
    }

    @Test
    fun trailingStopProtectsGainsAfterOneRisk() {
        val candles = listOf(
            bar(high = 3506.0, low = 3501.0, close = 3505.5), // +1R atteint → activation
            bar(high = 3512.0, low = 3507.0, close = 3511.0), // extrême 3512 → stop 3506
            bar(high = 3508.0, low = 3500.0, close = 3501.0), // stop 3506 touché
        )

        val decision = ExitManager.simulate(ExitPolicy.TRAILING_ATR, SignalDirection.BUY, entry, risk, atr, candles)

        assertEquals(ExitReason.TRAILING_STOP, decision.reason)
        assertTrue("Le stop suiveur doit sortir au-dessus de l'entrée : ${decision.price}", decision.price > entry)
        assertTrue(ExitManager.resultInR(SignalDirection.BUY, entry, risk, decision) > 0.0)
    }

    @Test
    fun trailingStopNeverWidensTheInitialStop() {
        val candles = listOf(
            bar(high = 3502.0, low = 3494.0), // jamais +1R, stop initial touché
        )

        val decision = ExitManager.simulate(ExitPolicy.TRAILING_ATR, SignalDirection.BUY, entry, risk, atr, candles)

        assertEquals(ExitReason.STOP, decision.reason)
        assertEquals(3495.0, decision.price, 1e-9)
    }

    @Test
    fun structureInvalidationExitsAtTheClose() {
        val decision = ExitManager.simulate(
            ExitPolicy.INVALIDATION_STRUCTURE, SignalDirection.BUY, entry, risk, atr,
            listOf(bar(high = 3501.0, low = 3496.0, close = 3496.0)),
            invalidationLevel = 3497.0,
        )

        assertEquals(ExitReason.STRUCTURE_INVALIDATION, decision.reason)
        assertEquals(3496.0, decision.price, 1e-9)
    }

    @Test
    fun structurePolicyWithoutLevelBehavesLikeTheInitialStop() {
        val decision = ExitManager.simulate(
            ExitPolicy.INVALIDATION_STRUCTURE, SignalDirection.BUY, entry, risk, atr,
            listOf(bar(high = 3501.0, low = 3494.0)),
            invalidationLevel = null,
        )

        assertEquals(ExitReason.STOP, decision.reason)
    }

    @Test
    fun timeLimitClosesAtTheLastClose() {
        val decision = ExitManager.simulate(
            ExitPolicy.TP_FIXE, SignalDirection.BUY, entry, risk, atr, flat(24, 3501.0),
        )

        assertEquals(ExitReason.TIME_LIMIT, decision.reason)
        assertEquals(24, decision.candlesHeld)
        assertEquals(3501.0, decision.price, 1e-9)
    }

    @Test
    fun horizonIsRespected() {
        val decision = ExitManager.simulate(
            ExitPolicy.TP_FIXE, SignalDirection.BUY, entry, risk, atr, flat(40, 3501.0), horizon = 10,
        )

        assertEquals(10, decision.candlesHeld)
    }

    @Test
    fun noCandleMeansOpenPosition() {
        val decision = ExitManager.simulate(ExitPolicy.TP_FIXE, SignalDirection.BUY, entry, risk, atr, emptyList())

        assertEquals(ExitReason.OPEN, decision.reason)
        assertEquals(0, decision.candlesHeld)
        assertEquals(entry, decision.price, 1e-9)
    }

    @Test
    fun excursionsAreReportedInR() {
        val decision = ExitManager.simulate(
            ExitPolicy.TP_FIXE, SignalDirection.BUY, entry, risk, atr,
            listOf(bar(high = 3510.0, low = 3497.0), bar(high = 3506.0, low = 3501.0)),
        )

        assertEquals(2.0, decision.mfeR, 1e-9)
        assertEquals(-0.6, decision.maeR, 1e-9)
    }

    @Test
    fun invalidationLevelUsesTheSixPreviousCandles() {
        val history = (0 until 10).map { index -> bar(high = 3500.0 + index, low = 3490.0 + index) }

        val buy = ExitManager.invalidationLevel(SignalDirection.BUY, history)
        val sell = ExitManager.invalidationLevel(SignalDirection.SELL, history)

        assertEquals("Le plus bas des 6 dernières bougies", 3494.0, buy!!, 1e-9)
        assertEquals("Le plus haut des 6 dernières bougies", 3509.0, sell!!, 1e-9)
        assertNull(ExitManager.invalidationLevel(SignalDirection.BUY, emptyList()))
    }

    @Test
    fun riskMustBePositive() {
        assertThrows(IllegalArgumentException::class.java) {
            ExitManager.simulate(ExitPolicy.TP_FIXE, SignalDirection.BUY, entry, 0.0, atr, flat(3, 3500.0))
        }
    }

    @Test
    fun onlyTheCurrentPolicyIsActiveByDefault() {
        assertEquals(
            "Aucune nouvelle sortie n'est activée : le lot 8.2 conserve le TP fixe.",
            ExitPolicy.TP_FIXE,
            EngineSettings().exitPolicy,
        )
    }
}
