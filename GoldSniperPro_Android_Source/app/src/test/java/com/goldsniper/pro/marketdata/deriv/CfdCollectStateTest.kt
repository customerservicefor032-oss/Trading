package com.goldsniper.pro.marketdata.deriv

import com.goldsniper.pro.marketdata.Timeframe
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 18.4 : machine à états de la collecte (pause, reprise, annulation, verrou). */
class CfdCollectStateTest {

    @Test
    fun une_seule_collecte_a_la_fois() {
        val s = CfdCollectState()
        assertTrue(s.start(total = 4))
        assertFalse("une seconde collecte doit être refusée", s.start(total = 4))
        assertEquals(4, s.current.total)
    }

    @Test
    fun la_progression_est_visible() {
        val s = CfdCollectState()
        s.start(total = 2)
        s.onSeries("R_50", Timeframe.M5, done = 1)
        s.onPage(pages = 3, bars = 5_400, depthDays = 18.7, verdict = "BONNE", stopReason = "plus de données", error = null)

        assertEquals("R_50", s.current.symbol)
        assertEquals(Timeframe.M5, s.current.timeframe)
        assertEquals(3, s.current.pages)
        assertEquals(5_400, s.current.bars)
        assertEquals(18.7, s.current.depthDays, 1e-9)
        assertEquals("BONNE", s.current.verdict)
        assertEquals("1 / 2 séries", s.current.progressLabel)
    }

    @Test
    fun pause_puis_reprise() {
        val s = CfdCollectState()
        s.start(total = 1)
        assertTrue(s.pause())
        assertTrue(s.current.paused)
        assertFalse("pause deux fois sans effet", s.pause())
        assertTrue(s.resume())
        assertFalse(s.current.paused)
        assertFalse("reprise sans pause sans effet", s.resume())
    }

    @Test
    fun pause_sans_collecte_est_sans_effet() {
        val s = CfdCollectState()
        assertFalse(s.pause())
        assertFalse(s.resume())
    }

    @Test
    fun annulation_remet_l_etat_a_zero() {
        val s = CfdCollectState()
        s.start(total = 9)
        s.onSeries("R_10", Timeframe.H1, 1)
        s.cancel()

        assertFalse(s.current.running)
        assertFalse(s.current.paused)
        assertTrue(s.current.cancelled)
        assertEquals("annulé par l'utilisateur", s.current.stopReason)
    }

    @Test
    fun apres_annulation_une_nouvelle_collecte_est_possible() {
        val s = CfdCollectState()
        s.start(total = 1)
        s.cancel()
        assertTrue(s.start(total = 1))
    }

    @Test
    fun les_mises_a_jour_hors_collecte_sont_ignorees() {
        val s = CfdCollectState()
        s.onPage(pages = 10, bars = 999, depthDays = 5.0, verdict = "BONNE", stopReason = "", error = null)
        assertEquals(0, s.current.pages)
        assertEquals(0, s.current.bars)
    }

    @Test
    fun la_fin_efface_le_verrou() {
        val s = CfdCollectState()
        s.start(total = 1)
        s.finish()
        assertFalse(s.current.running)
        assertTrue(s.start(total = 1))
    }

    @Test
    fun l_etat_sauvegarde_permet_une_reprise_sans_promesse() {
        val s = CfdCollectState()
        s.restorePersisted("R_50", Timeframe.M5, bars = 5_400, pages = 3)

        assertEquals("R_50", s.current.symbol)
        assertEquals(5_400, s.current.bars)
        assertFalse("restaurer n'est pas reprendre", s.current.running)
        assertTrue(s.current.stopReason.contains("reprise depuis un état sauvegardé"))
    }

    @Test
    fun les_trous_sont_affiches_sans_etre_masques() {
        val s = CfdCollectState()
        s.start(total = 1)
        s.onGaps("02/11 12:55 → 02/11 13:05 (1 barre(s))")
        assertTrue(s.current.gapsText.contains("1 barre(s)"))
    }

    @Test
    fun les_syntheses_de_series_s_accumulent() {
        val s = CfdCollectState()
        s.start(total = 2)
        s.onSummary("R_10 M5 : 2000 bougies — BONNE")
        s.onSummary("R_25 M5 : 1999 bougies — ACCEPTABLE")
        assertEquals(2, s.current.lines.size)
        assertTrue(s.current.lines.last().contains("R_25"))
    }
}
