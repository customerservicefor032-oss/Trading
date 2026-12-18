package com.goldsniper.pro.engine

import com.goldsniper.pro.domain.Candle
import com.goldsniper.pro.domain.Quote

enum class SignalPhase {
    /** En attente : la zone d'entrée n'a pas encore été atteinte. */
    PENDING,
    /** Entrée disponible/atteinte : le suivi des objectifs commence. */
    ACTIVE,
    /** Deux bougies M5 écoulées sans que l'entrée soit atteinte. */
    EXPIRED,
    /** Configuration technique disparue ou niveau franchi avant l'entrée. */
    INVALIDATED,
    /** TP3 atteint. */
    FINISHED_TP3,
    /** Stop touché. */
    FINISHED_SL,
}

data class SignalProgress(
    val phase: SignalPhase,
    val entryReached: Boolean = false,
    val tp1Hit: Boolean = false,
    val tp2Hit: Boolean = false,
    val tp3Hit: Boolean = false,
    val stopHit: Boolean = false,
    val reason: String? = null,
) {
    val isTerminal: Boolean
        get() = phase == SignalPhase.EXPIRED ||
            phase == SignalPhase.INVALIDATED ||
            phase == SignalPhase.FINISHED_TP3 ||
            phase == SignalPhase.FINISHED_SL
}

/**
 * Suit un signal dans le temps, uniquement avec des bougies M5 **clôturées** et la
 * cotation courante. Aucune donnée inventée : sans bougie après le signal, l'état
 * reste PENDING.
 *
 * Choix assumé : si le stop et un objectif sont touchés dans la même bougie, le stop
 * est retenu (hypothèse pessimiste).
 */
class SignalTracker(private val settings: EngineSettings = EngineSettings()) {

    fun evaluate(
        signal: Signal,
        closedM5: List<Candle>,
        quote: Quote?,
        nowEpochSeconds: Long,
    ): SignalProgress {
        val levels = signal.levels
        val tolerance = settings.entryToleranceAtr * signal.atr
        val after = closedM5
            .filter { it.epochSeconds > signal.triggerCandleEpochSeconds }
            .sortedBy { it.epochSeconds }

        var entered = false
        var tp1 = false
        var tp2 = false
        var tp3 = false

        after.forEachIndexed { index, candle ->
            if (!entered) {
                if (touchesZone(candle, levels.entry, tolerance)) {
                    entered = true
                } else if (crossedStop(candle, signal)) {
                    return SignalProgress(
                        phase = SignalPhase.INVALIDATED,
                        stopHit = true,
                        reason = "Niveau de stop franchi avant l'entrée : configuration annulée.",
                    )
                } else if (index >= settings.expiryCandles) {
                    return SignalProgress(
                        phase = SignalPhase.EXPIRED,
                        reason = "Entrée non atteinte après ${settings.expiryCandles} bougies M5 : signal expiré.",
                    )
                }
            }

            if (entered) {
                if (crossedStop(candle, signal)) {
                    return SignalProgress(
                        phase = SignalPhase.FINISHED_SL,
                        entryReached = true,
                        tp1Hit = tp1,
                        tp2Hit = tp2,
                        tp3Hit = tp3,
                        stopHit = true,
                        reason = "Stop touché.",
                    )
                }
                if (touchesTarget(candle, signal, 1)) tp1 = true
                if (touchesTarget(candle, signal, 2)) tp2 = true
                if (touchesTarget(candle, signal, 3)) tp3 = true
                if (tp3) {
                    return SignalProgress(
                        phase = SignalPhase.FINISHED_TP3,
                        entryReached = true,
                        tp1Hit = true,
                        tp2Hit = true,
                        tp3Hit = true,
                        reason = "TP3 atteint.",
                    )
                }
            }
        }

        if (!entered && quote != null && quote.price in (levels.entry - tolerance)..(levels.entry + tolerance)) {
            entered = true
        }

        if (!entered) {
            if (setupLost(closedM5, signal)) {
                return SignalProgress(
                    phase = SignalPhase.INVALIDATED,
                    reason = "Configuration technique disparue : croisement annulé.",
                )
            }
            if (nowEpochSeconds > signal.expiresAtEpochSeconds) {
                return SignalProgress(
                    phase = SignalPhase.EXPIRED,
                    reason = "Fenêtre de validité dépassée : signal expiré.",
                )
            }
            return SignalProgress(phase = SignalPhase.PENDING, reason = "En attente de l'entrée.")
        }

        return SignalProgress(
            phase = SignalPhase.ACTIVE,
            entryReached = true,
            tp1Hit = tp1,
            tp2Hit = tp2,
            tp3Hit = tp3,
            reason = when {
                tp2 -> "TP2 atteint, TP3 en cours."
                tp1 -> "TP1 atteint, TP2 en cours."
                else -> "Entrée atteinte : suivi en cours."
            },
        )
    }

    private fun touchesZone(candle: Candle, entry: Double, tolerance: Double): Boolean =
        candle.low <= entry + tolerance && candle.high >= entry - tolerance

    private fun crossedStop(candle: Candle, signal: Signal): Boolean =
        if (signal.isBuy) candle.low <= signal.levels.stopLoss else candle.high >= signal.levels.stopLoss

    private fun touchesTarget(candle: Candle, signal: Signal, index: Int): Boolean {
        val target = when (index) {
            1 -> signal.levels.tp1
            2 -> signal.levels.tp2
            else -> signal.levels.tp3
        }
        return if (signal.isBuy) candle.high >= target else candle.low <= target
    }

    /** Vrai si la configuration qui a produit le signal n'existe plus. */
    private fun setupLost(closedM5: List<Candle>, signal: Signal): Boolean {
        if (closedM5.size < settings.emaSlow + 1) return false
        val closes = closedM5.map { it.close }
        val fast = Indicators.ema(closes, settings.emaFast).last() ?: return false
        val mid = Indicators.ema(closes, settings.emaMid).last() ?: return false
        val slow = Indicators.ema(closes, settings.emaSlow).last() ?: return false
        val close = closes.last()
        return if (signal.isBuy) {
            (fast < mid && close < slow)
        } else {
            (fast > mid && close > slow)
        }
    }
}
