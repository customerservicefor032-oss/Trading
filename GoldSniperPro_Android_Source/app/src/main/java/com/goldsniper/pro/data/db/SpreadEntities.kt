package com.goldsniper.pro.data.db

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

/**
 * Une cotation bid/ask réellement reçue. Table indépendante du journal : aucune
 * jointure, aucune clé étrangère, donc aucune écriture ne peut perturber les signaux.
 *
 * L'index unique (epoch, bid, ask) empêche physiquement le doublon, y compris si
 * l'application est relancée et reçoit la même cotation.
 */
@Entity(
    tableName = "spread_ticks",
    indices = [
        Index(value = ["epoch_seconds", "bid", "ask"], unique = true),
        Index("epoch_seconds"),
        Index("session_ny"),
    ],
)
data class SpreadTickEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    /** Horodatage UTC du serveur de cotation. */
    @ColumnInfo(name = "epoch_seconds") val epochSeconds: Long,
    /** Heure locale de réception, en millisecondes. */
    @ColumnInfo(name = "received_at_ms") val receivedAtMillis: Long,
    @ColumnInfo(name = "bid") val bid: Double,
    @ColumnInfo(name = "ask") val ask: Double,
    @ColumnInfo(name = "spread") val spread: Double,
    @ColumnInfo(name = "mid") val mid: Double,
    @ColumnInfo(name = "atr_m5") val atrM5: Double?,
    /** Session calculée en heure de New York (libellé). */
    @ColumnInfo(name = "session_ny") val sessionNy: String,
    @ColumnInfo(name = "quote_age_seconds") val quoteAgeSeconds: Long,
    @ColumnInfo(name = "ws_state") val wsState: String,
    @ColumnInfo(name = "symbol") val symbol: String,
)
