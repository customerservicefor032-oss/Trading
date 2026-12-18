package com.goldsniper.pro.marketdata.deriv

import com.goldsniper.pro.domain.instrument.DataSource
import com.goldsniper.pro.marketdata.HistoryStore
import com.goldsniper.pro.marketdata.SeriesKey
import com.goldsniper.pro.marketdata.Timeframe
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** LOT 18.3 : pagination, anti-boucle, coupure, reprise, doublons, provenance. */
class DerivPublicCollectorTest {

    private fun c(epoch: Long, close: Double = 10.5) = DerivCandle(epoch, 10.0, 11.0, 9.0, close)

    private fun page(startEpoch: Long, count: Int, step: Long = 60L): List<DerivCandle> =
        (0 until count).map { c(startEpoch + it * step) }

    /** Fetcher scripté : renvoie les pages dans l'ordre, peut échouer à la page N. */
    private class ScriptedFetcher(
        private val pages: List<List<DerivCandle>>,
        private val failAtPage: Int? = null,
    ) : DerivCandleFetcher {
        val requestedEnds = mutableListOf<Long?>()
        private var index = 0

        override suspend fun fetch(symbol: String, granularitySeconds: Int, endEpoch: Long?, count: Int): List<DerivCandle> {
            requestedEnds += endEpoch
            if (failAtPage != null && index == failAtPage) {
                index++
                throw IllegalStateException("réseau indisponible")
            }
            val page = pages.getOrElse(index) { emptyList() }
            index++
            return page
        }
    }

    @Test
    fun pagination_normale_jusqu_a_epuisement() = runBlocking {
        val fetcher = ScriptedFetcher(listOf(page(999_960, 3), page(999_960 - 180, 3), emptyList()))
        val store = HistoryStore()
        val report = DerivPublicCollector(fetcher, store).collect("R_50", Timeframe.M1)

        assertEquals(6, report.stored)
        assertEquals(3, report.pages)
        assertEquals("plus de données disponibles", report.stopReason)
        assertEquals(DataSource.DERIV_API_PUBLIC, report.key.source)
        assertEquals(6, store.bars(SeriesKey("R_50", Timeframe.M1, DataSource.DERIV_API_PUBLIC)).size)
    }

    @Test
    fun une_page_repete_arrete_immediatement_la_boucle() = runBlocking {
        val p = page(999_960, 3)
        val fetcher = ScriptedFetcher(listOf(p, p, p, p))
        val report = DerivPublicCollector(fetcher, HistoryStore()).collect("R_50", Timeframe.M1)

        assertEquals(2, report.pages)
        assertEquals(3, report.stored)
        assertEquals("page répétée (anti-boucle)", report.stopReason)
        assertEquals(3, report.duplicates)
    }

    @Test
    fun l_api_qui_renvoie_la_page_la_plus_recente_ne_boucle_pas() = runBlocking {
        // Reproduit le comportement réel mesuré : au-delà du début, l'API renvoie la page récente.
        val recent = page(1_999_920, 4)
        val older = page(1_999_920 - 240, 4)
        val fetcher = ScriptedFetcher(listOf(recent, older, recent, recent, recent))
        val report = DerivPublicCollector(fetcher, HistoryStore()).collect("R_100", Timeframe.M1)

        assertTrue("arrêt anti-boucle attendu, obtenu : ${report.stopReason}", report.stopReason.contains("anti-boucle"))
        assertEquals(8, report.stored)
        assertTrue(report.pages <= 3)
    }

    @Test
    fun la_date_la_plus_ancienne_qui_ne_recule_pas_arrete_la_boucle() = runBlocking {
        val fetcher = ScriptedFetcher(listOf(page(999_960, 2), page(1_999_920, 2)))
        val report = DerivPublicCollector(fetcher, HistoryStore()).collect("R_10", Timeframe.M1)

        assertEquals("la date la plus ancienne ne recule plus (anti-boucle)", report.stopReason)
        assertEquals(4, report.stored)
    }

    @Test
    fun une_coupure_reseau_conserve_les_donnees_deja_recues() = runBlocking {
        val fetcher = ScriptedFetcher(listOf(page(999_900, 3, 300), page(999_900 - 900, 3, 300)), failAtPage = 1)
        val store = HistoryStore()
        val report = DerivPublicCollector(fetcher, store).collect("BOOM1000", Timeframe.M5)

        assertEquals(3, report.stored)
        assertTrue(report.error!!.contains("réseau"))
        assertEquals("interruption réseau", report.stopReason)
        assertEquals("PARTIELLE", report.verdict)
        assertFalse(report.complete)
    }

    @Test
    fun la_reprise_repart_de_la_bougie_la_plus_ancienne() = runBlocking {
        val store = HistoryStore()
        val first = ScriptedFetcher(listOf(page(999_960, 3)), failAtPage = 1)
        DerivPublicCollector(first, store).collect("CRASH500", Timeframe.M1)

        val second = ScriptedFetcher(listOf(page(999_960 - 180, 3), emptyList()))
        val report = DerivPublicCollector(second, store).collect("CRASH500", Timeframe.M1)

        assertEquals(999_960L - 60L, second.requestedEnds.first())
        assertEquals(6, report.stored)
        assertEquals("plus de données disponibles", report.stopReason)
    }

    @Test
    fun les_doublons_sont_comptes_et_fusionnes() = runBlocking {
        val duplicated = page(999_960, 3) + page(999_960, 3)
        val report = DerivPublicCollector(ScriptedFetcher(listOf(duplicated)), HistoryStore())
            .collect("R_25", Timeframe.M1)

        assertEquals(3, report.stored)
        assertEquals(3, report.duplicates)
    }

    @Test
    fun une_bougie_incoherente_est_rejetee_et_comptee() = runBlocking {
        val bad = DerivCandle(999_960, 10.0, 9.0, 11.0, 10.0)   // high < low
        val zero = DerivCandle(1_000_020, 10.0, 11.0, 9.0, 0.0)   // clôture nulle
        val report = DerivPublicCollector(ScriptedFetcher(listOf(listOf(bad, zero, c(1_000_080)))), HistoryStore())
            .collect("R_75", Timeframe.M1)

        assertEquals(1, report.stored)
        assertEquals(2, report.invalid)
        assertEquals("PARTIELLE", report.verdict)
    }

    @Test
    fun une_bougie_non_alignee_sur_le_timeframe_est_rejetee() = runBlocking {
        val report = DerivPublicCollector(ScriptedFetcher(listOf(listOf(c(999_990)))), HistoryStore())
            .collect("R_50", Timeframe.M1)

        assertEquals(0, report.stored)
        assertEquals(1, report.invalid)
        assertEquals("INUTILISABLE", report.verdict)
    }

    @Test
    fun l_objectif_de_bougies_arrete_la_collecte() = runBlocking {
        val fetcher = ScriptedFetcher(listOf(page(999_960, 5), page(999_960 - 300, 5), page(999_960 - 600, 5)))
        val report = DerivPublicCollector(fetcher, HistoryStore()).collect("R_50", Timeframe.M1, targetBars = 6)

        assertTrue(report.stored >= 6)
        assertEquals(2, report.pages)
    }

    @Test
    fun la_limite_de_pages_empeche_toute_boucle_infinie() = runBlocking {
        val endless = (0..50).map { page(999_960L - it * 300L, 5) }
        val report = DerivPublicCollector(ScriptedFetcher(endless), HistoryStore(), maxPages = 4)
            .collect("R_50", Timeframe.M1)

        assertEquals(4, report.pages)
        assertEquals("limite de pages atteinte (4)", report.stopReason)
        assertEquals(20, report.stored)
    }

    @Test
    fun les_trous_sont_mesures_et_signales() = runBlocking {
        val troue = listOf(c(999_960), c(1_000_260))
        val report = DerivPublicCollector(ScriptedFetcher(listOf(troue)), HistoryStore())
            .collect("R_50", Timeframe.M1)

        assertEquals(4, report.gaps)
        assertTrue(report.verdict.startsWith("ACCEPTABLE"))
    }

    @Test
    fun une_reponse_vide_ne_produit_aucune_donnee() = runBlocking {
        val report = DerivPublicCollector(ScriptedFetcher(listOf(emptyList())), HistoryStore())
            .collect("stpRNG", Timeframe.M15)

        assertEquals(0, report.stored)
        assertNull(report.firstEpoch)
        assertEquals("INUTILISABLE", report.verdict)
    }

    @Test
    fun les_neuf_instruments_prioritaires_sont_collectes_separement() = runBlocking {
        val store = HistoryStore()
        DerivPublicCollector.PRIORITY_SYMBOLS.forEachIndexed { index, symbol ->
            val fetcher = ScriptedFetcher(listOf(page(999_900L - index * 9_000L, 3, 300)))
            DerivPublicCollector(fetcher, store).collect(symbol, Timeframe.M5)
        }
        assertEquals(9, DerivPublicCollector.PRIORITY_SYMBOLS.size)
        assertEquals(9, store.keys().size)
        store.keys().forEach {
            assertEquals(DataSource.DERIV_API_PUBLIC, it.source)
            assertEquals(Timeframe.M5, it.timeframe)
            assertEquals(3, store.bars(it).size)
        }
    }

    @Test
    fun le_csv_est_ecrit_atomiquement_avec_sa_provenance() = runBlocking {
        val store = HistoryStore()
        val collector = DerivPublicCollector(ScriptedFetcher(listOf(page(999_900, 2, 300))), store)
        val report = collector.collect("R_50", Timeframe.M5)
        val dir = File(System.getProperty("java.io.tmpdir"), "deriv_collector_test")
        dir.deleteRecursively()

        val file = collector.writeCsv(report, dir)
        val text = file.readText()

        assertTrue(text.startsWith("# source=DERIV_API_PUBLIC"))
        assertTrue(text.contains("epoch,open,high,low,close"))
        assertEquals(4, text.trim().lines().size)  // commentaire + entête + 2 bougies
        assertFalse(File(dir, "${file.name}.tmp").exists())
        dir.deleteRecursively()
        Unit
    }

    @Test
    fun la_profondeur_est_celle_reellement_obtenue() = runBlocking {
        val report = DerivPublicCollector(ScriptedFetcher(listOf(page(999_960, 1441))), HistoryStore())
            .collect("R_50", Timeframe.M1)

        assertEquals(1441, report.stored)
        assertEquals(1.0, report.depthDays, 0.01)
        assertTrue(report.summary().contains("1.0 j de profondeur"))
    }
}
