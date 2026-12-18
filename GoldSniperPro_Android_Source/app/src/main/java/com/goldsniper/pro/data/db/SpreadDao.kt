package com.goldsniper.pro.data.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query

/** Agrégat par session, calculé par SQLite (aucune valeur inventée côté application). */
data class SessionAggregate(
    val session: String,
    val count: Int,
    val avg_spread: Double?,
)

@Dao
interface SpreadDao {

    /** Renvoie -1 quand la ligne existe déjà : c'est le doublon, compté et ignoré. */
    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insert(entity: SpreadTickEntity): Long

    @Query("SELECT COUNT(*) FROM spread_ticks")
    suspend fun count(): Int

    @Query("SELECT MIN(spread) FROM spread_ticks")
    suspend fun minSpread(): Double?

    @Query("SELECT MAX(spread) FROM spread_ticks")
    suspend fun maxSpread(): Double?

    @Query("SELECT AVG(spread) FROM spread_ticks")
    suspend fun meanSpread(): Double?

    @Query("SELECT AVG(quote_age_seconds) FROM spread_ticks")
    suspend fun meanQuoteAge(): Double?

    @Query("SELECT AVG(atr_m5) FROM spread_ticks")
    suspend fun meanAtr(): Double?

    @Query("SELECT MIN(epoch_seconds) FROM spread_ticks")
    suspend fun firstEpochSeconds(): Long?

    @Query("SELECT MAX(epoch_seconds) FROM spread_ticks")
    suspend fun lastEpochSeconds(): Long?

    /** Spread du dernier tick reçu (le plus récent par horodatage serveur). */
    @Query("SELECT spread FROM spread_ticks ORDER BY epoch_seconds DESC, id DESC LIMIT 1")
    suspend fun latestSpread(): Double?

    /** Percentile par rang : une seule ligne lue, pas de tri complet en mémoire. */
    @Query("SELECT spread FROM spread_ticks ORDER BY spread ASC LIMIT 1 OFFSET :offset")
    suspend fun spreadAtOffset(offset: Int): Double?

    @Query("SELECT session_ny AS session, COUNT(*) AS count, AVG(spread) AS avg_spread " +
        "FROM spread_ticks GROUP BY session_ny ORDER BY COUNT(*) DESC")
    suspend fun bySession(): List<SessionAggregate>

    @Query("SELECT spread FROM spread_ticks WHERE session_ny = :session " +
        "ORDER BY spread ASC LIMIT 1 OFFSET :offset")
    suspend fun sessionSpreadAtOffset(session: String, offset: Int): Double?

    @Query("SELECT * FROM spread_ticks ORDER BY epoch_seconds ASC, id ASC")
    suspend fun all(): List<SpreadTickEntity>

    @Query("DELETE FROM spread_ticks WHERE epoch_seconds < :epochSeconds")
    suspend fun deleteBefore(epochSeconds: Long): Int

    @Query("DELETE FROM spread_ticks")
    suspend fun clear(): Int
}
