package com.goldsniper.pro.engine

import com.goldsniper.pro.domain.ConnectionState
import com.goldsniper.pro.domain.MarketState

/**
 * Chaîne « état du marché → signal → suivi », sans Android ni entrée/sortie.
 *
 * Elle ne tourne qu'à l'arrivée d'une nouvelle bougie clôturée, et ne produit
 * jamais de signal sans cotation ni bougies réelles.
 */
class SignalPipeline(
    private val engine: SignalEngine = SignalEngine(),
    private val tracker: SignalTracker = SignalTracker(),
) {

    data class Output(
        val signal: Signal?,
        val progress: SignalProgress?,
        /** Vrai la première fois que ce signal (bougie + sens) est observé. */
        val isNewSignal: Boolean,
        val reasons: List<String>,
        /** Vrai quand cette passe a réellement recalculé le moteur (nouvelle bougie). */
        val evaluated: Boolean = false,
        val refusalCode: RefusalCode? = null,
        val refusalDetail: RefusalDetail? = null,
    )

    private var activeSignal: Signal? = null
    private var lastEvaluationKey: String? = null
    private var lastReasons: List<String> = listOf("En attente des données de marché.")

    fun onMarketState(market: MarketState, nowEpochSeconds: Long): Output {
        if (market.connection !is ConnectionState.Connected || !market.hasLiveData) {
            return Output(
                signal = null,
                progress = null,
                isNewSignal = false,
                reasons = listOf("DONNÉES NON CONNECTÉES : aucun signal calculé."),
                refusalCode = RefusalCode.COTATION,
            )
        }

        val symbol = market.symbol?.symbol ?: "XAUUSD"
        val key = "${market.m5.size}:${market.m5.lastOrNull()?.epochSeconds}:${market.m15.size}"
        var isNew = false
        var evaluated = false
        var code: RefusalCode? = null
        var detail: RefusalDetail? = null

        if (key != lastEvaluationKey) {
            lastEvaluationKey = key
            evaluated = true
            when (val outcome = engine.evaluate(symbol, market.m5, market.m15, market.quote, nowEpochSeconds)) {
                is EngineOutcome.SignalReady -> {
                    val candidate = outcome.signal
                    val current = activeSignal
                    isNew = current == null ||
                        current.triggerCandleEpochSeconds != candidate.triggerCandleEpochSeconds ||
                        current.direction != candidate.direction
                    if (isNew) activeSignal = candidate
                    lastReasons = candidate.reasons
                    code = RefusalCode.AUCUN
                }
                is EngineOutcome.NoSignal -> {
                    lastReasons = outcome.reasons
                    code = outcome.code
                    detail = outcome.detail
                }
            }
        }

        val signal = activeSignal ?: return Output(
            signal = null,
            progress = null,
            isNewSignal = false,
            reasons = lastReasons,
            evaluated = evaluated,
            refusalCode = code,
            refusalDetail = detail,
        )
        val progress = tracker.evaluate(signal, market.m5, market.quote, nowEpochSeconds)
        return Output(
            signal = signal,
            progress = progress,
            isNewSignal = isNew,
            reasons = lastReasons,
            evaluated = evaluated,
            refusalCode = code,
            refusalDetail = detail,
        )
    }

    fun activeSignal(): Signal? = activeSignal

    companion object {
        fun keyOf(signal: Signal): String =
            "${signal.triggerCandleEpochSeconds}:${signal.direction}"
    }
}
