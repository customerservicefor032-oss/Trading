package com.goldsniper.pro.domain.journal

import com.goldsniper.pro.engine.SignalDirection

/** Signal tel qu'il est conservé dans le journal, indépendamment de Room. */
data class SignalRecord(
    val id: Long,
    val symbol: String,
    val direction: SignalDirection,
    val status: SignalStatus,
    val createdAtEpochSeconds: Long,
    val triggerCandleEpochSeconds: Long,
    val entry: Double,
    val stopLoss: Double,
    val tp1: Double,
    val tp2: Double,
    val tp3: Double,
    val score: Int,
    val atr: Double,
    val adx: Double,
    val rsi: Double,
    val spread: Double,
    val quoteSource: String,
    val expiresAtEpochSeconds: Long,
    val tp1Hit: Boolean,
    val tp2Hit: Boolean,
    val tp3Hit: Boolean,
    val stopHit: Boolean,
    /** Résultat en R, uniquement pour un signal arrivé à son terme (TP3 ou SL). */
    val resultR: Double?,
    val closedAtEpochSeconds: Long?,
) {
    val riskPerUnit: Double get() = kotlin.math.abs(entry - stopLoss)
    val isBuy: Boolean get() = direction == SignalDirection.BUY
}

/**
 * Position réellement ouverte à la main sur MT5. Séparée des signaux théoriques :
 * aucune position n'est créée automatiquement, et son résultat n'existe qu'après
 * saisie d'un prix de sortie réel.
 */
data class ManualTradeRecord(
    val id: Long,
    val signalId: Long?,
    val symbol: String,
    val direction: SignalDirection,
    val entryPrice: Double,
    val stopLoss: Double,
    val volumeLots: Double,
    val openedAtEpochSeconds: Long,
    val exitPrice: Double?,
    val closedAtEpochSeconds: Long?,
    val resultR: Double?,
    val note: String?,
) {
    val isClosed: Boolean get() = exitPrice != null && closedAtEpochSeconds != null

    val isBuy: Boolean get() = direction == SignalDirection.BUY
}

/**
 * Statistiques du journal.
 *
 * `totalR` ne porte que sur les signaux arrivés à leur terme avec des prix réels :
 * aucun gagnant/perdant n'est inventé. Les sorties partielles ne sont pas simulées.
 */
data class JournalStats(
    val total: Int = 0,
    val buyCount: Int = 0,
    val sellCount: Int = 0,
    val openCount: Int = 0,
    val tp1Count: Int = 0,
    val tp2Count: Int = 0,
    val tp3Count: Int = 0,
    val slCount: Int = 0,
    val expiredCount: Int = 0,
    val invalidatedCount: Int = 0,
    val settledCount: Int = 0,
    val totalR: Double = 0.0,
) {
    companion object {
        fun from(records: List<SignalRecord>): JournalStats = JournalStats(
            total = records.size,
            buyCount = records.count { it.direction == SignalDirection.BUY },
            sellCount = records.count { it.direction == SignalDirection.SELL },
            openCount = records.count { it.status.isOpen },
            tp1Count = records.count { it.tp1Hit },
            tp2Count = records.count { it.tp2Hit },
            tp3Count = records.count { it.status == SignalStatus.TP3 },
            slCount = records.count { it.status == SignalStatus.SL },
            expiredCount = records.count { it.status == SignalStatus.EXPIRED },
            invalidatedCount = records.count { it.status == SignalStatus.INVALIDATED },
            settledCount = records.count { it.resultR != null },
            totalR = records.sumOf { it.resultR ?: 0.0 },
        )
    }
}
