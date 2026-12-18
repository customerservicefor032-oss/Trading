package com.goldsniper.pro.engine

import com.goldsniper.pro.domain.Candle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Score v2 : quatre familles, une seule fois chacune.
 *
 * Le profil v1.7 comptait le momentum trois fois (croisement EMA9/21, « Momentum
 * EMA9/EMA21 » 15 pts, MACD 15 pts) et la force de tendance deux fois (ADX filtrant
 * **et** 15 pts). Le profil v1 reste disponible pour comparer, mais n'est plus le défaut.
 */
class ScoreProfileTest {

    private val m5 = SignalFixtures.m5()
    private val m15 = SignalFixtures.m15(m5)

    private fun signal(settings: EngineSettings): Signal {
        val outcome = SignalEngine(settings).evaluate(
            symbol = "frxXAUUSD",
            m5 = m5,
            m15 = m15,
            quote = SignalFixtures.quote(m5, 0.20),
            nowEpochSeconds = SignalFixtures.now(m5),
        )
        assertTrue("Signal attendu, obtenu : $outcome", outcome is EngineOutcome.SignalReady)
        return (outcome as EngineOutcome.SignalReady).signal
    }

    @Test
    fun v2HasFourIndependentFamiliesSummingToOneHundred() {
        val score = signal(EngineSettings()).score

        assertEquals(4, score.components.size)
        assertEquals(100, score.components.sumOf { it.maxPoints })
        assertEquals(score.total, score.components.sumOf { it.points })
        assertEquals(score.components.map { it.label }.toSet().size, score.components.size)
        assertTrue(score.total in 0..100)
    }

    @Test
    fun v2NoLongerCountsMomentumOrTrendTwice() {
        val labels = signal(EngineSettings()).score.components.map { it.label }

        assertEquals(listOf("Tendance M5 (EMA50/EMA200)", "Confirmation M15", "Momentum (MACD)", "RSI"), labels)
        assertFalse("Le momentum EMA9/21 ne doit plus rapporter de points", labels.any { it.contains("EMA9") })
        assertFalse("L'ADX est un filtre, pas une famille de score", labels.any { it.contains("ADX") })
        assertFalse("Le spread est un filtre, pas une famille de score", labels.any { it.contains("Spread") })
    }

    @Test
    fun legacyProfileKeepsTheSevenOldComponents() {
        val legacy = EngineSettings(
            scoreProfile = ScoreProfile.V1_LEGACY,
            rsiBuyMin = 45.0,
            rsiBuyMax = 70.0,
            rsiSellMin = 30.0,
            rsiSellMax = 55.0,
            minScore = 0,
        )
        val score = signal(legacy).score

        assertEquals(7, score.components.size)
        assertEquals(100, score.components.sumOf { it.maxPoints })
        assertEquals(
            listOf(
                "Alignement M5 (EMA50/EMA200)",
                "Confirmation M15",
                "Momentum EMA9/EMA21",
                "MACD",
                "ADX",
                "RSI",
                "Spread",
            ),
            score.components.map { it.label },
        )
    }

    @Test
    fun legacyProfileReproducesTheReferenceValueOfTheOldEngine() {
        val legacy = EngineSettings(
            scoreProfile = ScoreProfile.V1_LEGACY,
            rsiBuyMin = 45.0,
            rsiBuyMax = 70.0,
            rsiSellMin = 30.0,
            rsiSellMax = 55.0,
            minScore = 0,
        )
        // Valeur gelée du calcul v1.7 sur ce fixture : toute dérive du profil legacy
        // (et donc de la comparaison « ancien moteur ») casse ce test.
        assertEquals(LEGACY_REFERENCE_SCORE, signal(legacy).score.total)
    }

    @Test
    fun familiesStayBoundedOnAWeakSetup() {
        val weak = EngineSettings(minScore = 0)
        val score = signal(weak).score
        score.components.forEach { component ->
            assertTrue("${component.label} négatif", component.points >= 0)
            assertTrue("${component.label} dépasse son maximum", component.points <= component.maxPoints)
        }
    }

    private companion object {
        const val LEGACY_REFERENCE_SCORE = 83
    }
}
