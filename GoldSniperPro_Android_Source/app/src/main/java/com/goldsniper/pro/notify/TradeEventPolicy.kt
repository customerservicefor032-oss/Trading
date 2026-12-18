package com.goldsniper.pro.notify

import com.goldsniper.pro.domain.DataHealth
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.domain.health
import com.goldsniper.pro.domain.journal.SignalStatus
import com.goldsniper.pro.engine.Signal
import com.goldsniper.pro.engine.SignalDirection
import com.goldsniper.pro.engine.SignalPhase
import com.goldsniper.pro.engine.SignalProgress

enum class TradeEventKind {
    NEW_SIGNAL,
    ACTIVATED,
    TP1,
    TP2,
    TP3,
    SL,
    EXPIRED,
    INVALIDATED,
}

/**
 * Événement confirmé par le moteur, prêt à être notifié.
 *
 * `price` est toujours un prix réel : niveau du signal pour les jalons, cotation
 * réellement reçue pour une expiration ou une invalidation. Aucun prix n'est inventé.
 */
data class TradeEvent(
    val kind: TradeEventKind,
    val signalKey: String,
    val symbol: String,
    /** Timeframe du signal (« M5 » / « M15 ») ; vide si l'événement n'en porte pas. */
    val timeframe: String = "",
    val direction: SignalDirection,
    val price: Double,
    val entry: Double,
    val stopLoss: Double,
    val tp1: Double,
    val tp2: Double,
    val tp3: Double,
    val score: Int,
    val occurredAtEpochSeconds: Long,
) {
    val isBuy: Boolean get() = direction == SignalDirection.BUY
}

/**
 * Décide quels événements méritent une notification.
 *
 * Règles :
 * - aucune notification si la cotation ou les bougies sont périmées ;
 * - un événement n'est émis qu'une fois par signal (jalons du suivi, monotones) ;
 * - un état déjà enregistré dans le journal (au redémarrage du service) sert de point
 *   de départ : rien n'est renotifié ;
 * - l'expiration et l'invalidation n'arrivent qu'une fois le signal hors de sa fenêtre.
 */
class TradeEventPolicy {

    private var signalKey: String? = null
    private var last: SignalProgress? = null
    private val emitted = mutableSetOf<String>()

    /**
     * Pourquoi la dernière évaluation n'a produit aucun événement. Sans cette valeur, une
     * alerte manquante était indistinguable d'une absence de signal.
     */
    var lastSkipReason: String? = null
        private set

    /**
     * Reprend le suivi à partir du statut déjà enregistré en base, pour un signal donné.
     * Les événements déjà survenus ne sont pas renotifiés après un redémarrage.
     */
    fun seed(signalKey: String, status: SignalStatus) {
        val progress = when (status) {
            SignalStatus.PENDING -> SignalProgress(SignalPhase.PENDING)
            SignalStatus.ACTIVE -> SignalProgress(SignalPhase.ACTIVE, entryReached = true)
            SignalStatus.TP1 -> SignalProgress(SignalPhase.ACTIVE, entryReached = true, tp1Hit = true)
            SignalStatus.TP2 ->
                SignalProgress(SignalPhase.ACTIVE, entryReached = true, tp1Hit = true, tp2Hit = true)
            SignalStatus.TP3 ->
                SignalProgress(
                    SignalPhase.FINISHED_TP3,
                    entryReached = true,
                    tp1Hit = true,
                    tp2Hit = true,
                    tp3Hit = true,
                )
            SignalStatus.SL -> SignalProgress(SignalPhase.FINISHED_SL, entryReached = true, stopHit = true)
            SignalStatus.EXPIRED -> SignalProgress(SignalPhase.EXPIRED)
            SignalStatus.INVALIDATED -> SignalProgress(SignalPhase.INVALIDATED)
        }
        this.signalKey = signalKey
        last = progress
        emitted.clear()
    }

    fun reset() {
        signalKey = null
        last = null
        emitted.clear()
    }

    fun events(
        signal: Signal?,
        progress: SignalProgress?,
        market: MarketState,
        nowEpochSeconds: Long,
    ): List<TradeEvent> {
        if (signal == null || progress == null) {
            lastSkipReason = "aucun signal suivi"
            return emptyList()
        }
        val quotePrice = market.quote?.price
        if (!isFresh(market, nowEpochSeconds) || quotePrice == null) {
            lastSkipReason = if (quotePrice == null) {
                "aucune cotation reçue"
            } else {
                "données périmées (${market.health(nowEpochSeconds).name})"
            }
            return emptyList()
        }
        lastSkipReason = null

        val key = SignalPipelineKey.of(signal)
        if (key != signalKey) {
            // Nouveau signal : on repart de zéro pour lui.
            signalKey = key
            last = null
            emitted.clear()
        }
        val previous = last
        val result = ArrayList<TradeEvent>(3)

        if (previous == null) {
            result += event(TradeEventKind.NEW_SIGNAL, signal, signal.levels.entry, nowEpochSeconds)
        }

        if (progress.entryReached && previous?.entryReached != true) {
            result += event(TradeEventKind.ACTIVATED, signal, signal.levels.entry, nowEpochSeconds)
        }
        if (progress.tp1Hit && previous?.tp1Hit != true) {
            result += event(TradeEventKind.TP1, signal, signal.levels.tp1, nowEpochSeconds)
        }
        if (progress.tp2Hit && previous?.tp2Hit != true) {
            result += event(TradeEventKind.TP2, signal, signal.levels.tp2, nowEpochSeconds)
        }
        if (progress.tp3Hit && previous?.tp3Hit != true) {
            result += event(TradeEventKind.TP3, signal, signal.levels.tp3, nowEpochSeconds)
        }
        if (progress.stopHit && previous?.stopHit != true) {
            result += event(TradeEventKind.SL, signal, signal.levels.stopLoss, nowEpochSeconds)
        }
        if (progress.phase == SignalPhase.EXPIRED && previous?.phase != SignalPhase.EXPIRED) {
            result += event(TradeEventKind.EXPIRED, signal, quotePrice, nowEpochSeconds)
        }
        if (progress.phase == SignalPhase.INVALIDATED && previous?.phase != SignalPhase.INVALIDATED) {
            result += event(TradeEventKind.INVALIDATED, signal, quotePrice, nowEpochSeconds)
        }

        last = progress
        val unique = result.filter { emitted.add("$key:${it.kind}") }
        if (unique.isEmpty()) {
            lastSkipReason = "événement déjà notifié"
            return emptyList()
        }
        // Un signal clos ne produit plus rien ensuite.
        return unique
    }

    /** Même règle que l'interface : seule une donnée fraîche autorise une alerte. */
    private fun isFresh(market: MarketState, now: Long): Boolean =
        market.health(now) == DataHealth.LIVE

    private fun event(
        kind: TradeEventKind,
        signal: Signal,
        price: Double,
        now: Long,
    ) = TradeEvent(
        kind = kind,
        signalKey = SignalPipelineKey.of(signal),
        symbol = signal.symbol,
        direction = signal.direction,
        price = price,
        entry = signal.levels.entry,
        stopLoss = signal.levels.stopLoss,
        tp1 = signal.levels.tp1,
        tp2 = signal.levels.tp2,
        tp3 = signal.levels.tp3,
        score = signal.score.total,
        occurredAtEpochSeconds = now,
    )
}

/** Identité stable d'un signal, partagée par le journal et les notifications. */
object SignalPipelineKey {
    fun of(signal: Signal): String = "${signal.triggerCandleEpochSeconds}:${signal.direction}"
}
