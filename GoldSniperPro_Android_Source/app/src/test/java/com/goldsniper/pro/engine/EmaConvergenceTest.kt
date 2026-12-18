package com.goldsniper.pro.engine

import com.goldsniper.pro.data.deriv.DerivProtocol
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/**
 * Convergence de l'amorce des EMA.
 *
 * L'EMA est amorcée par une moyenne simple : l'écart initial décroît en (1 − k)^n.
 * Avec 300 bougies, l'EMA200 restait à 0,5 ATR de sa valeur convergée — assez pour
 * changer l'état de tendance sur 3,83 % des bougies (mesure du 26/11/2026).
 */
class EmaConvergenceTest {

    private fun closes(count: Int): List<Double> {
        // Marche déterministe : aucune dépendance au hasard, rejouable à l'identique.
        var price = 3500.0
        var step = 0.0
        return (0 until count).map { i ->
            step = (step + 0.7) % 3.0 - 1.5
            price += step + 0.15 * kotlin.math.sin(i / 7.0)
            price
        }
    }

    @Test
    fun warmupBarsFollowsTheExponentialDecay() {
        // n = ln(1e-3) / ln(1 - 2/201) = 691
        assertEquals(691, Indicators.emaWarmupBars(200))
        assertEquals(691 + 200, Indicators.emaTotalBars(200))
        assertTrue(Indicators.emaWarmupBars(50) < Indicators.emaWarmupBars(200))
    }

    @Test
    fun warmupBarsIsZeroForInvalidInput() {
        assertEquals(0, Indicators.emaWarmupBars(0))
        assertEquals(0, Indicators.emaWarmupBars(-5))
        assertEquals(0, Indicators.emaWarmupBars(200, tolerance = 0.0))
        assertEquals(0, Indicators.emaWarmupBars(200, tolerance = 1.0))
    }

    @Test
    fun requestedHistoryCoversTheWarmup() {
        assertTrue(
            "M5 : ${DerivProtocol.CANDLE_COUNT} bougies demandées, " +
                "${Indicators.emaTotalBars(200)} nécessaires",
            DerivProtocol.CANDLE_COUNT >= Indicators.emaTotalBars(200),
        )
        assertTrue(
            "M15 : ${DerivProtocol.CANDLE_COUNT_M15} bougies demandées, " +
                "${Indicators.emaTotalBars(50)} nécessaires",
            DerivProtocol.CANDLE_COUNT_M15 >= Indicators.emaTotalBars(50),
        )
    }

    /**
     * Saut de régime de 600 USD survenu 300 bougies avant la fin.
     *
     * La fenêtre de 300 bougies ne voit que le régime d'arrivée : son amorce est déjà à
     * 3 600 et elle ignore les 2 700 bougies précédentes, alors que la valeur convergée
     * est encore à 3 570. La fenêtre de 1 000 bougies, elle, donne la valeur de référence.
     */
    @Test
    fun thousandBarsAreEnoughForEma200ToConverge() {
        val series = List(3000) { if (it < 2700) 3000.0 else 3600.0 }
        val reference = Indicators.ema(series, 200).last()!!
        val short = Indicators.ema(series.takeLast(1000), 200).last()!!
        val legacy = Indicators.ema(series.takeLast(300), 200).last()!!

        assertTrue(
            "Avec 1 000 bougies l'écart doit rester sous 0,01 USD, obtenu ${abs(short - reference)}",
            abs(short - reference) < 0.01,
        )
        assertTrue(
            "Avec 300 bougies l'écart atteignait des dizaines d'USD (défaut corrigé), obtenu ${abs(legacy - reference)}",
            abs(legacy - reference) > 5.0,
        )
    }

    @Test
    fun theToleranceIsGuaranteedByTheDecayFormula() {
        val k = 2.0 / 201.0
        val bars = Indicators.emaWarmupBars(200, tolerance = 1e-3)
        val after = Math.pow(1 - k, bars.toDouble())
        val before = Math.pow(1 - k, (bars - 1).toDouble())

        assertTrue("Après $bars bougies, l'amorce pèse ${after * 100} % : doit être < 0,1 %", after <= 1e-3)
        assertTrue("$bars bougies est le minimum : ${before * 100} %", before > 1e-3)
    }

    @Test
    fun ema50ConvergesFasterThanEma200() {
        assertTrue(Indicators.emaWarmupBars(50) < Indicators.emaWarmupBars(200))
        assertTrue(Indicators.emaTotalBars(50) < Indicators.emaTotalBars(200))
    }
}
