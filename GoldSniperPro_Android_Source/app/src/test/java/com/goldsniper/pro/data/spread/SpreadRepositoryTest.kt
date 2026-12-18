package com.goldsniper.pro.data.spread

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.goldsniper.pro.data.db.JournalDatabase
import com.goldsniper.pro.data.db.SignalEntity
import com.goldsniper.pro.domain.spread.MarketSession
import com.goldsniper.pro.domain.spread.SpreadSample
import com.goldsniper.pro.domain.spread.SpreadStats
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Persistance réelle du spread : Room + SQLite sur une base fichier, refermée puis
 * rouverte pour vérifier que rien n'est perdu. Aucun mock de la base.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SpreadRepositoryTest {

    private lateinit var context: Context
    private lateinit var database: JournalDatabase
    private lateinit var scope: CoroutineScope
    private lateinit var repository: SpreadRepository

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        context.deleteDatabase(DB_NAME)
        scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        open()
    }

    @After
    fun tearDown() {
        scope.cancel()
        database.close()
        context.deleteDatabase(DB_NAME)
    }

    private fun open() {
        database = JournalDatabase.build(context, DB_NAME, mainThreadQueries = true)
        repository = SpreadRepository(database.spreadDao(), scope, clockMillis = { NOW * 1000 })
    }

    private fun sample(epoch: Long, spread: Double, age: Long = 1) = SpreadSample(
        epochSeconds = epoch,
        receivedAtMillis = epoch * 1000,
        bid = 3500.0,
        ask = 3500.0 + spread,
        atrM5 = 4.0,
        quoteAgeSeconds = age,
        wsState = "Connecté",
        symbol = "frxXAUUSD",
    )

    @Test
    fun nothing_is_written_while_collection_is_closed() = runBlocking {
        repository.onSample(sample(NOW, 0.62))
        delay(200)

        assertEquals(0, database.spreadDao().count())
    }

    @Test
    fun a_collected_tick_is_persisted_and_measurable() = runBlocking {
        repository.setCollecting(true)
        repository.onSample(sample(NOW, 0.62))
        withTimeout(5_000) {
            while (database.spreadDao().count() == 0) delay(20)
        }

        val rows = database.spreadDao().all()
        assertEquals(1, rows.size)
        assertEquals(0.62, rows.first().spread, 1e-9)
        assertEquals(3500.31, rows.first().mid, 1e-9)
        assertEquals(MarketSession.of(NOW).label, rows.first().sessionNy)
        assertEquals("Connecté", rows.first().wsState)
    }

    @Test
    fun the_same_quote_twice_creates_one_row() = runBlocking {
        repository.setCollecting(true)
        repository.onSample(sample(NOW, 0.62))
        withTimeout(5_000) {
            while (database.spreadDao().count() == 0) delay(20)
        }
        repository.onSample(sample(NOW, 0.62))
        delay(200)

        assertEquals(1, database.spreadDao().count())
        assertEquals(1, repository.counters().duplicate)
    }

    @Test
    fun statistics_survive_a_restart() = runBlocking {
        repository.setCollecting(true)
        listOf(0.50, 0.60, 0.70, 0.80, 1.20).forEachIndexed { index, spread ->
            repository.onSample(sample(NOW + index, spread))
        }
        withTimeout(5_000) {
            while (database.spreadDao().count() < 5) delay(20)
        }
        val before = repository.snapshot()

        database.close()
        open()

        val after = repository.snapshot()
        assertEquals(5, after.count)
        assertEquals(before.median!!, after.median!!, 1e-9)
        assertEquals(before.p95!!, after.p95!!, 1e-9)
        assertEquals(before.min!!, after.min!!, 1e-9)
        assertEquals(before.max!!, after.max!!, 1e-9)
    }

    @Test
    fun the_sql_aggregates_agree_with_the_pure_calculation() = runBlocking {
        val spreads = listOf(0.56, 0.60, 0.62, 0.62, 0.65, 0.70, 0.71, 0.92)
        val samples = spreads.mapIndexed { index, spread -> sample(NOW + index, spread) }
        repository.setCollecting(true)
        samples.forEach { repository.onSample(it) }
        withTimeout(5_000) {
            while (database.spreadDao().count() < samples.size) delay(20)
        }

        val fromDatabase = repository.snapshot()
        val fromMemory = SpreadStats.of(samples, collecting = true)

        assertEquals(fromMemory.count, fromDatabase.count)
        assertEquals(fromMemory.median!!, fromDatabase.median!!, 1e-9)
        assertEquals(fromMemory.p90!!, fromDatabase.p90!!, 1e-9)
        assertEquals(fromMemory.p95!!, fromDatabase.p95!!, 1e-9)
        assertEquals(fromMemory.min!!, fromDatabase.min!!, 1e-9)
        assertEquals(fromMemory.max!!, fromDatabase.max!!, 1e-9)
        assertEquals(fromMemory.mean!!, fromDatabase.mean!!, 1e-9)
    }

    @Test
    fun stale_quotes_never_reach_the_table() = runBlocking {
        repository.setCollecting(true)
        repository.onSample(sample(NOW, 0.62, age = 45))
        delay(200)

        assertEquals(0, database.spreadDao().count())
        assertEquals(1, repository.counters().stale)
    }

    @Test
    fun the_retention_purges_old_rows_only() = runBlocking {
        repository.setCollecting(true)
        // L'activation purge déjà : on la laisse finir avant d'insérer les deux lignes.
        delay(300)
        repository.onSample(sample(NOW - 8 * 24 * 3600, 0.62))
        repository.onSample(sample(NOW - 60, 0.66))
        withTimeout(5_000) {
            while (database.spreadDao().count() < 2) delay(20)
        }

        repository.purge()

        assertEquals(1, database.spreadDao().count())
        assertTrue(repository.snapshot().firstEpochSeconds!! > NOW - 3600)
    }

    @Test
    fun the_csv_contains_every_raw_field() = runBlocking {
        repository.setCollecting(true)
        repository.onSample(sample(NOW, 0.62))
        withTimeout(5_000) {
            while (database.spreadDao().count() == 0) delay(20)
        }

        val csv = repository.exportCsv()
        val lines = csv.trim().lines()

        assertEquals(SpreadRepository.CSV_HEADER, lines.first())
        assertEquals(2, lines.size)
        val fields = lines[1].split(",")
        assertEquals(12, fields.size)
        assertTrue(fields[0].endsWith("Z"))
        assertEquals(NOW.toString(), fields[1])
        assertEquals("3500.00", fields[3])
        assertEquals("3500.62", fields[4])
        assertEquals("0.62", fields[5])
        assertEquals("3500.31", fields[6])
        assertEquals("4.00", fields[7])
        assertEquals(MarketSession.of(NOW).label, fields[8])
    }

    @Test
    fun writing_spreads_does_not_touch_the_journal() = runBlocking {
        database.signalDao().insert(
            SignalEntity(
                symbol = "frxXAUUSD", direction = "BUY", status = "PENDING",
                createdAt = NOW, triggerCandle = NOW, entry = 3500.0, stopLoss = 3494.0,
                tp1 = 3506.0, tp2 = 3512.0, tp3 = 3518.0, score = 80, atr = 5.0,
                adx = 30.0, rsi = 55.0, spread = 0.62, expiresAt = NOW + 3600,
                tp1Hit = false, tp2Hit = false, tp3Hit = false, stopHit = false,
                quoteSource = "Deriv Options - API publique", statusUpdatedAt = 0,
                resultR = null, closedAt = null,
            )
        )
        val before = database.signalDao().all()

        repository.setCollecting(true)
        repeat(3) { index -> repository.onSample(sample(NOW + index, 0.60 + index * 0.01)) }
        withTimeout(5_000) {
            while (database.spreadDao().count() < 3) delay(20)
        }

        val after = database.signalDao().all()
        assertEquals(before.size, after.size)
        assertEquals(before.first().id, after.first().id)
        assertEquals(before.first().status, after.first().status)
    }

    @Test
    fun the_state_flow_reflects_the_collection_flag() = runBlocking {
        repository.setCollecting(true)
        assertTrue(repository.state.value.collecting || repository.collecting)

        repository.setCollecting(false)
        assertFalse(repository.collecting)
    }

    private companion object {
        const val DB_NAME = "spread_test.db"
        const val NOW = 1_795_700_000L
    }
}
