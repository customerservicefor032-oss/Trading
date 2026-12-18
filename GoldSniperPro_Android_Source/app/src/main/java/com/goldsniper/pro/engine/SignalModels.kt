package com.goldsniper.pro.engine

import kotlin.math.abs

enum class SignalDirection { BUY, SELL }

/** Un critère du score, affiché tel quel pour que l'utilisateur voie d'où vient la note. */
data class ScoreComponent(val label: String, val points: Int, val maxPoints: Int)

/**
 * « Qualité du setup » de 0 à 100.
 * Ce n'est **pas** une probabilité de gain : c'est la somme de critères techniques
 * observables au moment du signal.
 */
data class ScoreBreakdown(val total: Int, val components: List<ScoreComponent>)

data class SignalLevels(
    val entry: Double,
    val stopLoss: Double,
    val tp1: Double,
    val tp2: Double,
    val tp3: Double,
) {
    /** Distance entrée → stop, en USD par once. */
    val riskPerUnit: Double get() = abs(entry - stopLoss)
}

data class Signal(
    val direction: SignalDirection,
    val symbol: String,
    val createdAtEpochSeconds: Long,
    /** Bougie M5 clôturée qui a déclenché l'analyse. */
    val triggerCandleEpochSeconds: Long,
    val levels: SignalLevels,
    val score: ScoreBreakdown,
    val atr: Double,
    val spread: Double,
    val adx: Double,
    val rsi: Double,
    /** Fin de validité : au-delà, le signal ne doit plus être suivi. */
    val expiresAtEpochSeconds: Long,
    val reasons: List<String>,
) {
    val isBuy: Boolean get() = direction == SignalDirection.BUY
}

sealed interface EngineOutcome {
    data class SignalReady(val signal: Signal) : EngineOutcome

    /**
     * Aucun signal, avec les raisons exactes : l'interface les affiche.
     *
     * [code] identifie la barrière qui a bloqué (première rencontrée) et [detail] porte les
     * chiffres correspondants. Les deux servent au diagnostic ; ils ne changent aucune règle.
     */
    data class NoSignal(
        val reasons: List<String>,
        val code: RefusalCode = RefusalCode.DONNEES,
        val detail: RefusalDetail? = null,
    ) : EngineOutcome
}
