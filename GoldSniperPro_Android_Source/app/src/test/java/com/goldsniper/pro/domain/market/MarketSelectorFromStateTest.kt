package com.goldsniper.pro.domain.market

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/** LOT 15 etape 2 : la selection alimentee par l'etat reel du depot. */
class MarketSelectorFromStateTest {

    private val now = Instant.parse("2026-11-23T09:00:00Z")

    @Test
    fun etat_sain_en_semaine_donne_gold() {
        val s = MarketSelector.fromState("frxXAUUSD", true, now.epochSecond, true, now)
        assertEquals(MarketKind.GOLD, s.kind)
        assertEquals("frxXAUUSD", s.symbol)
    }

    @Test
    fun symbole_absent_et_deconnecte_est_indisponible() {
        assertTrue(MarketSelector.fromState(null, false, null, false, now).unavailable)
    }

    @Test
    fun tick_ancien_rend_le_marche_indisponible() {
        val s = MarketSelector.fromState("frxXAUUSD", true, now.epochSecond - 300, true, now)
        assertTrue(s.unavailable)
        assertTrue(s.reason.contains("p\u00e9rim\u00e9es"))
    }

    @Test
    fun week_end_ferme_sans_cfd_verifie_est_indisponible() {
        val samedi = Instant.parse("2026-11-28T09:00:00Z")
        val s = MarketSelector.fromState("frxXAUUSD", false, samedi.epochSecond - 3600, true, samedi)
        assertTrue(s.unavailable)
        assertEquals("MARCH\u00c9 INDISPONIBLE", s.label)
    }

    @Test
    fun aucun_cfd_n_est_jamais_invente() {
        val samedi = Instant.parse("2026-11-28T09:00:00Z")
        val s = MarketSelector.fromState("frxXAUUSD", false, null, true, samedi)
        assertEquals(MarketKind.NONE, s.kind)
        assertEquals(null, s.symbol)
    }
}
