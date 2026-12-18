package com.goldsniper.pro.data.db

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey

/**
 * Signal enregistré. `quote_source` et `status_updated_at` ont été ajoutés en v2 :
 * leurs valeurs par défaut sont déclarées ici pour que Room valide la migration.
 */
@Entity(
    tableName = "signals",
    indices = [Index("created_at"), Index("status")],
)
data class SignalEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    @ColumnInfo(name = "symbol") val symbol: String,
    @ColumnInfo(name = "direction") val direction: String,
    @ColumnInfo(name = "status") val status: String,
    @ColumnInfo(name = "created_at") val createdAt: Long,
    @ColumnInfo(name = "trigger_candle") val triggerCandle: Long,
    @ColumnInfo(name = "entry") val entry: Double,
    @ColumnInfo(name = "stop_loss") val stopLoss: Double,
    @ColumnInfo(name = "tp1") val tp1: Double,
    @ColumnInfo(name = "tp2") val tp2: Double,
    @ColumnInfo(name = "tp3") val tp3: Double,
    @ColumnInfo(name = "score") val score: Int,
    @ColumnInfo(name = "atr") val atr: Double,
    @ColumnInfo(name = "adx") val adx: Double,
    @ColumnInfo(name = "rsi") val rsi: Double,
    @ColumnInfo(name = "spread") val spread: Double,
    @ColumnInfo(name = "expires_at") val expiresAt: Long,
    @ColumnInfo(name = "tp1_hit") val tp1Hit: Boolean,
    @ColumnInfo(name = "tp2_hit") val tp2Hit: Boolean,
    @ColumnInfo(name = "tp3_hit") val tp3Hit: Boolean,
    @ColumnInfo(name = "stop_hit") val stopHit: Boolean,
    @ColumnInfo(name = "quote_source", defaultValue = "Deriv Options - API publique")
    val quoteSource: String,
    @ColumnInfo(name = "status_updated_at", defaultValue = "0") val statusUpdatedAt: Long,
    @ColumnInfo(name = "result_r") val resultR: Double?,
    @ColumnInfo(name = "closed_at") val closedAt: Long?,
)

/**
 * Position ouverte manuellement sur MT5. `signal_id` peut être nul : une position
 * réelle peut exister sans signal, mais elle n'est jamais créée par l'application.
 */
@Entity(
    tableName = "manual_trades",
    foreignKeys = [
        ForeignKey(
            entity = SignalEntity::class,
            parentColumns = ["id"],
            childColumns = ["signal_id"],
            onDelete = ForeignKey.SET_NULL,
        ),
    ],
    indices = [Index("signal_id")],
)
data class ManualTradeEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    @ColumnInfo(name = "signal_id") val signalId: Long?,
    @ColumnInfo(name = "symbol") val symbol: String,
    @ColumnInfo(name = "direction") val direction: String,
    @ColumnInfo(name = "entry_price") val entryPrice: Double,
    @ColumnInfo(name = "stop_loss") val stopLoss: Double,
    @ColumnInfo(name = "volume_lots") val volumeLots: Double,
    /** Volume déjà clôturé (clôture partielle) : le risque restant porte sur la différence. */
    @ColumnInfo(name = "closed_volume_lots", defaultValue = "0") val closedVolumeLots: Double = 0.0,
    @ColumnInfo(name = "opened_at") val openedAt: Long,
    @ColumnInfo(name = "exit_price") val exitPrice: Double?,
    @ColumnInfo(name = "closed_at") val closedAt: Long?,
    @ColumnInfo(name = "result_r") val resultR: Double?,
    @ColumnInfo(name = "note") val note: String?,
)
