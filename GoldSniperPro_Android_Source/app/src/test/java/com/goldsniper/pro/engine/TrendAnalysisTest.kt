package com.goldsniper.pro.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Règle de tendance M5 : la décision ne change pas, le libellé devient exact.
 *
 * Valeurs réelles du 26/11/2026 : EMA50 3585,7358 · EMA200 3559,6848 · ATR 6,4463.
 */
class TrendAnalysisTest {

    private val ema50 = 3585.7358
    private val ema200 = 3559.6848
    private val atr = 6.4463

    @Test
    fun uptrendWhenEma50AboveEma200AndPriceAboveEma50() {
        val snapshot = TrendAnalysis.snapshot(ema50, ema200, close = 3592.0, atr = atr)

        assertEquals(TrendSide.HAUSSIERE, snapshot.side)
        assertEquals(TrendRefusal.AUCUN, snapshot.refusal)
        assertTrue(snapshot.isActionable)
        assertEquals(4.04, snapshot.separationAtr!!, 0.01)
        assertTrue(snapshot.message.contains("haussière"))
        assertTrue(snapshot.message.contains("4,04 ATR"))
    }

    @Test
    fun downtrendWhenEma50BelowEma200AndPriceBelowEma50() {
        val snapshot = TrendAnalysis.snapshot(ema200, ema50, close = 3550.0, atr = atr)

        assertEquals(TrendSide.BAISSIERE, snapshot.side)
        assertEquals(TrendRefusal.AUCUN, snapshot.refusal)
        assertTrue(snapshot.message.contains("baissière"))
    }

    /** Cas réel : structure haussière à 4 ATR, prix 5 USD sous l'EMA50. */
    @Test
    fun uptrendStructureWithPriceBelowEma50IsAPullbackNotAFlatMarket() {
        val snapshot = TrendAnalysis.snapshot(ema50, ema200, close = 3580.72, atr = atr)

        assertEquals(TrendSide.INDECISE, snapshot.side)
        assertEquals(TrendRefusal.REPLI_HAUSSIER, snapshot.refusal)
        assertFalse(snapshot.isActionable)
        assertTrue(snapshot.message.contains("haussière"))
        assertTrue(snapshot.message.contains("repli"))
        assertTrue("Le motif doit citer l'écart de prix", snapshot.message.contains("5,02 USD"))
    }

    @Test
    fun downtrendStructureWithPriceAboveEma50IsABounce() {
        val snapshot = TrendAnalysis.snapshot(ema200, ema50, close = 3595.0, atr = atr)

        assertEquals(TrendSide.INDECISE, snapshot.side)
        assertEquals(TrendRefusal.REPLI_BAISSIER, snapshot.refusal)
        assertTrue(snapshot.message.contains("baissière"))
        assertTrue(snapshot.message.contains("rebond"))
    }

    @Test
    fun emasCloserThanAQuarterAtrAreReportedAsNotAligned() {
        val snapshot = TrendAnalysis.snapshot(3585.0, 3585.2, close = 3586.0, atr = 6.0)

        assertEquals(TrendSide.INDECISE, snapshot.side)
        assertEquals(TrendRefusal.NON_ALIGNEES, snapshot.refusal)
        assertTrue(snapshot.message.contains("non alignées"))
    }

    @Test
    fun missingEmaIsIndeterminateButKeepsTheHistoricalWording() {
        val snapshot = TrendAnalysis.snapshot(null, ema200, close = 3580.0, atr = atr)

        assertEquals(TrendSide.INDECISE, snapshot.side)
        assertEquals(TrendRefusal.INDETERMINEE, snapshot.refusal)
        assertTrue(snapshot.message.startsWith("Tendance M5 indécise"))
        assertNull(snapshot.separationAtr)
    }

    /** La décision ne dépend pas de l'ATR : seule la normalisation du libellé l'utilise. */
    @Test
    fun decisionDoesNotDependOnAtr() {
        val snapshot = TrendAnalysis.snapshot(ema50, ema200, close = 3592.0, atr = null)

        assertEquals(TrendSide.HAUSSIERE, snapshot.side)
        assertNull(snapshot.separationAtr)
        assertTrue(snapshot.message.contains("?"))
    }

    @Test
    fun separationIsSignedWithTheTrend() {
        val up = TrendAnalysis.snapshot(ema50, ema200, close = 3592.0, atr = atr)
        val down = TrendAnalysis.snapshot(ema200, ema50, close = 3550.0, atr = atr)

        assertTrue(up.separationAtr!! > 0)
        assertTrue(down.separationAtr!! < 0)
    }
}
