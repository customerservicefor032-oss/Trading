package com.goldsniper.pro.notify

import com.goldsniper.pro.domain.Candle
import com.goldsniper.pro.domain.ConnectionState
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.domain.Quote
import com.goldsniper.pro.domain.SymbolInfo
import com.goldsniper.pro.domain.journal.SignalStatus
import com.goldsniper.pro.engine.EngineOutcome
import com.goldsniper.pro.engine.Signal
import com.goldsniper.pro.engine.SignalDirection
import com.goldsniper.pro.engine.SignalEngine
import com.goldsniper.pro.engine.SignalFixtures
import com.goldsniper.pro.engine.SignalPhase
import com.goldsniper.pro.engine.SignalProgress
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Décisions de notification, testées sans Android : fraîcheur des données,
 * unicité des événements, reprise après redémarrage.
 */
class TradeEventPolicyTest {

    private val m5 = SignalFixtures.m5()

    private val signal: Signal = run {
        val outcome = SignalEngine().evaluate(
            "frxXAUUSD", m5, SignalFixtures.m15(m5), SignalFixtures.quote(m5), SignalFixtures.now(m5),
        )
        (outcome as EngineOutcome.SignalReady).signal
    }

    private fun market(
        at: Long = SignalFixtures.now(m5),
        price: Double = signal.levels.entry,
        candles: List<Candle> = m5,
    ) = MarketState(
        connection = ConnectionState.Connected(at),
        symbol = SymbolInfo("frxXAUUSD", "Gold/USD", "commodities", isOpen = true),
        quote = Quote("frxXAUUSD", price, bid = price - 0.2, epochSeconds = at),
        m5 = candles,
        m15 = SignalFixtures.m15(m5),
        lastQuoteEpochSeconds = at,
    )

    private fun pending() = SignalProgress(SignalPhase.PENDING)
    private fun active() = SignalProgress(SignalPhase.ACTIVE, entryReached = true)
    private fun tp1() = SignalProgress(SignalPhase.ACTIVE, entryReached = true, tp1Hit = true)
    private fun tp2() =
        SignalProgress(SignalPhase.ACTIVE, entryReached = true, tp1Hit = true, tp2Hit = true)
    private fun tp3() = SignalProgress(
        SignalPhase.FINISHED_TP3, entryReached = true, tp1Hit = true, tp2Hit = true, tp3Hit = true,
    )
    private fun sl() = SignalProgress(SignalPhase.FINISHED_SL, entryReached = true, stopHit = true)

    private fun now() = SignalFixtures.now(m5)

    @Test
    fun newSignalNotifiesOnceWithItsEntryPrice() {
        val policy = TradeEventPolicy()
        val events = policy.events(signal, pending(), market(), now())

        assertEquals(1, events.size)
        assertEquals(TradeEventKind.NEW_SIGNAL, events.first().kind)
        assertEquals(signal.levels.entry, events.first().price, 0.0)
        assertEquals(SignalDirection.BUY, events.first().direction)
        assertEquals("frxXAUUSD", events.first().symbol)

        assertTrue(policy.events(signal, pending(), market(), now() + 5).isEmpty())
    }

    @Test
    fun eachMilestoneIsNotifiedExactlyOnce() {
        val policy = TradeEventPolicy()
        val seen = mutableListOf<TradeEventKind>()

        seen += policy.events(signal, pending(), market(at = now()), now()).map { it.kind }
        seen += policy.events(signal, active(), market(at = now() + 60), now() + 60).map { it.kind }
        seen += policy.events(signal, active(), market(at = now() + 120), now() + 120).map { it.kind }
        seen += policy.events(signal, tp1(), market(at = now() + 180), now() + 180).map { it.kind }
        seen += policy.events(signal, tp2(), market(at = now() + 240), now() + 240).map { it.kind }
        seen += policy.events(signal, tp3(), market(at = now() + 300), now() + 300).map { it.kind }
        seen += policy.events(signal, tp3(), market(at = now() + 360), now() + 360).map { it.kind }

        assertEquals(
            listOf(
                TradeEventKind.NEW_SIGNAL,
                TradeEventKind.ACTIVATED,
                TradeEventKind.TP1,
                TradeEventKind.TP2,
                TradeEventKind.TP3,
            ),
            seen,
        )
    }

    @Test
    fun milestonePricesAreTheLevelsOfTheSignal() {
        val policy = TradeEventPolicy()
        policy.events(signal, pending(), market(), now())

        val activation = policy.events(signal, active(), market(at = now() + 60), now() + 60).single()
        assertEquals(signal.levels.entry, activation.price, 0.0)

        val firstTarget = policy.events(signal, tp1(), market(at = now() + 120), now() + 120).single()
        assertEquals(signal.levels.tp1, firstTarget.price, 0.0)

        val stop = policy.events(signal, sl(), market(at = now() + 180), now() + 180).single()
        assertEquals(TradeEventKind.SL, stop.kind)
        assertEquals(signal.levels.stopLoss, stop.price, 0.0)
    }

    @Test
    fun staleQuoteProducesNoNotification() {
        val policy = TradeEventPolicy()
        val events = policy.events(
            signal,
            active(),
            market(at = now() - 120),
            now(),
        )
        assertTrue("Cotation de plus de 90 s : aucune alerte", events.isEmpty())
    }

    @Test
    fun staleCandlesProduceNoNotification() {
        val policy = TradeEventPolicy()
        val oldCandles = m5.map { it.copy(epochSeconds = it.epochSeconds - 3600) }

        val events = policy.events(
            signal,
            active(),
            market(at = now(), candles = oldCandles),
            now(),
        )
        assertTrue("Bougies trop anciennes : aucune alerte", events.isEmpty())
    }

    @Test
    fun staleM15BlocksNotificationsEvenWhenM5IsFresh() {
        val policy = TradeEventPolicy()
        val oldM15 = SignalFixtures.m15(m5).map { it.copy(epochSeconds = it.epochSeconds - 1_200) }
        val market = market().copy(m15 = oldM15)

        val events = policy.events(signal, active(), market, now())
        assertTrue("M15 périmées : aucune alerte, comme sur l'écran Signaux", events.isEmpty())
    }

    @Test
    fun candleClosedTwelveMinutesAgoStillAllowsNotifications() {
        // Seuil unique de 15 min après clôture : 12 min doit passer (l'ancien seuil de 10 min bloquait).
        val policy = TradeEventPolicy()
        val shifted = m5.map { it.copy(epochSeconds = it.epochSeconds - 720) }

        val events = policy.events(signal, active(), market(candles = shifted), now())
        assertTrue("Clôture de 12 min : l'alerte doit passer", events.isNotEmpty())
    }

    @Test
    fun missingQuoteProducesNoNotification() {
        val policy = TradeEventPolicy()
        val noQuote = market().copy(quote = null, lastQuoteEpochSeconds = null)

        assertTrue(policy.events(signal, active(), noQuote, now()).isEmpty())
    }

    @Test
    fun expirationAndInvalidationAreNotifiedWithTheRealPrice() {
        val policy = TradeEventPolicy()
        policy.events(signal, pending(), market(), now())

        val events = policy.events(
            signal,
            SignalProgress(SignalPhase.EXPIRED),
            market(at = now() + 300, price = 2405.75),
            now() + 300,
        )
        assertEquals(1, events.size)
        assertEquals(TradeEventKind.EXPIRED, events.first().kind)
        assertEquals(2405.75, events.first().price, 0.0)

        val policy2 = TradeEventPolicy()
        policy2.events(signal, pending(), market(), now())
        val invalidated = policy2.events(
            signal,
            SignalProgress(SignalPhase.INVALIDATED),
            market(at = now() + 300, price = 2396.40),
            now() + 300,
        ).single()
        assertEquals(TradeEventKind.INVALIDATED, invalidated.kind)
        assertEquals(2396.40, invalidated.price, 0.0)
    }

    @Test
    fun seededFromJournalDoesNotRepeatPastEvents() {
        val policy = TradeEventPolicy()
        policy.seed(SignalPipelineKey.of(signal), SignalStatus.TP1)

        assertTrue(
            "Après redémarrage, un signal déjà en TP1 ne renotifie ni NEW_SIGNAL ni TP1",
            policy.events(signal, tp1(), market(), now()).isEmpty(),
        )

        val next = policy.events(signal, tp2(), market(at = now() + 300), now() + 300)
        assertEquals(listOf(TradeEventKind.TP2), next.map { it.kind })
    }

    @Test
    fun aDifferentSignalStartsItsOwnSequence() {
        val policy = TradeEventPolicy()
        policy.events(signal, pending(), market(), now())

        val other = signal.copy(triggerCandleEpochSeconds = signal.triggerCandleEpochSeconds + 300)
        val events = policy.events(other, pending(), market(at = now() + 300), now() + 300)
        assertEquals(listOf(TradeEventKind.NEW_SIGNAL), events.map { it.kind })
    }

    @Test
    fun sellSignalIsLabelledAsSell() {
        val downM5 = SignalFixtures.m5(down = true)
        val sell = (SignalEngine().evaluate(
            "frxXAUUSD", downM5, SignalFixtures.m15(downM5), SignalFixtures.quote(downM5),
            SignalFixtures.now(downM5),
        ) as EngineOutcome.SignalReady).signal
        assertEquals(SignalDirection.SELL, sell.direction)

        val policy = TradeEventPolicy()
        val sellMarket = market(
            at = SignalFixtures.now(downM5),
            price = sell.levels.entry,
            candles = downM5,
        )
        val event = policy.events(sell, pending(), sellMarket, SignalFixtures.now(downM5)).single()
        assertEquals(TradeEventKind.NEW_SIGNAL, event.kind)
        assertFalse(event.isBuy)
    }
}
