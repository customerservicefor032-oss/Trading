package com.goldsniper.pro.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Seuil de score : il doit réellement refuser, sans supprimer tous les signaux.
 *
 * Valeur par défaut choisie par mesure sur 83 jours de M5 XAUUSD :
 * 112 → 91 signaux, taux de TP1 48,2 % → 49,5 %, espérance −0,229 R → −0,201 R.
 */
class MinScoreGateTest {

    private val m5 = SignalFixtures.m5()
    private val m15 = SignalFixtures.m15(m5)

    private fun evaluate(settings: EngineSettings) = SignalEngine(settings).evaluate(
        symbol = "frxXAUUSD",
        m5 = m5,
        m15 = m15,
        quote = SignalFixtures.quote(m5, 0.20),
        nowEpochSeconds = SignalFixtures.now(m5),
    )

    private fun scoreOf(settings: EngineSettings): Int {
        val outcome = evaluate(settings.copy(minScore = 0))
        assertTrue("Signal attendu, obtenu : $outcome", outcome is EngineOutcome.SignalReady)
        return (outcome as EngineOutcome.SignalReady).signal.score.total
    }

    @Test
    fun defaultThresholdDoesNotSilenceTheReferenceSetup() {
        val outcome = evaluate(EngineSettings())

        assertTrue("Le seuil par défaut ne doit pas supprimer le setup de référence", outcome is EngineOutcome.SignalReady)
        val score = (outcome as EngineOutcome.SignalReady).signal.score.total
        assertTrue("Score $score sous le seuil par défaut ${EngineSettings().minScore}", score >= EngineSettings().minScore)
    }

    @Test
    fun thresholdAboveTheScoreRefusesWithItsOwnFamily() {
        val settings = EngineSettings()
        val score = scoreOf(settings)
        val outcome = evaluate(settings.copy(minScore = score + 1))

        assertTrue("Un refus était attendu, obtenu : $outcome", outcome is EngineOutcome.NoSignal)
        val reasons = (outcome as EngineOutcome.NoSignal).reasons
        assertTrue(reasons.any { it.startsWith("Qualité du setup insuffisante") })
        assertTrue(reasons.any { RefusalCatalog.of(it) == RefusalCategory.SCORE })
    }

    @Test
    fun thresholdEqualToTheScoreStillEmits() {
        val settings = EngineSettings()
        val score = scoreOf(settings)

        val outcome = evaluate(settings.copy(minScore = score))
        assertTrue("Le seuil est inclusif (>=)", outcome is EngineOutcome.SignalReady)
    }

    @Test
    fun aMaximumThresholdSilencesEverything() {
        val outcome = evaluate(EngineSettings(minScore = 101))

        assertTrue(outcome is EngineOutcome.NoSignal)
        val reasons = (outcome as EngineOutcome.NoSignal).reasons
        assertTrue(reasons.any { it.startsWith("Qualité du setup insuffisante") })
    }

    @Test
    fun zeroThresholdKeepsEverySignal() {
        val zero = evaluate(EngineSettings(minScore = 0))
        val strict = evaluate(EngineSettings(minScore = 100))

        assertTrue(zero is EngineOutcome.SignalReady)
        assertTrue(strict is EngineOutcome.NoSignal)
        assertFalse("Le seuil doit avoir un effet", zero == strict)
    }

    @Test
    fun defaultThresholdIsDocumentedAndMeasured() {
        val settings = EngineSettings()

        assertEquals("Seuil mesuré, pas arbitraire", 50, settings.minScore)
        assertTrue("Le seuil doit rester atteignable", settings.minScore < 100)
    }
}
