package com.goldsniper.pro.domain.market

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/** LOT 15 : selection automatique GOLD / Volatility, sans instrument invente. */
class MarketSelectorTest {

    private fun at(iso: String) = Instant.parse(iso)

    private fun state(
        symbol: String = MarketSelector.GOLD_SYMBOL,
        label: String = MarketSelector.GOLD_LABEL,
        open: Boolean = true,
        tick: Long? = 1_795_700_000L,
        connected: Boolean = true,
    ) = InstrumentState(symbol, label, open, tick, connected)

    @Test
    fun en_semaine_gold_est_choisi() {
        val now = at("2026-11-23T09:00:00Z")
        val s = MarketSelector.select(now, state(tick = now.epochSecond))
        assertEquals(MarketKind.GOLD, s.kind)
        assertEquals(MarketSelector.GOLD_SYMBOL, s.symbol)
    }

    @Test
    fun samedi_sans_indice_verifie_le_marche_est_indisponible() {
        val now = at("2026-11-28T09:00:00Z")
        val s = MarketSelector.select(now, state(open = false, tick = now.epochSecond - 3600))
        assertTrue(s.unavailable)
        assertEquals("MARCHE INDISPONIBLE".replace("MARCHE", "MARCH\u00c9"), s.label)
        assertTrue(s.reason.contains("aucun indice Volatility"))
    }

    @Test
    fun dimanche_gold_encore_ouvert_reste_prioritaire() {
        val now = at("2026-11-29T22:30:00Z")
        assertEquals(MarketKind.GOLD, MarketSelector.select(now, state(tick = now.epochSecond)).kind)
    }

    @Test
    fun cotations_perimees_ne_sont_jamais_selectionnees() {
        val now = at("2026-11-23T09:00:00Z")
        val s = MarketSelector.select(now, state(tick = now.epochSecond - 600))
        assertTrue(s.unavailable)
        assertTrue(s.reason.contains("p\u00e9rim\u00e9es"))
    }

    @Test
    fun connexion_interrompue_ne_selectionne_rien() {
        val now = at("2026-11-23T09:00:00Z")
        val s = MarketSelector.select(now, state(connected = false, tick = now.epochSecond))
        assertTrue(s.unavailable)
        assertTrue(s.reason.contains("connexion"))
    }

    @Test
    fun marche_ferme_ne_selectionne_rien() {
        val now = at("2026-11-23T09:00:00Z")
        val s = MarketSelector.select(now, state(open = false, tick = now.epochSecond))
        assertTrue(s.unavailable)
        assertTrue(s.reason.contains("ferm\u00e9"))
    }

    @Test
    fun un_indice_verifie_est_utilise_le_week_end() {
        val now = at("2026-11-28T09:00:00Z")
        val vol = state("R_50", "Volatility 50", open = true, tick = now.epochSecond)
        val s = MarketSelector.select(now, state(open = false, tick = null), listOf(vol))
        assertEquals(MarketKind.VOLATILITY, s.kind)
        assertEquals("R_50", s.symbol)
    }

    @Test
    fun retour_a_gold_quand_la_semaine_recommence() {
        val dimanche = at("2026-11-29T09:00:00Z")
        val lundi = at("2026-11-30T00:30:00Z")
        val vol = state("R_50", "Volatility 50", tick = dimanche.epochSecond)
        assertEquals(MarketKind.VOLATILITY, MarketSelector.select(dimanche, state(open = false), listOf(vol)).kind)
        assertEquals(MarketKind.GOLD, MarketSelector.select(lundi, state(tick = lundi.epochSecond), listOf(vol)).kind)
    }

    @Test
    fun heure_affichee_a_antananarivo() {
        val s = MarketSelector.select(at("2026-11-23T09:00:00Z"), state(tick = at("2026-11-23T09:00:00Z").epochSecond))
        assertTrue(s.localTime.startsWith("12:00"))
        assertTrue(s.localTime.contains("Antananarivo"))
    }

    @Test
    fun changement_de_journee_au_minuit_local() {
        val vendredi = MarketSelector.select(at("2026-11-27T20:59:00Z"), state(tick = at("2026-11-27T20:59:00Z").epochSecond))
        val samedi = MarketSelector.select(at("2026-11-27T21:01:00Z"), state(open = false, tick = null))
        assertEquals(MarketKind.GOLD, vendredi.kind)
        assertTrue(samedi.unavailable)
    }

    @Test
    fun riskgate_independant_par_instrument() {
        val now = at("2026-11-23T09:00:00Z")
        assertEquals(MarketKind.GOLD, MarketSelector.select(now, state(tick = now.epochSecond)).kind)
        assertTrue(MarketSelector.select(now, state(tick = now.epochSecond - 900)).unavailable)
    }
}
