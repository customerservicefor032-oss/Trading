package com.goldsniper.pro.data.db

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.goldsniper.pro.domain.journal.JournalStats
import com.goldsniper.pro.domain.journal.SignalStatus
import com.goldsniper.pro.engine.EngineOutcome
import com.goldsniper.pro.engine.Signal
import com.goldsniper.pro.engine.SignalDirection
import com.goldsniper.pro.engine.SignalEngine
import com.goldsniper.pro.engine.SignalFixtures
import com.goldsniper.pro.engine.SignalPhase
import com.goldsniper.pro.engine.SignalProgress
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Persistance réelle : Room + SQLite sur une base fichier, ouverte puis refermée.
 * Aucun mock : mêmes DAO et même migration qu'en production.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class JournalRepositoryTest {

    private lateinit var context: Context
    private lateinit var database: JournalDatabase
    private lateinit var repository: JournalRepository

    private val m5 = SignalFixtures.m5()
    private val m15 = SignalFixtures.m15(m5)

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        context.deleteDatabase(DB_NAME)
        open()
    }

    @After
    fun tearDown() {
        database.close()
        context.deleteDatabase(DB_NAME)
    }

    private fun open() {
        database = JournalDatabase.build(context, DB_NAME, mainThreadQueries = true)
        repository = JournalRepository(database)
    }

    private fun buySignal(): Signal {
        val outcome = SignalEngine().evaluate(
            "frxXAUUSD", m5, m15, SignalFixtures.quote(m5), SignalFixtures.now(m5),
        )
        return (outcome as EngineOutcome.SignalReady).signal
    }

    private fun sellSignal(): Signal {
        val downM5 = SignalFixtures.m5(down = true)
        val outcome = SignalEngine().evaluate(
            "frxXAUUSD", downM5, SignalFixtures.m15(downM5), SignalFixtures.quote(downM5),
            SignalFixtures.now(downM5),
        )
        return (outcome as EngineOutcome.SignalReady).signal
    }

    private fun progress(
        phase: SignalPhase,
        entry: Boolean = false,
        tp1: Boolean = false,
        tp2: Boolean = false,
        tp3: Boolean = false,
        stop: Boolean = false,
    ) = SignalProgress(phase, entry, tp1, tp2, tp3, stop, null)

    @Test
    fun recordsEveryFieldOfTheSignal() = runBlocking {
        val signal = buySignal()
        val id = repository.recordSignal(signal)

        val stored = repository.signalById(id)
        assertNotNull(stored)
        stored!!
        assertEquals("frxXAUUSD", stored.symbol)
        assertEquals(SignalDirection.BUY, stored.direction)
        assertEquals(SignalStatus.PENDING, stored.status)
        assertEquals(signal.createdAtEpochSeconds, stored.createdAtEpochSeconds)
        assertEquals(signal.triggerCandleEpochSeconds, stored.triggerCandleEpochSeconds)
        assertEquals(signal.levels.entry, stored.entry, 0.0)
        assertEquals(signal.levels.stopLoss, stored.stopLoss, 0.0)
        assertEquals(signal.levels.tp1, stored.tp1, 0.0)
        assertEquals(signal.levels.tp2, stored.tp2, 0.0)
        assertEquals(signal.levels.tp3, stored.tp3, 0.0)
        assertEquals(signal.score.total, stored.score)
        assertEquals(signal.atr, stored.atr, 0.0)
        assertEquals(signal.adx, stored.adx, 0.0)
        assertEquals(signal.rsi, stored.rsi, 0.0)
        assertEquals(signal.spread, stored.spread, 0.0)
        assertEquals(signal.expiresAtEpochSeconds, stored.expiresAtEpochSeconds)
        assertEquals(JournalRepository.QUOTE_SOURCE, stored.quoteSource)
        assertNull("Aucun résultat à l'ouverture", stored.resultR)
        assertNull(stored.closedAtEpochSeconds)
    }

    @Test
    fun statusFollowsTheTrackerWithoutEverGoingBackwards() = runBlocking {
        val signal = buySignal()
        val id = repository.recordSignal(signal)
        val now = signal.createdAtEpochSeconds + 300

        assertEquals(SignalStatus.PENDING, repository.syncStatus(id, progress(SignalPhase.PENDING), now))
        assertEquals(
            SignalStatus.ACTIVE,
            repository.syncStatus(id, progress(SignalPhase.ACTIVE, entry = true), now + 60),
        )
        assertEquals(
            SignalStatus.TP1,
            repository.syncStatus(id, progress(SignalPhase.ACTIVE, entry = true, tp1 = true), now + 120),
        )
        assertEquals(
            SignalStatus.TP2,
            repository.syncStatus(
                id,
                progress(SignalPhase.ACTIVE, entry = true, tp1 = true, tp2 = true),
                now + 180,
            ),
        )
        assertEquals(
            SignalStatus.TP3,
            repository.syncStatus(
                id,
                progress(SignalPhase.FINISHED_TP3, entry = true, tp1 = true, tp2 = true, tp3 = true),
                now + 240,
            ),
        )

        // Une cotation rejouée ne doit pas faire reculer le statut.
        assertEquals(
            SignalStatus.TP3,
            repository.syncStatus(id, progress(SignalPhase.ACTIVE, entry = true), now + 300),
        )

        val stored = repository.signalById(id)!!
        assertEquals(SignalStatus.TP3, stored.status)
        assertTrue(stored.tp1Hit && stored.tp2Hit && stored.tp3Hit)
        assertFalse(stored.stopHit)
        assertEquals(2.2, stored.resultR!!, 1e-6)
        assertEquals(now + 240, stored.closedAtEpochSeconds)
    }

    @Test
    fun stopAfterEntryProducesMinusOneR() = runBlocking {
        val signal = buySignal()
        val id = repository.recordSignal(signal)
        repository.syncStatus(
            id,
            progress(SignalPhase.ACTIVE, entry = true),
            signal.createdAtEpochSeconds + 300,
        )
        repository.syncStatus(
            id,
            progress(SignalPhase.FINISHED_SL, entry = true, stop = true),
            signal.createdAtEpochSeconds + 600,
        )

        val stored = repository.signalById(id)!!
        assertEquals(SignalStatus.SL, stored.status)
        assertTrue(stored.stopHit)
        assertEquals(-1.0, stored.resultR!!, 1e-6)
        assertNotNull(stored.closedAtEpochSeconds)
    }

    @Test
    fun expiryAndInvalidationCarryNoResult() = runBlocking {
        val expiredId = repository.recordSignal(buySignal())
        repository.syncStatus(expiredId, progress(SignalPhase.EXPIRED), 1_700_000_900)

        val sellId = repository.recordSignal(sellSignal())
        repository.syncStatus(sellId, progress(SignalPhase.INVALIDATED, stop = true), 1_700_000_900)

        val expired = repository.signalById(expiredId)!!
        val invalidated = repository.signalById(sellId)!!
        assertEquals(SignalStatus.EXPIRED, expired.status)
        assertNull("Une expiration ne produit ni gain ni perte", expired.resultR)
        assertEquals(SignalStatus.INVALIDATED, invalidated.status)
        assertNull("Une invalidation ne produit ni gain ni perte", invalidated.resultR)
    }

    @Test
    fun dataSurvivesClosingAndReopeningTheDatabase() = runBlocking {
        val signal = buySignal()
        val id = repository.recordSignal(signal)
        repository.syncStatus(
            id,
            progress(SignalPhase.FINISHED_TP3, entry = true, tp1 = true, tp2 = true, tp3 = true),
            signal.createdAtEpochSeconds + 600,
        )
        val tradeId = repository.registerManualExecution(
            signalId = id,
            symbol = signal.symbol,
            direction = signal.direction,
            entryPrice = signal.levels.entry,
            stopLoss = signal.levels.stopLoss,
            volumeLots = 0.01,
            openedAtEpochSeconds = signal.createdAtEpochSeconds + 30,
        )

        database.close()
        open()

        val stored = repository.signalById(id)
        assertNotNull("Le signal doit survivre à la fermeture de l'application", stored)
        assertEquals(SignalStatus.TP3, stored!!.status)
        assertEquals(2.2, stored.resultR!!, 1e-6)

        val trades = repository.observeManualTrades().first()
        assertEquals(1, trades.size)
        assertEquals(tradeId, trades.first().id)
        assertEquals(0.01, trades.first().volumeLots, 0.0)
        assertNull("Aucun résultat sans prix de sortie", trades.first().resultR)
    }

    @Test
    fun manualExecutionIsSeparateAndCarriesNoResultUntilClosed() = runBlocking {
        val signal = buySignal()
        val id = repository.recordSignal(signal)

        val tradeId = repository.registerManualExecution(
            signalId = id,
            symbol = signal.symbol,
            direction = signal.direction,
            entryPrice = signal.levels.entry,
            stopLoss = signal.levels.stopLoss,
            volumeLots = 0.01,
            openedAtEpochSeconds = signal.createdAtEpochSeconds + 30,
            note = "test",
        )

        val opened = repository.observeManualTrades().first().single()
        assertEquals(id, opened.signalId)
        assertFalse(opened.isClosed)
        assertNull(opened.resultR)

        assertNull("Prix de sortie invalide : rien n'est écrit", repository.closeManualTrade(tradeId, 0.0, 1_700_000_999))
        assertNull(repository.observeManualTrades().first().single().resultR)

        val exit = signal.levels.entry + signal.levels.riskPerUnit * 1.5
        val result = repository.closeManualTrade(tradeId, exit, 1_700_000_999)
        assertEquals(1.5, result!!, 1e-6)

        val closed = repository.observeManualTrades().first().single()
        assertTrue(closed.isClosed)
        assertEquals(1.5, closed.resultR!!, 1e-6)
        assertEquals(exit, closed.exitPrice!!, 1e-9)
    }

    @Test
    fun statisticsAggregateWhatIsActuallyStored() = runBlocking {
        val buy = buySignal()
        val buyId = repository.recordSignal(buy)
        repository.syncStatus(
            buyId,
            progress(SignalPhase.FINISHED_TP3, entry = true, tp1 = true, tp2 = true, tp3 = true),
            buy.createdAtEpochSeconds + 600,
        )

        val sell = sellSignal()
        val sellId = repository.recordSignal(sell)
        repository.syncStatus(
            sellId,
            progress(SignalPhase.ACTIVE, entry = true),
            sell.createdAtEpochSeconds + 300,
        )
        repository.syncStatus(
            sellId,
            progress(SignalPhase.FINISHED_SL, entry = true, stop = true),
            sell.createdAtEpochSeconds + 600,
        )

        val expiredId = repository.recordSignal(
            buy.copy(triggerCandleEpochSeconds = buy.triggerCandleEpochSeconds + 300),
        )
        repository.syncStatus(expiredId, progress(SignalPhase.EXPIRED), buy.createdAtEpochSeconds + 900)

        val stats = JournalStats.from(repository.observeSignals().first())
        assertEquals(3, stats.total)
        assertEquals(2, stats.buyCount)
        assertEquals(1, stats.sellCount)
        assertEquals(0, stats.openCount)
        assertEquals(1, stats.tp1Count)
        assertEquals(1, stats.tp2Count)
        assertEquals(1, stats.tp3Count)
        assertEquals(1, stats.slCount)
        assertEquals(1, stats.expiredCount)
        assertEquals(0, stats.invalidatedCount)
        assertEquals("Seuls TP3 et SL produisent un R", 2, stats.settledCount)
        assertEquals(1.2, stats.totalR, 1e-6)
    }

    @Test
    fun daoAggregatesMatchTheStoredRows() = runBlocking {
        val buy = buySignal()
        val id = repository.recordSignal(buy)
        repository.syncStatus(
            id,
            progress(SignalPhase.FINISHED_TP3, entry = true, tp1 = true, tp2 = true, tp3 = true),
            buy.createdAtEpochSeconds + 600,
        )
        val dao = database.signalDao()
        assertEquals(1, dao.count())
        assertEquals(1, dao.countByDirection("BUY"))
        assertEquals(0, dao.countByDirection("SELL"))
        assertEquals(2.2, dao.totalR(), 1e-6)
        assertEquals(1, dao.all().size)
        assertTrue(dao.openSignals().isEmpty())
    }

    private companion object {
        const val DB_NAME = "journal-test.db"
    }
}
