package com.goldsniper.pro.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Zones RSI : disjointes, symétriques, avec une bande neutre.
 *
 * L'ancienne configuration (45–70 achat, 30–55 vente) se recouvrait entre 45 et 55 :
 * RSI 50 satisfaisait les deux sens, et le filtre n'éliminait que les extrêmes.
 */
class RsiZoneTest {

    private val settings = EngineSettings()

    @Test
    fun zonesDoNotOverlap() {
        assertTrue(
            "La borne haute de vente (${settings.rsiSellMax}) doit rester sous la borne basse d'achat (${settings.rsiBuyMin})",
            settings.rsiSellMax < settings.rsiBuyMin,
        )
        var rsi = 0.0
        while (rsi <= 100.0) {
            val buy = rsi >= settings.rsiBuyMin && rsi <= settings.rsiBuyMax
            val sell = rsi >= settings.rsiSellMin && rsi <= settings.rsiSellMax
            assertFalse("RSI $rsi ne peut pas satisfaire les deux sens", buy && sell)
            rsi += 0.25
        }
    }

    @Test
    fun neutralBandProducesNoSignalInEitherDirection() {
        val neutral = 50.0
        val buyZone = neutral in settings.rsiBuyMin..settings.rsiBuyMax
        val sellZone = neutral in settings.rsiSellMin..settings.rsiSellMax

        assertFalse("RSI 50 est neutre : aucun achat", buyZone)
        assertFalse("RSI 50 est neutre : aucune vente", sellZone)
    }

    @Test
    fun boundariesBelongToTheirZone() {
        assertTrue(settings.rsiBuyMin in settings.rsiBuyMin..settings.rsiBuyMax)
        assertTrue(settings.rsiBuyMax in settings.rsiBuyMin..settings.rsiBuyMax)
        assertTrue(settings.rsiSellMin in settings.rsiSellMin..settings.rsiSellMax)
        assertTrue(settings.rsiSellMax in settings.rsiSellMin..settings.rsiSellMax)
    }

    @Test
    fun zonesStayInsideTheRsiRange() {
        listOf(settings.rsiBuyMin, settings.rsiBuyMax, settings.rsiSellMin, settings.rsiSellMax)
            .forEach { assertTrue("$it hors de [0, 100]", it in 0.0..100.0) }
        assertTrue(settings.rsiBuyMin < settings.rsiBuyMax)
        assertTrue(settings.rsiSellMin < settings.rsiSellMax)
    }

    @Test
    fun neutralBandIsSymmetricAroundFifty() {
        assertEquals(100.0 - settings.rsiBuyMin, settings.rsiSellMax, 1e-9)
        assertEquals(100.0 - settings.rsiBuyMax, settings.rsiSellMin, 1e-9)
    }
}
