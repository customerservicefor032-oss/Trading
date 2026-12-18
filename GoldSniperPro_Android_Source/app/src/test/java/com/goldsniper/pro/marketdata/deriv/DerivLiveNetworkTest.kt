package com.goldsniper.pro.marketdata.deriv

import com.goldsniper.pro.domain.instrument.DataSource
import com.goldsniper.pro.marketdata.HistoryStore
import com.goldsniper.pro.marketdata.SeriesKey
import com.goldsniper.pro.marketdata.Timeframe
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

/**
 * Test RÉEL sur l'API publique Deriv. Ignoré par défaut ; exécution explicite :
 *   DERIV_LIVE=1 ./gradlew :app:testDebugUnitTest --tests "*DerivLiveNetworkTest"
 */
class DerivLiveNetworkTest {

    private fun live() = assumeTrue(
        "test réseau désactivé (DERIV_LIVE=1 pour l'activer)",
        System.getenv("DERIV_LIVE") == "1",
    )

    @Test
    fun r_50_m5_requete_reelle_et_deuxieme_requete_sur_le_meme_client() = runBlocking {
        live()
        val fetcher = OkHttpDerivCandleFetcher()

        val first = fetcher.fetch("R_50", 300, null, 5)
        assertTrue("aucune bougie reçue", first.isNotEmpty())
        assertEquals(5, first.size)
        first.forEach {
            assertEquals("epoch non aligné sur 5 min : ${it.epochSeconds}", 0L, it.epochSeconds % 300)
            assertTrue(it.high >= it.low && it.close > 0.0)
        }

        // Régression LOT 18.4.1 : la 2ᵉ requête doit fonctionner sur le même fetcher.
        val oldest = first.minOf { it.epochSeconds }
        val second = fetcher.fetch("R_50", 300, oldest - 300, 5)
        assertTrue("2ᵉ requête vide : l'exécuteur est probablement arrêté", second.isNotEmpty())
        assertTrue(second.all { it.epochSeconds < oldest })
    }

    @Test
    fun collecte_complete_avec_ecriture_csv() = runBlocking {
        live()
        val store = HistoryStore()
        val collector = DerivPublicCollector(OkHttpDerivCandleFetcher(), store)
        val report = collector.collect("R_50", Timeframe.M5, targetBars = 600)

        assertTrue("aucune bougie stockée : ${report.error}", report.stored > 0)
        assertEquals(DataSource.DERIV_API_PUBLIC, report.key.source)
        assertEquals(report.stored, store.bars(SeriesKey("R_50", Timeframe.M5, DataSource.DERIV_API_PUBLIC)).size)

        val dir = File(System.getProperty("java.io.tmpdir"), "deriv_live")
        dir.deleteRecursively()
        val file = collector.writeCsv(report, dir)
        val lines = file.readLines()
        assertTrue(lines.first().startsWith("# source=DERIV_API_PUBLIC"))
        assertEquals(report.stored + 2, lines.size)
        dir.deleteRecursively()

        println("RÉEL → ${report.summary()}")
    }

    @Test
    fun reparation_du_trou_reel_de_r_50_m5() = runBlocking {
        live()
        val store = HistoryStore()
        val collector = DerivPublicCollector(OkHttpDerivCandleFetcher(), store)
        val first = collector.collect("R_50", Timeframe.M5, targetBars = 20_000)
        println("AVANT → ${first.summary()}")

        val repaired = collector.fillGaps(first)
        println("APRÈS → ${repaired.summary()}  (récupérées : ${repaired.filledByRepair})")

        // Aucune bougie n'est inventée : le total ne peut qu'augmenter du nombre réellement reçu.
        assertTrue(repaired.stored >= first.stored)
        assertEquals(repaired.stored, first.stored + repaired.filledByRepair)
        if (repaired.gaps == first.gaps) {
            assertTrue("le trou non récupérable doit rester signalé",
                repaired.stopReason.contains("confirmés côté API"))
        }
    }
}
