package com.goldsniper.pro.data.db

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import androidx.test.core.app.ApplicationProvider
import com.goldsniper.pro.domain.journal.SignalStatus
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Migration v1 → v2 jouée par Room sur une base v1 réelle.
 *
 * Si le SQL de la migration ne correspond pas exactement au schéma attendu par Room
 * (types, NOT NULL, valeurs par défaut, clés étrangères, index), l'ouverture lève une
 * exception et ce test échoue.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class JournalMigrationTest {

    private lateinit var context: Context

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        context.deleteDatabase(DB_NAME)
    }

    @After
    fun tearDown() {
        context.deleteDatabase(DB_NAME)
    }

    private fun createVersion1Database() {
        val file = context.getDatabasePath(DB_NAME)
        file.parentFile?.mkdirs()
        val db = SQLiteDatabase.openOrCreateDatabase(file, null)
        db.execSQL(
            "CREATE TABLE IF NOT EXISTS `signals` (" +
                "`id` INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, " +
                "`symbol` TEXT NOT NULL, " +
                "`direction` TEXT NOT NULL, " +
                "`status` TEXT NOT NULL, " +
                "`created_at` INTEGER NOT NULL, " +
                "`trigger_candle` INTEGER NOT NULL, " +
                "`entry` REAL NOT NULL, " +
                "`stop_loss` REAL NOT NULL, " +
                "`tp1` REAL NOT NULL, " +
                "`tp2` REAL NOT NULL, " +
                "`tp3` REAL NOT NULL, " +
                "`score` INTEGER NOT NULL, " +
                "`atr` REAL NOT NULL, " +
                "`adx` REAL NOT NULL, " +
                "`rsi` REAL NOT NULL, " +
                "`spread` REAL NOT NULL, " +
                "`expires_at` INTEGER NOT NULL, " +
                "`tp1_hit` INTEGER NOT NULL, " +
                "`tp2_hit` INTEGER NOT NULL, " +
                "`tp3_hit` INTEGER NOT NULL, " +
                "`stop_hit` INTEGER NOT NULL)"
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS `index_signals_created_at` ON `signals` (`created_at`)")
        db.execSQL("CREATE INDEX IF NOT EXISTS `index_signals_status` ON `signals` (`status`)")
        db.execSQL(
            "INSERT INTO `signals` (" +
                "`symbol`,`direction`,`status`,`created_at`,`trigger_candle`,`entry`,`stop_loss`," +
                "`tp1`,`tp2`,`tp3`,`score`,`atr`,`adx`,`rsi`,`spread`,`expires_at`," +
                "`tp1_hit`,`tp2_hit`,`tp3_hit`,`stop_hit`) VALUES (" +
                "'frxXAUUSD','BUY','TP1',1700000000,1699999800,2400.5,2399.3," +
                "2401.7,2402.4,2403.1,82,0.97,38.9,60.5,0.2,1700001200,1,0,0,0)"
        )
        db.version = 1
        db.close()
    }

    @Test
    fun migrationKeepsExistingRowsAndAddsTheNewColumns() = runBlocking {
        createVersion1Database()

        val database = JournalDatabase.build(context, DB_NAME, mainThreadQueries = true)
        try {
            val repository = JournalRepository(database)
            val stored = repository.signalById(1)

            assertNotNull("La ligne v1 doit survivre à la migration", stored)
            stored!!
            assertEquals("frxXAUUSD", stored.symbol)
            assertEquals(SignalStatus.TP1, stored.status)
            assertEquals(2400.5, stored.entry, 0.0)
            assertEquals(82, stored.score)
            assertTrue(stored.tp1Hit)

            // Colonnes ajoutées en v2 : valeurs par défaut, jamais inventées.
            assertEquals(
                "Provenance par défaut pour les lignes antérieures",
                JournalRepository.QUOTE_SOURCE,
                stored.quoteSource,
            )
            assertNull("Aucun résultat n'est fabriqué pendant la migration", stored.resultR)
            assertNull(stored.closedAtEpochSeconds)
        } finally {
            database.close()
        }
    }

    @Test
    fun migratedDatabaseAcceptsManualTrades() = runBlocking {
        createVersion1Database()

        val database = JournalDatabase.build(context, DB_NAME, mainThreadQueries = true)
        try {
            val repository = JournalRepository(database)
            val tradeId = repository.registerManualExecution(
                signalId = 1,
                symbol = "frxXAUUSD",
                direction = com.goldsniper.pro.engine.SignalDirection.BUY,
                entryPrice = 2400.5,
                stopLoss = 2399.3,
                volumeLots = 0.01,
                openedAtEpochSeconds = 1_700_000_100,
            )
            assertEquals(1L, tradeId)
            val trades = repository.observeManualTrades().first()
            assertEquals(1, trades.size)
            assertEquals(1L, trades.first().signalId)
            assertNull(trades.first().resultR)
        } finally {
            database.close()
        }
    }

    @Test
    fun migrationIsIdempotentAcrossReopens() = runBlocking {
        createVersion1Database()

        JournalDatabase.build(context, DB_NAME, mainThreadQueries = true).close()

        val reopened = JournalDatabase.build(context, DB_NAME, mainThreadQueries = true)
        try {
            val repository = JournalRepository(reopened)
            assertEquals(SignalStatus.TP1, repository.signalById(1)!!.status)
            assertEquals(1, reopened.signalDao().count())
        } finally {
            reopened.close()
        }
    }

    private companion object {
        const val DB_NAME = "journal-migration.db"
    }
}
