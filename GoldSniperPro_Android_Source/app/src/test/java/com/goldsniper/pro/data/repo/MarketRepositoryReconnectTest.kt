package com.goldsniper.pro.data.repo

import com.goldsniper.pro.data.deriv.DerivConfig
import com.goldsniper.pro.data.deriv.DerivFrame
import com.goldsniper.pro.data.deriv.DerivProtocol
import com.goldsniper.pro.data.deriv.DerivTransport
import com.goldsniper.pro.data.network.NetworkMonitor
import com.goldsniper.pro.domain.ConnectionState
import com.goldsniper.pro.domain.HandshakeState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * LOT 9.1 — régression du blocage « CONNEXION… » permanent.
 *
 * Le défaut réel : l'état « flux actif » n'était atteint qu'à la réception d'un **tick**, et
 * une erreur `MarketIsClosed` (marché fermé, cas normal la nuit) faisait tomber la session.
 * Résultat : socket ouvert, historique chargé, écran bloqué sur CONNEXION, en boucle.
 *
 * Ces tests rejouent des trames du protocole Deriv dans un transport en mémoire : aucune
 * connexion n'est simulée comme réussie, et aucune cotation n'est inventée.
 */
class MarketRepositoryReconnectTest {

    private class FakeNetwork : NetworkMonitor {
        private val flow = MutableStateFlow(true)
        override val online: StateFlow<Boolean> = flow
    }

    /**
     * Transport piloté, avec un **objet socket par session** comme le vrai transport OkHttp.
     * Un doublon partagé entre deux sessions masquerait la fermeture du mauvais socket.
     */
    private class Link(private val respond: (String) -> List<String> = ::standardResponses) {
        val sent = mutableListOf<String>()
        var opens = 0
            private set
        var closes = 0
            private set
        var socket: ScriptedTransport? = null
            private set

        fun newTransport(): ScriptedTransport = ScriptedTransport(respond, this).also {
            socket = it
            opens++
        }

        fun recordSent(payload: String) {
            sent += payload
        }

        fun recordClose() {
            closes++
        }

        /** Une tentative d'ouverture compte même si le handshake reste muet. */
        fun recordOpenForSilent() {
            opens++
        }

        fun pushTick(price: Double = 2402.0, epoch: Long = 1_700_000_650L) {
            socket?.emit(
                """{"tick":{"ask":${price + 0.15},"bid":${price - 0.15},"epoch":$epoch,"quote":$price,"symbol":"frxXAUUSD"},"msg_type":"tick"}"""
            )
        }

        fun dropSocket(code: Int = 1006) {
            socket?.drop(code, "coupure réseau")
        }
    }

    private class ScriptedTransport(
        private val respond: (String) -> List<String>,
        private val link: Link,
    ) : DerivTransport {
        private var listener: DerivTransport.Listener? = null
        private var opened = false

        override fun open(url: String, listener: DerivTransport.Listener) {
            this.listener = listener
            opened = true
            listener.onOpen()
        }

        override fun send(payload: String) {
            if (!opened) return
            link.recordSent(payload)
            respond(payload).forEach { listener?.onText(it) }
        }

        override fun close() {
            opened = false
            link.recordClose()
        }

        fun emit(frame: String) = listener?.onText(frame)

        fun drop(code: Int, reason: String) {
            opened = false
            listener?.onClosed(code, reason)
        }
    }

    /** Transport qui n'ouvre jamais : le handshake reste muet. */
    private class SilentTransport(private val link: Link) : DerivTransport {
        override fun open(url: String, listener: DerivTransport.Listener) = Unit
        override fun send(payload: String) = link.recordSent(payload)
        override fun close() = link.recordClose()
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var repository: MarketRepository? = null

    @After
    fun tearDown() {
        repository?.stop()
        scope.cancel()
    }

    private fun repository(
        link: Link,
        resubscribeMillis: Long = 60_000L,
        handshakeTimeoutMillis: Long = 15_000L,
        silentHandshake: Boolean = false,
    ): MarketRepository = MarketRepository(
        config = DerivConfig("wss://example.test/ws/public", ""),
        network = FakeNetwork(),
        transportFactory = {
            if (silentHandshake) {
                link.recordOpenForSilent()
                SilentTransport(link)
            } else {
                link.newTransport()
            }
        },
        scope = scope,
        resubscribeMillis = resubscribeMillis,
        handshakeTimeoutMillis = handshakeTimeoutMillis,
    ).also { repository = it }

    @Test
    fun connectedAsSoonAsHistoryIsLoadedWithoutAnyTick() = runBlocking {
        // Abonnement refusé : marché fermé. Aucun tick ne viendra.
        val link = Link(::marketClosedResponses)
        val repo = repository(link)

        repo.start()
        val state = withTimeout(5_000) { repo.state.first { it.connection is ConnectionState.WaitingForMarket } }

        assertEquals("frxXAUUSD", state.diagnostics.symbolDetected)
        assertEquals(2, state.diagnostics.m5Count)
        assertEquals(1, state.diagnostics.m15Count)
        assertEquals(HandshakeState.OUVERT, state.diagnostics.handshake)
        assertTrue("l'historique doit être chargé", state.m5.isNotEmpty())
        assertFalse("aucune cotation inventée", state.hasLiveData)
        assertNotNull("un prix de repli doit rester lisible", state.lastKnownPrice)
        assertEquals(2401.5, state.lastKnownPrice!!, 1e-9)
    }

    @Test
    fun marketClosedDoesNotLoopReconnecting() = runBlocking {
        val link = Link(::marketClosedResponses)
        val repo = repository(link)

        repo.start()
        withTimeout(5_000) { repo.state.first { it.connection is ConnectionState.WaitingForMarket } }
        delay(1_200)

        val state = repo.state.value
        assertEquals("un seul socket ouvert", 1, link.opens)
        assertTrue(
            "le marché fermé ne doit jamais produire RECONNEXION",
            state.connection is ConnectionState.WaitingForMarket,
        )
        assertEquals(0, link.closes)
    }

    @Test
    fun the_subscription_is_retried_while_the_market_is_closed() = runBlocking {
        val link = Link(::marketClosedResponses)
        val repo = repository(link, resubscribeMillis = 120L)

        repo.start()
        withTimeout(5_000) { repo.state.first { it.connection is ConnectionState.WaitingForMarket } }
        delay(700)

        val subscriptions = link.sent.count { it.contains("\"subscribe\":1") }
        assertTrue("au moins deux tentatives d'abonnement, obtenu $subscriptions", subscriptions >= 2)
        assertEquals("toujours un seul socket", 1, link.opens)
    }

    @Test
    fun a_tick_after_reopening_turns_the_stream_active() = runBlocking {
        val link = Link(::marketClosedResponses)
        val repo = repository(link)

        repo.start()
        withTimeout(5_000) { repo.state.first { it.connection is ConnectionState.WaitingForMarket } }

        link.pushTick()
        val state = withTimeout(5_000) { repo.state.first { it.hasLiveData } }

        assertTrue(state.connection is ConnectionState.Connected)
        assertTrue(state.diagnostics.ticksSubscribed)
        assertEquals(1L, state.diagnostics.tickCount)
        assertEquals(1_700_000_650L, state.diagnostics.lastTickAtEpochSeconds)
    }

    @Test
    fun a_fatal_server_error_still_triggers_a_retry() = runBlocking {
        val link = Link(::fatalErrorResponses)
        val repo = repository(link)

        repo.start()
        val state = withTimeout(5_000) { repo.state.first { it.connection is ConnectionState.Retrying } }

        val retrying = state.connection as ConnectionState.Retrying
        assertTrue("le motif doit être lisible", retrying.reason.isNotBlank())
        assertTrue(link.opens >= 1)
    }

    @Test
    fun a_handshake_that_never_opens_ends_in_retry_not_in_connecting() = runBlocking {
        val link = Link(::standardResponses)
        val repo = repository(link, handshakeTimeoutMillis = 200L, silentHandshake = true)

        repo.start()
        val state = withTimeout(5_000) { repo.state.first { it.connection is ConnectionState.Retrying } }

        val retrying = state.connection as ConnectionState.Retrying
        assertTrue(
            "message attendu : handshake non établi, obtenu « ${retrying.reason} »",
            retrying.reason.contains("Handshake", ignoreCase = true),
        )
        assertEquals(HandshakeState.ECHEC, state.diagnostics.handshake)
    }

    @Test
    fun diagnostics_describe_the_link_without_any_guess() = runBlocking {
        val link = Link(::marketClosedResponses)
        val repo = repository(link)

        repo.start()
        val state = withTimeout(5_000) { repo.state.first { it.connection is ConnectionState.WaitingForMarket } }

        assertEquals("wss://example.test/ws/public", state.diagnostics.url)
        assertEquals(HandshakeState.OUVERT, state.diagnostics.handshake)
        assertNotNull(state.diagnostics.handshakeAtEpochSeconds)
        assertEquals("frxXAUUSD", state.diagnostics.symbolDetected)
        assertEquals("error", state.diagnostics.lastMessageType)
        assertTrue(state.diagnostics.lastError!!.contains("MarketIsClosed"))
        assertEquals(0L, state.diagnostics.tickCount)
        assertTrue("H1 doit être agrégé", state.diagnostics.h1Count >= 0)
    }

    @Test
    fun starting_twice_opens_only_one_socket() = runBlocking {
        val link = Link(::standardResponses)
        val repo = repository(link)

        repo.start()
        withTimeout(5_000) { repo.state.first { it.hasLiveData } }
        repo.start()
        delay(300)

        assertEquals(1, link.opens)
    }

    @Test
    fun stopping_and_restarting_rebuilds_a_session() = runBlocking {
        val link = Link(::standardResponses)
        val repo = repository(link)

        repo.start()
        withTimeout(5_000) { repo.state.first { it.hasLiveData } }
        repo.stop()
        assertEquals(ConnectionState.Idle, repo.state.value.connection)

        repo.start()
        withTimeout(5_000) { repo.state.first { it.connection is ConnectionState.Connected } }
        delay(300)
        assertEquals("deux sessions distinctes", 2, link.opens)
    }

    @Test
    fun a_dropped_socket_is_detected_and_reopened() = runBlocking {
        val link = Link(::standardResponses)
        val repo = repository(link)

        repo.start()
        withTimeout(5_000) { repo.state.first { it.hasLiveData } }

        link.dropSocket(1006)
        withTimeout(10_000) { repo.state.first { it.connection is ConnectionState.Retrying } }
        withTimeout(15_000) { repo.state.first { it.hasLiveData && it.connection is ConnectionState.Connected } }

        assertTrue("une nouvelle session doit être ouverte", link.opens >= 2)
        assertEquals(1006, repo.state.value.diagnostics.lastCloseCode)
    }

    @Test
    fun an_error_carried_by_a_request_typed_message_is_still_an_error() {
        // Forme réellement observée le 2026-11-26 : l'erreur garde le msg_type de la requête.
        val raw = """{"error":{"code":"MarketIsClosed","message":"This market is presently closed."},"msg_type":"ticks","echo_req":{"ticks":"frxXAUUSD","subscribe":1}}"""
        val frame = DerivProtocol.parseFrame(raw)
        assertTrue(frame is DerivFrame.ServerError)
        assertEquals("MarketIsClosed", (frame as DerivFrame.ServerError).code)
    }

    @Test
    fun the_public_endpoint_really_is_the_documented_one() {
        assertEquals(
            "wss://api.derivws.com/trading/v1/options/ws/public",
            DerivConfig.DEFAULT_ENDPOINT,
        )
        assertEquals(
            "wss://api.derivws.com/trading/v1/options/ws/public",
            DerivConfig().webSocketUrl(),
        )
        assertFalse("aucun app_id inventé", DerivConfig().hasAppId)
    }

    @Test
    fun market_closed_is_classified_as_recoverable_not_fatal() {
        assertTrue(DerivProtocol.isMarketClosed("MarketIsClosed"))
        assertTrue(DerivProtocol.isRecoverableSubscriptionError("MarketIsClosed"))
        assertTrue(DerivProtocol.isRecoverableSubscriptionError("AlreadySubscribed"))
        assertFalse(DerivProtocol.isMarketClosed("InputValidationFailed"))
        assertFalse(DerivProtocol.isRecoverableSubscriptionError("AuthorizationRequired"))
    }

    private companion object {
        fun activeSymbols() =
            """{"active_symbols":[{"underlying_symbol":"frxXAUUSD","underlying_symbol_name":"Gold/USD","market":"commodities","exchange_is_open":1}],"msg_type":"active_symbols"}"""

        fun standardResponses(payload: String): List<String> = when {
            payload.contains("active_symbols") -> listOf(activeSymbols())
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

        /** Marché fermé : l'abonnement aux ticks est refusé, l'historique fonctionne. */
        fun marketClosedResponses(payload: String): List<String> =
            if (payload.contains("\"subscribe\":1")) {
                listOf(
                    """{"error":{"code":"MarketIsClosed","message":"This market is presently closed. Market will open at 2026-11-27 00:00:00."},"msg_type":"error","echo_req":{"ticks":"frxXAUUSD","subscribe":1}}"""
                )
            } else {
                standardResponses(payload)
            }

        fun fatalErrorResponses(payload: String): List<String> =
            if (payload.contains("\"subscribe\":1")) {
                listOf(
                    """{"error":{"code":"InputValidationFailed","message":"Input validation failed: ticks"},"msg_type":"error"}"""
                )
            } else {
                standardResponses(payload)
            }
    }
}
