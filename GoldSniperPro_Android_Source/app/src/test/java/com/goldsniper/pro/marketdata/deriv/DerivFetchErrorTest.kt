package com.goldsniper.pro.marketdata.deriv

import com.goldsniper.pro.marketdata.HistoryStore
import com.goldsniper.pro.marketdata.Timeframe
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.concurrent.RejectedExecutionException

/** LOT 18.4.1 : une erreur d'exécuteur ne doit plus être présentée comme une erreur réseau. */
class DerivFetchErrorTest {

    @Test
    fun rejected_execution_est_classee_executeur() {
        val e = DerivFetchException.classify(RejectedExecutionException("executor rejected"))
        assertEquals(DerivFetchException.Kind.EXECUTOR, e.kind)
        assertEquals("exécuteur", e.label)
    }

    @Test
    fun timeout_connexion_et_websocket_sont_distingues() {
        assertEquals(DerivFetchException.Kind.TIMEOUT, DerivFetchException.classify(SocketTimeoutException()).kind)
        assertEquals(DerivFetchException.Kind.CONNECTION, DerivFetchException.classify(UnknownHostException("x")).kind)
        assertEquals(DerivFetchException.Kind.CONNECTION, DerivFetchException.classify(ConnectException("x")).kind)
        assertEquals(DerivFetchException.Kind.WEBSOCKET, DerivFetchException.classify(IllegalStateException("boom")).kind)
    }

    @Test
    fun une_erreur_deja_typee_n_est_pas_retransformee() {
        val original = DerivFetchException(DerivFetchException.Kind.API, "invalid symbol")
        assertEquals(original, DerivFetchException.classify(original))
    }

    @Test
    fun le_collecteur_n_appelle_plus_cela_une_erreur_reseau() = runBlocking {
        val fetcher = DerivCandleFetcher { _, _, _, _ ->
            throw RejectedExecutionException("executor rejected")
        }
        val report = DerivPublicCollector(fetcher, HistoryStore()).collect("R_50", Timeframe.M5)

        assertEquals("erreur d'exécuteur (bug applicatif)", report.stopReason)
        assertTrue("message attendu avec 'exécuteur', obtenu : ${report.error}", report.error!!.contains("exécuteur"))
        assertTrue(!report.error!!.contains("réseau"))
        assertEquals(0, report.stored)
        assertEquals("INUTILISABLE", report.verdict)
    }

    @Test
    fun une_coupure_reseau_reste_une_coupure_reseau() = runBlocking {
        val fetcher = DerivCandleFetcher { _, _, _, _ -> throw UnknownHostException("pas de DNS") }
        val report = DerivPublicCollector(fetcher, HistoryStore()).collect("R_50", Timeframe.M5)

        assertEquals("interruption réseau", report.stopReason)
        assertTrue(report.error!!.startsWith("connexion"))
    }
}
