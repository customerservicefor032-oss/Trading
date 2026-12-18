package com.goldsniper.pro.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Chaque barrière du moteur doit être identifiable par un code, sinon l'écran Diagnostic
 * ne peut pas dire *pourquoi* aucun signal n'arrive.
 */
class RefusalCodeTest {

    private val m5 = SignalFixtures.m5()
    private val m15 = SignalFixtures.m15(m5)

    private fun noSignal(settings: EngineSettings = EngineSettings(), quote: com.goldsniper.pro.domain.Quote? = null) =
        SignalEngine(settings).evaluate(
            symbol = "frxXAUUSD",
            m5 = m5,
            m15 = m15,
            quote = quote ?: SignalFixtures.quote(m5, 0.20),
            nowEpochSeconds = SignalFixtures.now(m5),
        ) as EngineOutcome.NoSignal

    @Test
    fun aQuietMarketIsRefusedForVolatilityAndShowsTheNumbers() {
        // P99 comme seuil bas : l'ATR courant passe forcément dessous.
        val outcome = noSignal(EngineSettings(atrPercentileLow = 0.99))

        assertEquals(RefusalCode.VOLATILITE_FAIBLE, outcome.code)
        val detail = outcome.detail
        assertNotNull("Le détail doit porter l'ATR et le seuil", detail)
        assertNotNull(detail!!.atr)
        assertNotNull(detail.atrLow)
        assertTrue("Le seuil bas doit dépasser l'ATR", detail.atrLow!! > detail.atr!!)
        assertTrue("La phrase d'ATR doit être lisible : ${detail.atrLine()}", detail.atrLine()!!.contains("seuil bas"))
    }

    @Test
    fun anExplosiveMarketIsRefusedForExtremeVolatility() {
        val outcome = noSignal(EngineSettings(atrPercentileHigh = 0.01))

        assertEquals(RefusalCode.VOLATILITE_EXTREME, outcome.code)
        assertTrue(outcome.detail?.atrHigh != null)
    }

    @Test
    fun aRangeMarketIsRefusedForLackOfDirection() {
        val range = SignalFixtures.rangeM5()
        val outcome = SignalEngine().evaluate(
            symbol = "frxXAUUSD",
            m5 = range,
            m15 = SignalFixtures.m15(range),
            quote = SignalFixtures.quote(range, 0.20),
            nowEpochSeconds = SignalFixtures.now(range),
        ) as EngineOutcome.NoSignal

        // Un marché en range est bloqué par la direction (ADX) avant même la tendance.
        assertEquals(RefusalCode.ADX, outcome.code)
        assertNotNull(outcome.detail?.adx)
    }

    @Test
    fun aFlatMarketIsRefusedAsTrend() {
        val base = 1_700_000_000L
        val flat = (0 until 300).map { i ->
            com.goldsniper.pro.domain.Candle(
                epochSeconds = base + i * 300L,
                open = 3000.0,
                high = 3000.4,
                low = 2999.6,
                close = 3000.0,
            )
        }
        val outcome = SignalEngine().evaluate(
            symbol = "frxXAUUSD",
            m5 = flat,
            m15 = SignalFixtures.m15(flat),
            quote = SignalFixtures.quote(flat, 0.20, offset = 0.0),
            nowEpochSeconds = SignalFixtures.now(flat),
        ) as EngineOutcome.NoSignal

        assertEquals(RefusalCode.TENDANCE, outcome.code)
    }

    @Test
    fun aScoreUnderTheGateIsRefusedAsScore() {
        val outcome = noSignal(EngineSettings(minScore = 100))

        assertEquals(RefusalCode.SCORE, outcome.code)
        assertNotNull(outcome.detail?.score)
    }

    @Test
    fun staleDataIsRefusedAsStaleAndNotAsAStrategyProblem() {
        val quote = SignalFixtures.quote(m5, 0.20)
        val outcome = SignalEngine().evaluate(
            symbol = "frxXAUUSD",
            m5 = m5,
            m15 = m15,
            quote = quote,
            nowEpochSeconds = SignalFixtures.now(m5) + 3_600,
        ) as EngineOutcome.NoSignal

        assertEquals(RefusalCode.DONNEES_PERIMEES, outcome.code)
    }

    @Test
    fun anAcceptedSetupCarriesNoRefusalCode() {
        val outcome = SignalEngine().evaluate(
            symbol = "frxXAUUSD",
            m5 = m5,
            m15 = m15,
            quote = SignalFixtures.quote(m5, 0.20),
            nowEpochSeconds = SignalFixtures.now(m5),
        )

        assertTrue("Le setup de référence doit passer : $outcome", outcome is EngineOutcome.SignalReady)
    }

    @Test
    fun everyCodeHasALabelAndAnExplanation() {
        RefusalCode.values().forEach { code ->
            assertTrue("Libellé vide pour $code", code.label.isNotBlank())
            assertTrue("Explication vide pour $code", code.explanation.isNotBlank())
        }
    }

    @Test
    fun aDetailWithoutAtrDoesNotInventALine() {
        assertNull(RefusalDetail().atrLine())
        assertEquals("ATR 4,98", RefusalDetail(atr = 4.98).atrLine())
    }
}
