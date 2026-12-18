package com.goldsniper.pro.data.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.Query
import androidx.room.Update
import kotlinx.coroutines.flow.Flow

@Dao
interface SignalDao {

    @Insert
    suspend fun insert(entity: SignalEntity): Long

    @Update
    suspend fun update(entity: SignalEntity)

    @Query("SELECT * FROM signals WHERE id = :id")
    suspend fun findById(id: Long): SignalEntity?

    @Query("SELECT * FROM signals ORDER BY created_at DESC")
    fun observeAll(): Flow<List<SignalEntity>>

    @Query("SELECT * FROM signals ORDER BY created_at DESC")
    suspend fun all(): List<SignalEntity>

    @Query("SELECT * FROM signals WHERE status IN ('PENDING','ACTIVE','TP1','TP2') ORDER BY created_at DESC")
    suspend fun openSignals(): List<SignalEntity>

    @Query("SELECT COUNT(*) FROM signals")
    suspend fun count(): Int

    @Query("SELECT COUNT(*) FROM signals WHERE direction = :direction")
    suspend fun countByDirection(direction: String): Int

    @Query("SELECT COALESCE(SUM(result_r), 0.0) FROM signals WHERE result_r IS NOT NULL")
    suspend fun totalR(): Double

    @Query("DELETE FROM signals")
    suspend fun clear()
}

@Dao
interface ManualTradeDao {

    @Insert
    suspend fun insert(entity: ManualTradeEntity): Long

    @Update
    suspend fun update(entity: ManualTradeEntity)

    @Query("SELECT * FROM manual_trades WHERE id = :id")
    suspend fun findById(id: Long): ManualTradeEntity?

    @Query("SELECT * FROM manual_trades ORDER BY opened_at DESC")
    fun observeAll(): Flow<List<ManualTradeEntity>>

    @Query("SELECT * FROM manual_trades ORDER BY opened_at DESC")
    suspend fun all(): List<ManualTradeEntity>

    /**
     * Positions encore ouvertes : ni prix de sortie, ni volume entièrement clôturé.
     * Le seuil évite qu'une clôture partielle laisse une position « fantôme » à 0,00 lot.
     */
    @Query(
        "SELECT COUNT(*) FROM manual_trades " +
            "WHERE exit_price IS NULL AND (volume_lots - closed_volume_lots) > 0.0000001"
    )
    suspend fun openPositionCount(): Int

    /** Risque encore engagé : distance au stop × volume restant × 100 onces. */
    @Query(
        "SELECT COALESCE(SUM(ABS(entry_price - stop_loss) * 100.0 * " +
            "(volume_lots - closed_volume_lots)), 0.0) FROM manual_trades " +
            "WHERE exit_price IS NULL AND (volume_lots - closed_volume_lots) > 0.0000001"
    )
    suspend fun openRiskUsd(): Double

    /**
     * Pertes réalisées depuis :dayStart (epoch secondes, minuit America/New_York).
     * Seules les pertes comptent : un gain ne « rachète » pas la limite journalière.
     */
    @Query(
        "SELECT COALESCE(SUM(ABS(result_r) * ABS(entry_price - stop_loss) * 100.0 * " +
            "(volume_lots - closed_volume_lots)), 0.0) FROM manual_trades " +
            "WHERE closed_at IS NOT NULL AND closed_at >= :dayStart AND result_r < 0"
    )
    suspend fun realizedLossSince(dayStart: Long): Double

    @Query("DELETE FROM manual_trades")
    suspend fun clear()
}
