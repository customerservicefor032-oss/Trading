package com.goldsniper.pro.engine

import com.goldsniper.pro.domain.Candle
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Politique de sortie d'une position ouverte.
 *
 * [TP_FIXE] est la seule active : c'est le comportement du moteur v1.8 et il est conservé.
 * Les deux autres politiques sont implémentées et testées mais **inactives** : l'étude du
 * lot 8.2 (365 jours, 355 signaux, découpage développement / validation / test) n'a montré
 * aucun avantage robuste hors échantillon. Les activer exigerait une nouvelle validation.
 */
enum class ExitPolicy(val label: String) {
    TP_FIXE("TP fixe 1R (actuel)"),
    TRAILING_ATR("Stop suiveur 1,5 ATR après +1R"),
    INVALIDATION_STRUCTURE("Invalidation structure (extrême des 6 bougies précédentes)"),
}

enum class ExitReason { TP1, STOP, TRAILING_STOP, STRUCTURE_INVALIDATION, TIME_LIMIT, OPEN }

data class ExitDecision(
    val reason: ExitReason,
    val price: Double,
    val candlesHeld: Int,
    val mfeR: Double,
    val maeR: Double,
)

/**
 * Gestion de sortie, sans état et sans dépendance Android : testable en JVM et rejouable
 * par le banc Python (`tools/backtest/lot82_study.py`) avec les mêmes conventions.
 *
 * Prudence : si le stop et l'objectif sont touchés dans la même bougie, le stop l'emporte.
 * Le banc fait de même, sinon les résultats seraient optimistes.
 */
object ExitManager {

    const val HORIZON_CANDLES = 24
    const val TRAILING_ACTIVATION_R = 1.0
    const val TRAILING_DISTANCE_ATR = 1.5
    const val INVALIDATION_LOOKBACK = 6

    /**
     * @param candles bougies **postérieures** à l'entrée, dans l'ordre chronologique.
     * @param risk distance entrée → stop, en USD (strictement positive).
     * @param invalidationLevel extrême des bougies précédant l'entrée, requis par
     *   [ExitPolicy.INVALIDATION_STRUCTURE] ; voir [invalidationLevel].
     */
    fun simulate(
        policy: ExitPolicy,
        direction: SignalDirection,
        entry: Double,
        risk: Double,
        atr: Double,
        candles: List<Candle>,
        horizon: Int = HORIZON_CANDLES,
        invalidationLevel: Double? = null,
    ): ExitDecision {
        require(risk > 0.0) { "Le risque doit être strictement positif." }
        val sign = if (direction == SignalDirection.BUY) 1.0 else -1.0
        var stop = entry - sign * risk
        var trailing = stop
        var activated = false
        var extreme = entry
        var mfe = 0.0
        var mae = 0.0
        var held = 0

        for ((index, candle) in candles.withIndex()) {
            if (index >= horizon) break
            held = index + 1
            mfe = max(mfe, (if (sign > 0) candle.high - entry else entry - candle.low) / risk)
            mae = min(mae, (if (sign > 0) candle.low - entry else entry - candle.high) / risk)

            if (if (sign > 0) candle.low <= stop else candle.high >= stop) {
                val trailed = policy == ExitPolicy.TRAILING_ATR && activated && trailing != entry - sign * risk
                return ExitDecision(
                    reason = if (trailed) ExitReason.TRAILING_STOP else ExitReason.STOP,
                    price = stop,
                    candlesHeld = held,
                    mfeR = mfe,
                    maeR = mae,
                )
            }

            when (policy) {
                ExitPolicy.TP_FIXE -> {
                    val target = entry + sign * risk
                    if (if (sign > 0) candle.high >= target else candle.low <= target) {
                        return ExitDecision(ExitReason.TP1, target, held, mfe, mae)
                    }
                }

                ExitPolicy.TRAILING_ATR -> {
                    val gain = if (sign > 0) candle.close - entry else entry - candle.close
                    if (!activated && gain >= TRAILING_ACTIVATION_R * risk) activated = true
                    if (activated) {
                        extreme = if (sign > 0) max(extreme, candle.high) else min(extreme, candle.low)
                        val candidate = extreme - sign * TRAILING_DISTANCE_ATR * atr
                        trailing = if (sign > 0) max(trailing, candidate) else min(trailing, candidate)
                        stop = if (sign > 0) max(stop, trailing) else min(stop, trailing)
                    }
                }

                ExitPolicy.INVALIDATION_STRUCTURE -> {
                    if (invalidationLevel != null) {
                        val broken = if (sign > 0) candle.close < invalidationLevel else candle.close > invalidationLevel
                        if (broken) {
                            return ExitDecision(ExitReason.STRUCTURE_INVALIDATION, candle.close, held, mfe, mae)
                        }
                    }
                }
            }
        }

        val last = candles.getOrNull(held - 1)
            ?: return ExitDecision(ExitReason.OPEN, entry, 0, mfe, mae)
        return ExitDecision(ExitReason.TIME_LIMIT, last.close, held, mfe, mae)
    }

    /**
     * Niveau d'invalidation structurelle : extrême des [INVALIDATION_LOOKBACK] dernières
     * bougies **antérieures** à l'entrée. Aucune valeur inventée si l'historique manque.
     */
    fun invalidationLevel(direction: SignalDirection, preEntryCandles: List<Candle>): Double? {
        if (preEntryCandles.isEmpty()) return null
        val window = preEntryCandles.takeLast(INVALIDATION_LOOKBACK)
        return if (direction == SignalDirection.BUY) window.minOf { it.low } else window.maxOf { it.high }
    }

    /** Résultat en R, coûts exclus : le coût est déduit par l'appelant. */
    fun resultInR(direction: SignalDirection, entry: Double, risk: Double, decision: ExitDecision): Double {
        val sign = if (direction == SignalDirection.BUY) 1.0 else -1.0
        return sign * (decision.price - entry) / risk
    }
}
