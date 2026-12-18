package com.goldsniper.pro.data.db

import com.goldsniper.pro.domain.journal.ManualTradeRecord
import com.goldsniper.pro.domain.journal.SignalRecord
import com.goldsniper.pro.domain.risk.RiskExposure
import com.goldsniper.pro.domain.journal.SignalStatus
import com.goldsniper.pro.engine.Signal
import com.goldsniper.pro.engine.SignalDirection
import com.goldsniper.pro.engine.SignalPhase
import com.goldsniper.pro.engine.SignalProgress
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlin.math.abs

/**
 * Accès au journal. Deux natures de données restent séparées :
 * - les **signaux** produits par le moteur (théoriques, jamais exécutés) ;
 * - les **positions réelles** saisies manuellement après exécution sur MT5.
 *
 * Aucun résultat gagnant/perdant n'est écrit sans prix réel : un signal ne reçoit un R
 * que s'il a touché TP3 ou son stop d'après les bougies réellement reçues, et une position
 * manuelle n'en reçoit un qu'après saisie de son prix de sortie.
 */
class JournalRepository(private val database: JournalDatabase) {

    /**
     * Exposition courante : positions ouvertes, risque engagé, pertes réalisées du jour.
     * Trois agrégats SQL indépendants, donc aucun double comptage possible.
     */
    suspend fun exposure(nowEpochSeconds: Long): RiskExposure {
        val dayStart = RiskExposure.dayStartEpoch(nowEpochSeconds)
        val dao = database.manualTradeDao()
        return RiskExposure(
            openPositions = dao.openPositionCount(),
            openRiskUsd = dao.openRiskUsd(),
            dailyRealizedLossUsd = dao.realizedLossSince(dayStart),
            dayStartEpoch = dayStart,
        )
    }

    private val signals = database.signalDao()
    private val trades = database.manualTradeDao()

    fun observeSignals(): Flow<List<SignalRecord>> = signals.observeAll().map { list -> list.map(::toRecord) }

    fun observeManualTrades(): Flow<List<ManualTradeRecord>> =
        trades.observeAll().map { list -> list.map(::toRecord) }

    suspend fun signalById(id: Long): SignalRecord? = signals.findById(id)?.let(::toRecord)

    suspend fun recordSignal(signal: Signal, quoteSource: String = QUOTE_SOURCE): Long {
        val entity = SignalEntity(
            symbol = signal.symbol,
            direction = signal.direction.name,
            status = SignalStatus.PENDING.name,
            createdAt = signal.createdAtEpochSeconds,
            triggerCandle = signal.triggerCandleEpochSeconds,
            entry = signal.levels.entry,
            stopLoss = signal.levels.stopLoss,
            tp1 = signal.levels.tp1,
            tp2 = signal.levels.tp2,
            tp3 = signal.levels.tp3,
            score = signal.score.total,
            atr = signal.atr,
            adx = signal.adx,
            rsi = signal.rsi,
            spread = signal.spread,
            expiresAt = signal.expiresAtEpochSeconds,
            tp1Hit = false,
            tp2Hit = false,
            tp3Hit = false,
            stopHit = false,
            quoteSource = quoteSource,
            statusUpdatedAt = signal.createdAtEpochSeconds,
            resultR = null,
            closedAt = null,
        )
        return signals.insert(entity)
    }

    /**
     * Applique l'avancement du suivi. Le statut ne recule jamais : un signal clos
     * ne redevient pas « en attente ».
     */
    suspend fun syncStatus(
        signalId: Long,
        progress: SignalProgress,
        nowEpochSeconds: Long,
    ): SignalStatus? {
        val entity = signals.findById(signalId) ?: return null
        val current = SignalStatus.fromStorage(entity.status)
        val candidate = statusOf(progress)
        val next = if (rank(candidate) >= rank(current)) candidate else current

        val tp1Hit = entity.tp1Hit || progress.tp1Hit || next == SignalStatus.TP2 || next == SignalStatus.TP3
        val tp2Hit = entity.tp2Hit || progress.tp2Hit || next == SignalStatus.TP3
        val tp3Hit = entity.tp3Hit || progress.tp3Hit || next == SignalStatus.TP3
        val stopHit = entity.stopHit || progress.stopHit || next == SignalStatus.SL
        val resultR = when (next) {
            SignalStatus.TP3 -> rMultiple(entity, entity.tp3)
            SignalStatus.SL -> rMultiple(entity, entity.stopLoss)
            else -> entity.resultR
        }
        val closedAt = when {
            next.isClosed -> entity.closedAt ?: nowEpochSeconds
            else -> entity.closedAt
        }

        val unchanged = next == current &&
            tp1Hit == entity.tp1Hit &&
            tp2Hit == entity.tp2Hit &&
            tp3Hit == entity.tp3Hit &&
            stopHit == entity.stopHit &&
            resultR == entity.resultR &&
            closedAt == entity.closedAt
        if (unchanged) return next

        signals.update(
            entity.copy(
                status = next.name,
                tp1Hit = tp1Hit,
                tp2Hit = tp2Hit,
                tp3Hit = tp3Hit,
                stopHit = stopHit,
                resultR = resultR,
                closedAt = closedAt,
                statusUpdatedAt = nowEpochSeconds,
            )
        )
        return next
    }

    /** Position réellement ouverte à la main sur MT5. Jamais créée automatiquement. */
    suspend fun registerManualExecution(
        signalId: Long?,
        symbol: String,
        direction: SignalDirection,
        entryPrice: Double,
        stopLoss: Double,
        volumeLots: Double,
        openedAtEpochSeconds: Long,
        note: String? = null,
    ): Long {
        require(entryPrice > 0.0) { "Prix d'entrée invalide" }
        require(stopLoss > 0.0) { "Stop invalide" }
        require(volumeLots > 0.0) { "Volume invalide" }
        return trades.insert(
            ManualTradeEntity(
                signalId = signalId,
                symbol = symbol,
                direction = direction.name,
                entryPrice = entryPrice,
                stopLoss = stopLoss,
                volumeLots = volumeLots,
                openedAt = openedAtEpochSeconds,
                exitPrice = null,
                closedAt = null,
                resultR = null,
                note = note,
            )
        )
    }

    /**
     * Clôture une position manuelle avec un prix de sortie **réel** saisi par
     * l'utilisateur. Sans prix de sortie valide, aucun résultat n'est écrit.
     */
    suspend fun closeManualTrade(
        tradeId: Long,
        exitPrice: Double,
        closedAtEpochSeconds: Long,
    ): Double? {
        val trade = trades.findById(tradeId) ?: return null
        if (exitPrice <= 0.0) return null
        val risk = abs(trade.entryPrice - trade.stopLoss)
        if (risk <= 0.0) return null
        val move = if (trade.direction == SignalDirection.BUY.name) {
            exitPrice - trade.entryPrice
        } else {
            trade.entryPrice - exitPrice
        }
        val resultR = move / risk
        trades.update(
            trade.copy(
                exitPrice = exitPrice,
                closedAt = closedAtEpochSeconds,
                resultR = resultR,
            )
        )
        return resultR
    }

    suspend fun clearAll() {
        trades.clear()
        signals.clear()
    }

    private fun statusOf(progress: SignalProgress): SignalStatus = when (progress.phase) {
        SignalPhase.PENDING -> SignalStatus.PENDING
        SignalPhase.ACTIVE -> when {
            progress.tp3Hit -> SignalStatus.TP3
            progress.tp2Hit -> SignalStatus.TP2
            progress.tp1Hit -> SignalStatus.TP1
            else -> SignalStatus.ACTIVE
        }
        SignalPhase.FINISHED_TP3 -> SignalStatus.TP3
        SignalPhase.FINISHED_SL -> SignalStatus.SL
        SignalPhase.EXPIRED -> SignalStatus.EXPIRED
        SignalPhase.INVALIDATED -> SignalStatus.INVALIDATED
    }

    private fun rank(status: SignalStatus): Int = when (status) {
        SignalStatus.PENDING -> 0
        SignalStatus.ACTIVE -> 1
        SignalStatus.TP1 -> 2
        SignalStatus.TP2 -> 3
        SignalStatus.TP3 -> 4
        SignalStatus.SL -> 4
        SignalStatus.EXPIRED -> 4
        SignalStatus.INVALIDATED -> 4
    }

    private fun rMultiple(entity: SignalEntity, price: Double): Double {
        val risk = abs(entity.entry - entity.stopLoss)
        if (risk <= 0.0) return 0.0
        val move = if (entity.direction == SignalDirection.BUY.name) {
            price - entity.entry
        } else {
            entity.entry - price
        }
        return move / risk
    }

    private fun toRecord(entity: SignalEntity) = SignalRecord(
        id = entity.id,
        symbol = entity.symbol,
        direction = SignalDirection.valueOf(entity.direction),
        status = SignalStatus.fromStorage(entity.status),
        createdAtEpochSeconds = entity.createdAt,
        triggerCandleEpochSeconds = entity.triggerCandle,
        entry = entity.entry,
        stopLoss = entity.stopLoss,
        tp1 = entity.tp1,
        tp2 = entity.tp2,
        tp3 = entity.tp3,
        score = entity.score,
        atr = entity.atr,
        adx = entity.adx,
        rsi = entity.rsi,
        spread = entity.spread,
        quoteSource = entity.quoteSource,
        expiresAtEpochSeconds = entity.expiresAt,
        tp1Hit = entity.tp1Hit,
        tp2Hit = entity.tp2Hit,
        tp3Hit = entity.tp3Hit,
        stopHit = entity.stopHit,
        resultR = entity.resultR,
        closedAtEpochSeconds = entity.closedAt,
    )

    private fun toRecord(entity: ManualTradeEntity) = ManualTradeRecord(
        id = entity.id,
        signalId = entity.signalId,
        symbol = entity.symbol,
        direction = SignalDirection.valueOf(entity.direction),
        entryPrice = entity.entryPrice,
        stopLoss = entity.stopLoss,
        volumeLots = entity.volumeLots,
        openedAtEpochSeconds = entity.openedAt,
        exitPrice = entity.exitPrice,
        closedAtEpochSeconds = entity.closedAt,
        resultR = entity.resultR,
        note = entity.note,
    )

    companion object {
        /** Provenance enregistrée avec chaque signal. */
        const val QUOTE_SOURCE = "Deriv Options - API publique"
    }
}
