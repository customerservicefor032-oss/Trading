package com.goldsniper.pro.engine.analysis

import com.goldsniper.pro.domain.Candle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PriceActionTest {

    private fun c(o: Double, h: Double, l: Double, cl: Double, epoch: Long = 0) =
        Candle(epochSeconds = epoch, open = o, high = h, low = l, close = cl)

    /** Six bougies neutres pour respecter le minimum d'historique. */
    private fun base() = (0 until 5).map { c(3500.0, 3500.5, 3499.5, 3500.0, it.toLong()) }

    @Test
    fun pin_bar_haussier_detecte() {
        val candles = base() + c(3500.0, 3500.2, 3498.0, 3500.1, 6)
        val events = PriceAction.detect(candles)
        assertTrue(events.any { it.name == "Pin bar haussier" && it.direction == AnalysisDirection.BUY })
    }

    @Test
    fun engulfing_baissier_detecte() {
        val candles = base() + c(3500.0, 3501.0, 3499.8, 3500.8, 5) +
            c(3500.9, 3501.0, 3499.5, 3499.6, 6)
        val events = PriceAction.detect(candles)
        assertTrue(events.any { it.name == "Engulfing baissier" && it.direction == AnalysisDirection.SELL })
    }

    @Test
    fun fausse_cassure_haussiere_detectee() {
        val candles = base() +
            c(3500.0, 3501.6, 3499.8, 3500.2, 6)     // dépasse 3500,5 puis clôture dessous
        val events = PriceAction.detect(candles)
        assertTrue(events.any { it.name == "Fausse cassure haussière" && it.direction == AnalysisDirection.SELL })
    }

    @Test
    fun meche_de_rejet_detectee() {
        val candles = base() + c(3500.0, 3501.8, 3499.9, 3500.2, 6)
        val events = PriceAction.detect(candles)
        assertTrue(events.any { it.name == "Rejet par le haut" && it.direction == AnalysisDirection.SELL })
    }

    @Test
    fun retest_desactive_sans_atr() {
        val candles = base() + c(3500.0, 3500.6, 3499.4, 3500.5, 6)
        assertTrue(
            "aucun retest ne doit être inventé sans ATR",
            PriceAction.detect(candles, atr = null).none { it.name.startsWith("Retest") },
        )
    }

    @Test
    fun un_marche_calme_ne_produit_aucune_configuration() {
        val candles = (0 until 8).map { c(3500.0, 3500.4, 3499.6, 3500.0, it.toLong()) }
        assertEquals(emptyList<PriceActionEvent>(), PriceAction.detect(candles, atr = 1.0))
    }

    @Test
    fun l_historique_insuffisant_ne_produit_rien() {
        assertEquals(emptyList<PriceActionEvent>(), PriceAction.detect(base()))
    }
}
