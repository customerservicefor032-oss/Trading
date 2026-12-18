package com.goldsniper.pro.data.repo

import com.goldsniper.pro.data.deriv.Backoff
import com.goldsniper.pro.data.deriv.DerivConfig
import com.goldsniper.pro.data.deriv.DerivFrame
import com.goldsniper.pro.data.deriv.DerivProtocol
import com.goldsniper.pro.data.deriv.DerivTransport
import com.goldsniper.pro.data.network.NetworkMonitor
import com.goldsniper.pro.domain.ConnectionState
import com.goldsniper.pro.domain.DerivDiagnostics
import com.goldsniper.pro.domain.HandshakeState
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.domain.SymbolInfo
import java.io.IOException
import kotlin.coroutines.cancellation.CancellationException
import kotlin.random.Random
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.ReceiveChannel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.withTimeout

/** Erreur de configuration : inutile de réessayer automatiquement. */
class DerivConfigurationException(message: String) : Exception(message)

/** Erreur renvoyée par le serveur Deriv, affichée telle quelle à l'utilisateur. */
class DerivServerException(message: String) : Exception(message)

/**
 * Gère la liaison avec la source de cotations : connexion, découverte du symbole,
 * chargement des bougies M5/M15, abonnement aux ticks, reconnexions avec temporisation
 * et mise en pause quand l'application passe en arrière-plan.
 *
 * Aucune donnée n'est fabriquée : tant que le flux n'a rien envoyé, l'état reste
 * sans cotation et l'interface affiche « DONNÉES NON CONNECTÉES ».
 */
class MarketRepository(
    private val config: DerivConfig,
    private val network: NetworkMonitor,
    private val transportFactory: () -> DerivTransport,
    private val scope: CoroutineScope,
    private val clock: () -> Long = { System.currentTimeMillis() / 1000 },
    private val random: Random = Random.Default,
    private val candleRefreshMillis: Long = 5 * 60 * 1000L,
    private val handshakeTimeoutMillis: Long = 15_000L,
    private val resubscribeMillis: Long = 60_000L,
) {

    private val _state = MutableStateFlow(
        MarketState(
            appIdConfigured = config.hasAppId,
            endpoint = config.endpoint,
            diagnostics = DerivDiagnostics(url = config.webSocketUrl()),
        )
    )
    val state: StateFlow<MarketState> = _state.asStateFlow()

    private var loopJob: Job? = null
    private var sessionTransport: DerivTransport? = null

    fun start() {
        if (loopJob?.isActive == true) return
        loopJob = scope.launch { connectionLoop() }
    }

    /** Coupe le flux : utilisé quand l'écran passe en arrière-plan (économie de batterie). */
    fun stop() {
        loopJob?.cancel()
        loopJob = null
        closeSession()
        _state.update { it.copy(connection = ConnectionState.Idle) }
    }

    /**
     * Ferme **un** transport, celui de la session concernée.
     *
     * La fermeture inconditionnelle du transport courant était une course : le `finally` de la
     * session précédente, exécuté après un `start()` immédiat, fermait le socket tout neuf.
     */
    private fun closeSession(transport: DerivTransport? = sessionTransport) {
        runCatching { transport?.close() }
        if (sessionTransport === transport) sessionTransport = null
    }

    private suspend fun connectionLoop() {
        var attempt = 0
        while (currentCoroutineContext().isActive) {
            if (!network.online.value) {
                _state.update { it.copy(connection = ConnectionState.WaitingForNetwork) }
                closeSession()
                network.online.first { it }
                continue
            }
            _state.update { it.copy(connection = ConnectionState.Connecting) }
            val failure = try {
                runSession()
                null
            } catch (cancellation: CancellationException) {
                throw cancellation
            } catch (error: Throwable) {
                error
            }

            if (failure == null) {
                attempt = 0
                continue
            }
            if (failure is DerivConfigurationException) {
                _state.update { it.copy(connection = ConnectionState.Failed(failure.message.orEmpty())) }
                return
            }
            attempt++
            val delayMillis = Backoff.delayMillis(attempt, random = random)
            _state.update {
                it.copy(
                    connection = ConnectionState.Retrying(
                        attempt = attempt,
                        nextRetryInSeconds = delayMillis / 1000,
                        reason = failure.message ?: "Connexion interrompue",
                    )
                )
            }
            delay(delayMillis)
        }
    }

    /**
     * Ouvre une session complète ; ne rend la main qu'en cas d'erreur (ou d'annulation).
     *
     * Trois étapes distinctes, chacune avec sa propre preuve de succès :
     * 1. handshake (attente explicite de `onOpen`, jamais de `send` avant) ;
     * 2. référence + historique (bougies effectivement reçues) ;
     * 3. flux temps réel (abonnement aux ticks).
     *
     * L'état « flux actif » ne dépend **pas** d'un tick : un marché fermé laisse le socket
     * ouvert et l'historique disponible, et affiche `MARCHÉ FERMÉ` au lieu de reconnecter.
     */
    private suspend fun runSession() {
        val frames = Channel<DerivFrame>(Channel.BUFFERED)
        val failure = CompletableDeferred<Throwable>()
        val opened = CompletableDeferred<Unit>()
        val transport = transportFactory()
        sessionTransport = transport

        transport.open(config.webSocketUrl(), object : DerivTransport.Listener {
            override fun onOpen() {
                opened.complete(Unit)
                updateDiagnostics {
                    it.copy(handshake = HandshakeState.OUVERT, handshakeAtEpochSeconds = clock())
                }
            }

            override fun onText(text: String) {
                val frame = DerivProtocol.parseFrame(text)
                updateDiagnostics {
                    it.copy(
                        lastMessageType = frame.let {
                            when (it) {
                                is DerivFrame.ActiveSymbols -> "active_symbols"
                                is DerivFrame.Candles -> "candles"
                                is DerivFrame.Tick -> "tick"
                                is DerivFrame.ServerError -> "error"
                                is DerivFrame.Other -> it.msgType ?: "?"
                            }
                        },
                        lastMessageAtEpochSeconds = clock(),
                    )
                }
                frames.trySend(frame)
            }

            override fun onFailure(error: Throwable) {
                updateDiagnostics {
                    it.copy(
                        lastError = error.message ?: error.javaClass.simpleName,
                        lastErrorAtEpochSeconds = clock(),
                        handshake = if (it.handshake == HandshakeState.OUVERT) {
                            HandshakeState.OUVERT
                        } else {
                            HandshakeState.ECHEC
                        },
                    )
                }
                opened.completeExceptionally(error)
                failure.complete(error)
            }

            override fun onClosed(code: Int, reason: String) {
                val suffix = if (reason.isBlank()) "" else " : $reason"
                updateDiagnostics {
                    it.copy(
                        lastCloseCode = code,
                        lastError = "Flux fermé (code $code)$suffix",
                        lastErrorAtEpochSeconds = clock(),
                    )
                }
                opened.completeExceptionally(IOException("Flux fermé (code $code)$suffix"))
                failure.complete(IOException("Flux fermé (code $code)$suffix"))
            }
        })

        try {
            // Un `send` avant l'ouverture serait perdu : on attend le 101 explicitement.
            // Un dépassement doit être une **erreur ordinaire**, pas une annulation : sinon la
            // boucle de reconnexion s'arrêtait et l'écran restait sur « CONNEXION… » à vie.
            try {
                withTimeout(handshakeTimeoutMillis) { opened.await() }
            } catch (timeout: TimeoutCancellationException) {
                val message = "Handshake WebSocket non établi en ${handshakeTimeoutMillis / 1000} s " +
                    "(${config.endpoint})"
                updateDiagnostics {
                    it.copy(
                        handshake = HandshakeState.ECHEC,
                        lastError = message,
                        lastErrorAtEpochSeconds = clock(),
                    )
                }
                throw IOException(message)
            }

            val symbols = awaitFrame(transport, frames, failure, DerivProtocol.activeSymbolsRequest()) {
                it as? DerivFrame.ActiveSymbols
            }.symbols

            val gold = DerivProtocol.selectGoldSymbol(symbols)
                ?: throw DerivConfigurationException(
                    "Symbole or introuvable dans la liste officielle Deriv (${symbols.size} symboles reçus)."
                )
            _state.update { it.copy(symbol = gold) }
            updateDiagnostics { it.copy(symbolDetected = gold.symbol) }

            loadCandles(frames, failure, transport, gold)

            // Historique réellement chargé : la session est utilisable même sans tick.
            val readyAt = clock()
            _state.update {
                if (it.connection is ConnectionState.Connected) {
                    it
                } else {
                    it.copy(connection = ConnectionState.Connected(readyAt))
                }
            }

            streamTicks(frames, failure, transport, gold)
        } finally {
            // Chaque session ferme **son** socket : une session annulée ne doit jamais
            // refermer celui de la session suivante (course constatée au redémarrage).
            closeSession(transport)
            frames.close()
        }
    }

    /**
     * Abonne le flux et le maintient. Un refus « marché fermé » n'interrompt pas la session :
     * l'abonnement est retenté à intervalle régulier et l'état passe `MARCHÉ FERMÉ`.
     */
    private suspend fun streamTicks(
        frames: ReceiveChannel<DerivFrame>,
        failure: CompletableDeferred<Throwable>,
        transport: DerivTransport,
        symbol: SymbolInfo,
    ) {
        transport.send(DerivProtocol.ticksSubscribeRequest(symbol.symbol))
        val refresher = scope.launch { refreshCandlesPeriodically(transport, symbol) }
        val resubscriber = scope.launch {
            while (currentCoroutineContext().isActive) {
                delay(resubscribeMillis)
                if (!_state.value.diagnostics.ticksSubscribed) {
                    transport.send(DerivProtocol.ticksSubscribeRequest(symbol.symbol))
                }
            }
        }
        try {
            consumeStream(frames, failure)
        } finally {
            refresher.cancel()
            resubscriber.cancel()
        }
    }

    private suspend fun loadCandles(
        frames: ReceiveChannel<DerivFrame>,
        failure: CompletableDeferred<Throwable>,
        transport: DerivTransport,
        symbol: SymbolInfo,
    ) {
        val m5 = awaitCandles(frames, failure, transport, symbol, DerivProtocol.GRANULARITY_M5, DerivProtocol.TAG_M5)
        _state.update { it.copy(m5 = m5) }
        val m15 = awaitCandles(frames, failure, transport, symbol, DerivProtocol.GRANULARITY_M15, DerivProtocol.TAG_M15)
        _state.update { it.copy(m15 = m15) }
        updateAggregateCounts(m5, m15)
    }

    /**
     * Compte les bougies réellement disponibles à chaque étage, y compris les agrégats H1/H4
     * du mode SCALPING M15 — c'est ce que l'écran Diagnostic affiche.
     */
    private fun updateAggregateCounts(
        m5: List<com.goldsniper.pro.domain.Candle>,
        m15: List<com.goldsniper.pro.domain.Candle>,
    ) {
        val h1 = com.goldsniper.pro.engine.analysis.CandleAggregator
            .aggregate(m15, DerivProtocol.GRANULARITY_M15.toLong(), 3_600L)
        val h4 = com.goldsniper.pro.engine.analysis.CandleAggregator
            .aggregate(h1, 3_600L, 14_400L)
        updateDiagnostics {
            it.copy(
                m5Count = m5.size,
                m15Count = m15.size,
                h1Count = h1.size,
                h4Count = h4.size,
            )
        }
    }

    private suspend fun awaitCandles(
        frames: ReceiveChannel<DerivFrame>,
        failure: CompletableDeferred<Throwable>,
        transport: DerivTransport,
        symbol: SymbolInfo,
        granularity: Int,
        tag: String,
    ): List<com.goldsniper.pro.domain.Candle> {
        val count = if (granularity == DerivProtocol.GRANULARITY_M15) {
            DerivProtocol.CANDLE_COUNT_M15
        } else {
            DerivProtocol.CANDLE_COUNT
        }
        val frame = awaitFrame(
            transport,
            frames,
            failure,
            DerivProtocol.candlesRequest(symbol.symbol, granularity, tag, count = count),
        ) { candidate ->
            (candidate as? DerivFrame.Candles)?.takeIf { it.tag == tag || it.tag == null }
        }
        if (frame.candles.isEmpty()) {
            throw DerivServerException("Aucune bougie reçue pour $tag.")
        }
        val closed = closedCandles(frame.candles, granularity)
        if (closed.isEmpty()) {
            throw DerivServerException(
                "Aucune bougie clôturée reçue pour $tag : l'horloge du téléphone est peut-être décalée."
            )
        }
        return closed
    }

    private suspend fun refreshCandlesPeriodically(transport: DerivTransport, symbol: SymbolInfo) {
        while (currentCoroutineContext().isActive) {
            delay(candleRefreshMillis)
            transport.send(
                DerivProtocol.candlesRequest(
                    symbol.symbol, DerivProtocol.GRANULARITY_M5, DerivProtocol.TAG_M5,
                    count = DerivProtocol.CANDLE_COUNT,
                )
            )
            transport.send(
                DerivProtocol.candlesRequest(
                    symbol.symbol, DerivProtocol.GRANULARITY_M15, DerivProtocol.TAG_M15,
                    count = DerivProtocol.CANDLE_COUNT_M15,
                )
            )
        }
    }

    private suspend fun consumeStream(
        frames: ReceiveChannel<DerivFrame>,
        failure: CompletableDeferred<Throwable>,
    ) {
        while (true) {
            when (val frame = nextFrame(frames, failure)) {
                is DerivFrame.Tick -> applyQuote(frame)
                is DerivFrame.Candles -> applyCandles(frame)
                is DerivFrame.ServerError -> handleServerError(frame)
                else -> Unit
            }
        }
    }

    private fun applyQuote(frame: DerivFrame.Tick) {
        // L'âge d'une cotation se mesure sur l'horloge locale : celle du téléphone peut
        // retarder de quelques secondes sur le serveur Deriv (âge négatif observé).
        val quote = frame.quote.copy(receivedAtEpochSeconds = clock())
        val now = clock()
        _state.update { current ->
            val connected = current.connection is ConnectionState.Connected
            current.copy(
                quote = quote,
                lastQuoteEpochSeconds = quote.epochSeconds,
                diagnostics = current.diagnostics.copy(
                    ticksSubscribed = true,
                    tickCount = current.diagnostics.tickCount + 1,
                    lastTickAtEpochSeconds = quote.epochSeconds,
                ),
                connection = if (connected) current.connection else ConnectionState.Connected(now),
            )
        }
    }

    /**
     * Une erreur de serveur n'est pas toujours une panne.
     *
     * `MarketIsClosed` (marché fermé, cas normal la nuit et le week-end) laissait la session
     * tomber puis se reconnecter sans fin : l'écran restait sur « CONNEXION… » alors que tout
     * fonctionnait sauf les ticks. Désormais cet état est nommé et l'abonnement est retenté.
     */
    private fun handleServerError(frame: DerivFrame.ServerError) {
        updateDiagnostics {
            it.copy(
                lastError = "${frame.code ?: "erreur"} : ${frame.message}",
                lastErrorAtEpochSeconds = clock(),
            )
        }
        if (DerivProtocol.isRecoverableSubscriptionError(frame.code)) {
            val closed = DerivProtocol.isMarketClosed(frame.code)
            _state.update { current ->
                current.copy(
                    diagnostics = current.diagnostics.copy(ticksSubscribed = false),
                    connection = if (closed) {
                        ConnectionState.WaitingForMarket(clock(), frame.message)
                    } else {
                        current.connection
                    },
                )
            }
            return
        }
        throw DerivServerException(frame.message)
    }

    private fun applyCandles(frame: DerivFrame.Candles) {
        if (frame.candles.isEmpty()) return
        val granularity = when (frame.tag) {
            DerivProtocol.TAG_M5 -> DerivProtocol.GRANULARITY_M5
            DerivProtocol.TAG_M15 -> DerivProtocol.GRANULARITY_M15
            else -> return
        }
        val closed = closedCandles(frame.candles, granularity)
        if (closed.isEmpty()) return
        when (frame.tag) {
            DerivProtocol.TAG_M5 -> _state.update { it.copy(m5 = closed) }
            DerivProtocol.TAG_M15 -> _state.update { it.copy(m15 = closed) }
            else -> Unit
        }
        val current = _state.value
        updateAggregateCounts(current.m5, current.m15)
    }

    /**
     * Ne garde que les bougies dont la fenêtre est terminée.
     *
     * La source renvoie la bougie en cours de formation comme dernière bougie : son
     * sommet et son creux bougent encore, et l'utiliser ferait repaint les signaux.
     */
    internal fun closedCandles(
        candles: List<com.goldsniper.pro.domain.Candle>,
        granularitySeconds: Int,
    ): List<com.goldsniper.pro.domain.Candle> {
        val now = clock()
        return candles
            .filter { it.epochSeconds + granularitySeconds <= now }
            .sortedBy { it.epochSeconds }
    }

    private inline fun updateDiagnostics(change: (DerivDiagnostics) -> DerivDiagnostics) {
        _state.update { it.copy(diagnostics = change(it.diagnostics)) }
    }

    private suspend fun <T : DerivFrame> awaitFrame(
        transport: DerivTransport,
        frames: ReceiveChannel<DerivFrame>,
        failure: CompletableDeferred<Throwable>,
        payload: String,
        timeoutMillis: Long = 20_000,
        accept: (DerivFrame) -> T?,
    ): T {
        transport.send(payload)
        try {
            return withTimeout(timeoutMillis) {
                var result: T? = null
                while (result == null) {
                    val frame = nextFrame(frames, failure)
                    if (frame is DerivFrame.ServerError) throw DerivServerException(frame.message)
                    result = accept(frame)
                }
                result
            }
        } catch (timeout: TimeoutCancellationException) {
            // Même raison que pour le handshake : une réponse absente est une panne réseau
            // ordinaire, elle doit être retentée, pas confondue avec un arrêt volontaire.
            throw IOException("Réponse Deriv absente après ${timeoutMillis / 1000} s")
        }
    }

    private suspend fun nextFrame(
        frames: ReceiveChannel<DerivFrame>,
        failure: CompletableDeferred<Throwable>,
    ): DerivFrame = select {
        frames.onReceive { it }
        failure.onAwait { throw it }
    }
}
