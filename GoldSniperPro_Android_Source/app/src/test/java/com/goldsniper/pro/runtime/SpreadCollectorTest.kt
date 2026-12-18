package com.goldsniper.pro.runtime

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.goldsniper.pro.data.db.JournalDatabase
import com.goldsniper.pro.data.spread.SpreadRepository
import com.goldsniper.pro.domain.Candle
import com.goldsniper.pro.domain.ConnectionState
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.domain.Quote
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Chaîne complète : état de marché réel → échantillon → base. Aucun mock de la base,
 * et surtout aucune cotation inventée : le bid et le ask viennent de la `Quote`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SpreadCollectorTest {

    private lateinit var context: Context
    private lateinit var database: JournalDatabase
    private lateinit var scope: CoroutineScope
    private lateinit var repository: SpreadRepository
    private lateinit var collector: SpreadCollector

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        context.deleteDatabase(DB_NAME)
        database = JournalDatabase.build(context, DB_NAME, mainThreadQueries = true)
        scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        repository = SpreadRepository(database.spreadDao(), scope, clockMillis = { NOW * 1000 })
        collector = SpreadCollector(repository) { NOW * 1000 }
    }

    @After
    fun tearDown() {
        scope.cancel()
        database.close()
        context.deleteDatabase(DB_NAME)
    }

    private fun state(
        bid: Double? = 3500.0,
        ask: Double? = 3500.62,
        epoch: Long = NOW,
        received: Long = NOW,
        m5: List<Candle> = emptyList(),
        connected: Boolean = true,
    ) = MarketState(
        connection = if (connected) ConnectionState.Connected(epoch - 60) else ConnectionState.Idle,
        quote = Quote(
            symbol = "frxXAUUSD",
            price = (bid ?: 0.0).let { if (ask == null) it else (it + ask) / 2.0 },
            bid = bid,
            ask = ask,
            epochSeconds = epoch,
            receivedAtEpochSeconds = received,
        ),
        m5 = m5,
        lastQuoteEpochSeconds = epoch,
    )

    private fun candles(count: Int = 30): List<Candle> {
        val base = 3500.0
        return (0 until count).map { index ->
            Candle(
                epochSeconds = NOW - (count - index) * 300L,
                open = base + index,
                high = base + index + 2.0,
                low = base + index - 2.0,
                close = base + index + 1.0,
            )
        }
    }

    @Test
    fun a_live_quote_is_recorded_with_its_spread() = runBlocking {
        repository.setCollecting(true)

        collector.onMarketState(state(), NOW)
        withTimeout(5_000) {
            while (database.spreadDao().count() == 0) delay(20)
        }

        val row = database.spreadDao().all().first()
        assertEquals(0.62, row.spread, 1e-9)
        assertEquals(3500.31, row.mid, 1e-9)
        assertEquals("frxXAUUSD", row.symbol)
        assertEquals("Connecté", row.wsState)
    }

    @Test
    fun the_atr_of_the_received_candles_is_stored() = runBlocking {
        repository.setCollecting(true)

        collector.onMarketState(state(m5 = candles()), NOW)
        withTimeout(5_000) {
            while (database.spreadDao().count() == 0) delay(20)
        }

        val row = database.spreadDao().all().first()
        assertTrue(row.atrM5 != null && row.atrM5!! > 0.0)
    }

    @Test
    fun without_candles_the_atr_stays_empty_instead_of_being_invented() = runBlocking {
        repository.setCollecting(true)

        collector.onMarketState(state(m5 = emptyList()), NOW)
        withTimeout(5_000) {
            while (database.spreadDao().count() == 0) delay(20)
        }

        assertNull(database.spreadDao().all().first().atrM5)
    }

    @Test
    fun a_quote_without_bid_or_ask_produces_nothing() = runBlocking {
        repository.setCollecting(true)

        collector.onMarketState(state(bid = null, ask = null), NOW)
        collector.onMarketState(state(bid = 3500.0, ask = null), NOW)
        delay(200)

        assertEquals(0, database.spreadDao().count())
    }

    @Test
    fun a_stale_quote_is_never_stored_as_current() = runBlocking {
        repository.setCollecting(true)

        // Cotation reçue il y a deux minutes : au-delà du seuil de 30 s.
        collector.onMarketState(state(received = NOW - 120), NOW)
        delay(200)

        assertEquals(0, database.spreadDao().count())
        assertEquals(1, repository.counters().stale)
    }

    @Test
    fun nothing_is_recorded_while_the_collection_is_closed() = runBlocking {
        collector.onMarketState(state(), NOW)
        delay(200)

        assertEquals(0, database.spreadDao().count())
    }

    @Test
    fun the_same_market_state_twice_is_written_once() = runBlocking {
        repository.setCollecting(true)

        collector.onMarketState(state(), NOW)
        withTimeout(5_000) {
            while (database.spreadDao().count() == 0) delay(20)
        }
        collector.onMarketState(state(), NOW)
        delay(200)

        assertEquals(1, database.spreadDao().count())
        assertEquals(1, repository.counters().duplicate)
    }

    @Test
    fun a_disconnected_socket_does_not_break_the_next_quote() = runBlocking {
        repository.setCollecting(true)

        collector.onMarketState(state(), NOW)
        withTimeout(5_000) {
            while (database.spreadDao().count() == 0) delay(20)
        }
        collector.onMarketState(state(connected = false, epoch = NOW + 1), NOW + 1)
        collector.onMarketState(state(bid = 3501.0, ask = 3501.62, epoch = NOW + 2), NOW + 2)

        withTimeout(5_000) {
            while (database.spreadDao().count() < 2) delay(20)
        }
        assertEquals(2, database.spreadDao().count())
    }

    private companion object {
        const val DB_NAME = "spread_collector_test.db"
        const val NOW = 1_795_700_000L
    }
}
