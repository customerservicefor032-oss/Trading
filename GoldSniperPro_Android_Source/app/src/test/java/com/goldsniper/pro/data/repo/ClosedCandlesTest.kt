package com.goldsniper.pro.data.repo

import com.goldsniper.pro.data.deriv.DerivConfig
import com.goldsniper.pro.domain.Candle
import com.goldsniper.pro.domain.ConnectionState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Une bougie en cours de formation ne doit jamais entrer dans le moteur :
 * son sommet et son creux bougent encore, ce qui ferait repaint les signaux.
 */
class ClosedCandlesTest {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val now = 1_800_000_000L

    @After
    fun tearDown() = scope.cancel()

    private fun candle(epoch: Long) = Candle(epoch, 2400.0, 2401.0, 2399.0, 2400.5)

    private fun repository(clock: () -> Long = { now }) = MarketRepository(
        config = DerivConfig("wss://example.test/ws", "12345"),
        network = FakeNetwork(),
        transportFactory = { ScriptedDerivTransport() },
        scope = scope,
        clock = clock,
    )

    @Test
    fun theFormingCandleIsDropped() {
        val repo = repository()
        val candles = listOf(candle(now - 900), candle(now - 600), candle(now - 300), candle(now))

        val closed = repo.closedCandles(candles, 300)

        assertEquals(3, closed.size)
        assertEquals(now - 900, closed.first().epochSeconds)
        assertEquals(now - 300, closed.last().epochSeconds)
    }

    @Test
    fun aCandleIsKeptOnlyOnceItsWindowIsOver() {
        val repo = repository()
        // La bougie ouverte à now-300 se ferme exactement à now.
        assertEquals(1, repo.closedCandles(listOf(candle(now - 300)), 300).size)
        assertEquals(0, repo.closedCandles(listOf(candle(now - 299)), 300).size)
    }

    @Test
    fun theRepositoryNeverPublishesAnOpenCandle() = runBlocking {
        val repo = repository()
        try {
            repo.start()
            val state = withTimeout(5_000) { repo.state.first { it.hasLiveData } }

            assertTrue(state.connection is ConnectionState.Connected)
            // Les trames scriptées datent de 2023 : toutes clôturées par rapport à l'horloge du test.
            assertTrue(state.m5.isNotEmpty())
            assertTrue(
                "Aucune bougie ne doit dépasser l'horloge",
                state.m5.all { it.epochSeconds + 300 <= now },
            )
        } finally {
            repo.stop()
        }
    }

    @Test
    fun aClockInTheFutureKeepsOnlyWhatIsReallyClosed() {
        // Horloge figée juste après l'ouverture de la dernière bougie : elle doit être exclue.
        val repo = repository(clock = { 1_700_000_301L })
        val candles = listOf(candle(1_700_000_000), candle(1_700_000_300))

        val closed = repo.closedCandles(candles, 300)

        assertEquals(listOf(1_700_000_000L), closed.map { it.epochSeconds })
    }
}
