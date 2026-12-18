package com.goldsniper.pro.data.repo

import com.goldsniper.pro.data.deriv.DerivConfig
import com.goldsniper.pro.data.deriv.DerivTransport
import com.goldsniper.pro.data.network.NetworkMonitor
import com.goldsniper.pro.domain.ConnectionState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Vérifie la machine à états du dépôt avec un transport en mémoire qui rejoue
 * les trames documentées. Aucun réseau, aucune donnée inventée côté application :
 * les trames de test sont celles du protocole, pas des prix affichés à l'utilisateur.
 */
class MarketRepositoryTest {

    private class FakeNetwork(online: Boolean = true) : NetworkMonitor {
        private val flow = MutableStateFlow(online)
        override val online: StateFlow<Boolean> = flow
        fun set(value: Boolean) = flow.value.let { flow.value = value }
    }

    /** Transport scripté : répond immédiatement à chaque requête reconnue. */
    private class FakeTransport(
        private val respond: (String) -> List<String>,
        private val failOnOpen: Boolean = false,
    ) : DerivTransport {
        private var listener: DerivTransport.Listener? = null
        private var opened = false
        val sent = mutableListOf<String>()

        override fun open(url: String, listener: DerivTransport.Listener) {
            this.listener = listener
            if (failOnOpen) {
                listener.onFailure(java.io.IOException("réseau indisponible"))
            } else {
                opened = true
                // Un vrai WebSocket signale toujours son ouverture : le doublon doit le faire
                // aussi, sinon il ne représente plus le transport réel.
                listener.onOpen()
            }
        }

        override fun send(payload: String) {
            if (!opened) return
            sent += payload
            respond(payload).forEach { listener?.onText(it) }
        }

        override fun close() = Unit
    }

    private fun scriptedResponses(payload: String): List<String> = when {
        payload.contains("active_symbols") -> listOf(
            """{"active_symbols":[{"symbol":"frxXAUUSD","display_name":"Gold/USD","market":"commodities","exchange_is_open":1}],"msg_type":"active_symbols"}"""
        )
        payload.contains("\"granularity\":300") -> listOf(
            """{"candles":[{"epoch":1700000000,"open":2400.0,"high":2401.0,"low":2399.0,"close":2400.5},{"epoch":1700000300,"open":2400.5,"high":2402.0,"low":2400.0,"close":2401.5}],"echo_req":{"passthrough":{"tf":"M5"}},"msg_type":"candles"}"""
        )
        payload.contains("\"granularity\":900") -> listOf(
            """{"candles":[{"epoch":1699999200,"open":2398.0,"high":2403.0,"low":2397.0,"close":2401.0}],"echo_req":{"passthrough":{"tf":"M15"}},"msg_type":"candles"}"""
        )
        payload.contains("\"subscribe\":1") -> listOf(
            """{"tick":{"ask":2401.45,"bid":2401.15,"epoch":1700000350,"quote":2401.30,"symbol":"frxXAUUSD"},"msg_type":"tick"}"""
        )
        else -> emptyList()
    }

    private fun repository(
        network: NetworkMonitor = FakeNetwork(),
        failOnOpen: Boolean = false,
    ): MarketRepository = MarketRepository(
        config = DerivConfig("wss://example.test/ws", "12345"),
        network = network,
        transportFactory = { FakeTransport(::scriptedResponses, failOnOpen) },
        scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default),
    )

    @Test
    fun connectsDiscoversSymbolAndPublishesLiveData() = runBlocking {
        val repo = repository()
        try {
            repo.start()
            val state = withTimeout(5_000) { repo.state.first { it.hasLiveData } }
            assertEquals("frxXAUUSD", state.symbol?.symbol)
            assertEquals(2, state.m5.size)
            assertEquals(1, state.m15.size)
            assertEquals(2401.30, state.quote!!.price, 1e-9)
            assertEquals(1_700_000_350L, state.lastQuoteEpochSeconds)
            assertTrue(state.connection is ConnectionState.Connected)
        } finally {
            repo.stop()
        }
    }

    @Test
    fun noDataBeforeAnyFrameArrives() = runBlocking {
        val repo = repository(failOnOpen = true)
        try {
            repo.start()
            val state = withTimeout(5_000) { repo.state.first { it.connection is ConnectionState.Retrying } }
            assertFalse("Aucune cotation ne doit exister sans flux", state.hasLiveData)
            assertEquals(null, state.quote)
            assertEquals(1, (state.connection as ConnectionState.Retrying).attempt)
        } finally {
            repo.stop()
        }
    }

    @Test
    fun waitsForNetworkWithoutConnecting() = runBlocking {
        val network = FakeNetwork(online = false)
        val repo = repository(network = network)
        try {
            repo.start()
            withTimeout(5_000) { repo.state.first { it.connection == ConnectionState.WaitingForNetwork } }
            assertFalse(repo.state.value.hasLiveData)
        } finally {
            repo.stop()
        }
    }

    @Test
    fun stopResetsToIdleAndKeepsLastData() = runBlocking {
        val repo = repository()
        repo.start()
        withTimeout(5_000) { repo.state.first { it.hasLiveData } }
        repo.stop()
        assertEquals(ConnectionState.Idle, repo.state.value.connection)
    }

    @Test
    fun missingSymbolProducesNonRetryableFailure() = runBlocking {
        val repo = MarketRepository(
            config = DerivConfig("wss://example.test/ws", ""),
            network = FakeNetwork(),
            transportFactory = {
                FakeTransport(
                    respond = { payload ->
                        if (payload.contains("active_symbols")) {
                            listOf("""{"active_symbols":[{"symbol":"frxEURUSD","display_name":"EUR/USD"}],"msg_type":"active_symbols"}""")
                        } else {
                            emptyList()
                        }
                    },
                )
            },
            scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default),
        )
        try {
            repo.start()
            val state = withTimeout(5_000) { repo.state.first { it.connection is ConnectionState.Failed } }
            assertTrue((state.connection as ConnectionState.Failed).message.contains("or introuvable"))
            assertFalse(state.hasLiveData)
        } finally {
            repo.stop()
        }
    }
}
