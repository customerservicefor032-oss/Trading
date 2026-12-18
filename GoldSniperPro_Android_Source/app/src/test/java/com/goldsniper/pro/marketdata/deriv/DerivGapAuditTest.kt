package com.goldsniper.pro.marketdata.deriv

import com.goldsniper.pro.marketdata.HistoryStore
import com.goldsniper.pro.marketdata.Timeframe
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 18.4.2 : audit des trous — jamais fabriqués, jamais effacés du rapport. */
class DerivGapAuditTest {

    private fun c(e: Long) = DerivCandle(e, 10.0, 11.0, 9.0, 10.5)

    private fun page(start: Long, n: Int, step: Long = 300L) =
        (0 until n).map { c(start + it * step) }

    @Test
    fun un_seul_trou_est_localise_et_chiffre() = runBlocking {
        // 100 bougies M5 dont une manquante (index 50) -> 1 trou de 1 barre
        val base = 999_900L
        val complete = page(base, 100)
        val withHole = complete.filterIndexed { i, _ -> i != 50 }
        val report = DerivPublicCollector(DerivCandleFetcher { _, _, _, _ -> withHole }, HistoryStore())
            .collect("R_50", Timeframe.M5)

        assertEquals(99, report.stored)
        assertEquals(1, report.gaps)
        assertEquals(1, report.gapsList.size)
        assertEquals(base + 49 * 300, report.gapsList[0].afterEpoch)
        assertEquals(base + 51 * 300, report.gapsList[0].beforeEpoch)
        assertEquals(1, report.gapsList[0].missingBars)
        assertEquals(99.0, report.completenessPct, 0.01)
        assertTrue(report.verdict.contains("1 barre(s) manquante(s)"))
        assertTrue(report.verdict.contains("99.000"))
    }

    @Test
    fun un_trou_recuperable_est_comble_sans_invention() = runBlocking {
        val base = 999_900L
        val withHole = page(base, 100).filterIndexed { i, _ -> i != 50 }
        val store = HistoryStore()
        val collector = DerivPublicCollector(DerivCandleFetcher { _, _, _, _ -> withHole }, store)
        val first = collector.collect("R_50", Timeframe.M5)
        assertEquals(1, first.gaps)

        // Le second fetcher renvoie la bougie manquante : elle existe côté API.
        val repaired = DerivPublicCollector(
            DerivCandleFetcher { _, _, _, _ -> listOf(c(base + 50 * 300)) }, store,
        ).fillGaps(first)

        assertEquals(100, repaired.stored)
        assertEquals(0, repaired.gaps)
        assertEquals(1, repaired.filledByRepair)
        assertEquals("BONNE", repaired.verdict)
        assertTrue(repaired.stopReason.contains("comblés"))
    }

    @Test
    fun un_trou_absent_de_l_api_reste_signale() = runBlocking {
        val base = 999_900L
        val withHole = page(base, 100).filterIndexed { i, _ -> i != 50 }
        val store = HistoryStore()
        val first = DerivPublicCollector(DerivCandleFetcher { _, _, _, _ -> withHole }, store)
            .collect("R_50", Timeframe.M5)

        // L'API ne renvoie rien pour cet intervalle : la bougie n'existe pas.
        val after = DerivPublicCollector(DerivCandleFetcher { _, _, _, _ -> emptyList() }, store)
            .fillGaps(first)

        assertEquals(99, after.stored)
        assertEquals(1, after.gaps)
        assertEquals(0, after.filledByRepair)
        assertTrue(after.stopReason.contains("confirmés côté API"))
        assertTrue(after.verdict.contains("manquante"))
    }

    @Test
    fun une_serie_sans_trou_reste_bonne() = runBlocking {
        val report = DerivPublicCollector(DerivCandleFetcher { _, _, _, _ -> page(999_900L, 10) }, HistoryStore())
            .collect("R_50", Timeframe.M5)

        assertEquals(0, report.gaps)
        assertTrue(report.gapsList.isEmpty())
        assertEquals("BONNE", report.verdict)
        assertEquals(100.0, report.completenessPct, 0.001)
    }
}
