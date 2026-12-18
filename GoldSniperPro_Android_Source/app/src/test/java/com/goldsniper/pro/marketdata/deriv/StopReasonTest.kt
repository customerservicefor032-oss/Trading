package com.goldsniper.pro.marketdata.deriv

import com.goldsniper.pro.marketdata.HistoryStore
import com.goldsniper.pro.marketdata.Timeframe
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 18.4.4 : le motif d'arrêt doit refléter la réalité (10 pages ≠ limite de 500). */
class StopReasonTest {

    private fun c(e: Long) = DerivCandle(e, 10.0, 11.0, 9.0, 10.5)
    private fun page(start: Long, n: Int) = (0 until n).map { c(start + it * 300L) }

    @Test
    fun objectif_atteint_est_nomme_objectif_et_pas_limite_de_pages() = runBlocking {
        val fetcher = DerivCandleFetcher { _, _, _, _ -> page(999_900L, 2000) }
        val report = DerivPublicCollector(fetcher, HistoryStore()).collect("R_50", Timeframe.M5, targetBars = 2000)

        assertEquals(1, report.pages)
        assertEquals(2000, report.stored)
        assertEquals("objectif atteint (2000 bougies)", report.stopReason)
        assertTrue(!report.stopReason.contains("limite de pages"))
    }

    @Test
    fun la_limite_de_pages_reste_annoncee_quand_elle_est_atteinte() = runBlocking {
        val pages = (0..10).map { page(9_999_900L - it * 600_000L, 5) }
        var i = 0
        val fetcher = DerivCandleFetcher { _, _, _, _ -> pages.getOrElse(i++) { emptyList() } }
        val report = DerivPublicCollector(fetcher, HistoryStore(), maxPages = 3)
            .collect("R_50", Timeframe.M5, targetBars = 100_000)

        assertEquals(3, report.pages)
        assertEquals("limite de pages atteinte (3)", report.stopReason)
    }

    @Test
    fun les_dix_pages_reelles_ne_sont_pas_une_limite_de_500() = runBlocking {
        // Reproduit exactement le cas signalé : 10 pages de 2000 = 20000 bougies, objectif 20000.
        val pages = (0..10).map { page(9_999_900L - it * 600_000L, 2000) }
        var i = 0
        val fetcher = DerivCandleFetcher { _, _, _, _ -> pages.getOrElse(i++) { emptyList() } }
        val report = DerivPublicCollector(fetcher, HistoryStore()).collect("R_50", Timeframe.M5)

        assertEquals(10, report.pages)
        assertEquals(20_000, report.stored)
        assertEquals("objectif atteint (20000 bougies)", report.stopReason)
    }
}
