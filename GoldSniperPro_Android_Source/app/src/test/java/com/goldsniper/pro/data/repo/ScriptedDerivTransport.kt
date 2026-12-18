package com.goldsniper.pro.data.repo

import com.goldsniper.pro.data.deriv.DerivTransport
import com.goldsniper.pro.data.network.NetworkMonitor
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** Réseau piloté par le test. */
class FakeNetwork(online: Boolean = true) : NetworkMonitor {
    private val flow = MutableStateFlow(online)
    override val online: StateFlow<Boolean> = flow

    fun set(value: Boolean) {
        flow.value = value
    }
}

/**
 * Transport scripté : rejoue les trames documentées du protocole Deriv et compte
 * les ouvertures de connexion (pour détecter un double WebSocket).
 */
class ScriptedDerivTransport(
    private val respond: (String) -> List<String> = ::scriptedDerivResponses,
    /** Nombre d'ouvertures qui échouent avant que la connexion ne tienne. */
    private val failFirstOpens: Int = 0,
) : DerivTransport {

    private var listener: DerivTransport.Listener? = null
    private var opened = false

    var opens: Int = 0
        private set
    var closes: Int = 0
        private set

    override fun open(url: String, listener: DerivTransport.Listener) {
        this.listener = listener
        opens++
        if (opens <= failFirstOpens) {
            opened = false
            listener.onFailure(java.io.IOException("connexion interrompue (test)"))
            return
        }
        opened = true
        listener.onOpen()
    }

    override fun send(payload: String) {
        if (!opened) return
        respond(payload).forEach { listener?.onText(it) }
    }

    override fun close() {
        opened = false
        closes++
    }
}

/** Réponses minimales du protocole : symbole, bougies M5/M15, ticks. */
fun scriptedDerivResponses(payload: String): List<String> = when {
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
