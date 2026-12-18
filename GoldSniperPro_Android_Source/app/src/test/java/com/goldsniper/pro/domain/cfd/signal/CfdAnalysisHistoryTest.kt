package com.goldsniper.pro.domain.cfd.signal

import com.goldsniper.pro.marketdata.Timeframe
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 18.9 : historique, anti-doublon, export CSV, persistance. */
class CfdAnalysisHistoryTest {

    private val symbols = listOf("R_10", "R_25", "R_50", "R_75", "R_100", "BOOM500", "BOOM1000", "CRASH500", "CRASH1000")
    private val timeframes = listOf(Timeframe.M1, Timeframe.M5, Timeframe.M15, Timeframe.H1)

    private fun signal(symbol: String, tf: Timeframe) = CfdSignal(
        symbol = symbol, timeframe = tf, state = CfdSignalState.WAIT, direction = CfdDirection.NONE,
        score = 0, reasons = emptyList(), blockers = listOf("profil non calibré"),
    )

    @Test
    fun les_36_combinaisons_sont_enregistrees() {
        val history = CfdAnalysisHistory()
        var t = 1_000L
        symbols.forEach { s -> timeframes.forEach { tf ->
            assertTrue(history.record(signal(s, tf), "DERIV_API_PUBLIC", t++, "2000 barre(s)"))
        } }
        assertEquals(36, history.all().size)
        assertEquals(36, history.all().map { it.symbol + it.timeframe }.distinct().size)
    }

    @Test
    fun une_meme_analyse_n_est_jamais_enregistree_deux_fois() {
        val history = CfdAnalysisHistory()
        assertTrue(history.record(signal("R_50", Timeframe.M5), "DERIV_API_PUBLIC", 1_000L, "2000 barre(s)"))
        assertFalse(history.record(signal("R_50", Timeframe.M5), "DERIV_API_PUBLIC", 1_000L, "2000 barre(s)"))
        assertEquals(1, history.all().size)
    }

    @Test
    fun l_export_csv_est_utf8_avec_bom_et_point_virgule() {
        val history = CfdAnalysisHistory()
        history.record(signal("R_50", Timeframe.M5), "DERIV_API_PUBLIC", 1_700_000_000L, "2000 barre(s)")
        history.record(signal("BOOM500", Timeframe.H1), "DERIV_API_PUBLIC", 1_700_000_300L, "2000 barre(s)")
        val csv = history.toCsv()
        val lines = csv.trim().lines()

        assertTrue("BOM absent", csv.startsWith("\uFEFF"))
        assertEquals(3, lines.size)
        assertTrue(lines[0].contains("instrument;timeframe;direction;etat"))
        assertTrue(lines[1].contains("R_50"))
        assertTrue(lines[1].contains("DERIV_API_PUBLIC"))
        assertTrue(lines[2].contains("BOOM500"))
        assertTrue(lines[1].endsWith("\"NON\""))
    }

    @Test
    fun une_analyse_sans_donnees_reste_exportable() {
        val history = CfdAnalysisHistory()
        history.record(signal("CRASH500", Timeframe.M1), "DERIV_API_PUBLIC", 1_700_000_000L, "0 barre")
        val csv = history.toCsv()
        assertTrue(csv.contains("0 barre"))
        assertTrue(csv.contains("CRASH500"))
    }

    @Test
    fun l_historique_survit_a_un_redemarrage() {
        val store = InMemoryCfdHistoryStore()
        val premiere = CfdAnalysisHistory(store)
        premiere.record(signal("R_75", Timeframe.M15), "DERIV_API_PUBLIC", 1_700_000_000L, "2000 barre(s)")

        // Nouvelle instance = redémarrage de l'application : les données doivent être relues.
        val apresRedemarrage = CfdAnalysisHistory(store)
        assertEquals(1, apresRedemarrage.all().size)
        assertEquals("R_75", apresRedemarrage.all().first().symbol)
        assertTrue(apresRedemarrage.toCsv().contains("R_75"))
    }

    @Test
    fun l_historique_est_borne_sans_perdre_l_export() {
        val history = CfdAnalysisHistory(maxRecords = 10)
        repeat(15) { i ->
            history.record(signal("R_50", Timeframe.M5), "DERIV_API_PUBLIC", 1_000L + i, "2000 barre(s)")
        }
        assertEquals(10, history.all().size)
        assertEquals(11, history.toCsv().trim().lines().size)
    }

    @Test
    fun un_enregistrement_n_est_jamais_executable() {
        val history = CfdAnalysisHistory()
        history.record(signal("R_50", Timeframe.M5), "DERIV_API_PUBLIC", 1_000L, "2000 barre(s)")
        assertFalse(history.all().first().executable)
        assertTrue(history.toCsv().contains("NON"))
    }

    @Test
    fun l_objet_global_cfd_history_ne_touche_pas_au_gold() {
        CfdHistory.attach(InMemoryCfdHistoryStore())
        CfdHistory.record(signal("R_10", Timeframe.M5), "DERIV_API_PUBLIC", 1_000L, "2000 barre(s)")
        assertEquals(1, CfdHistory.all().size)
        assertFalse(CfdHistory.all().first().executable)
    }
}
