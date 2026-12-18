package com.goldsniper.pro.engine

import com.goldsniper.pro.domain.Candle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SignalTrackerTest {

    private val engine = SignalEngine()
    private val tracker = SignalTracker()
    private val m5 = SignalFixtures.m5()

    private fun buySignal(): Signal {
        val outcome = engine.evaluate(
            "frxXAUUSD", m5, SignalFixtures.m15(m5), SignalFixtures.quote(m5), SignalFixtures.now(m5),
        )
        return (outcome as EngineOutcome.SignalReady).signal
    }

    /** Bougie dont le corps et les mèches restent strictement au-dessus de la zone d'entrée. */
    private fun candleAbove(offsetBars: Int, price: Double): Candle =
        Candle(
            epochSeconds = m5.last().epochSeconds + offsetBars * 300L,
            open = price,
            high = price + 0.2,
            low = price - 0.2,
            close = price + 0.1,
        )

    @Test
    fun pendingUntilEntryIsTouched() {
        val signal = buySignal()
        val progress = tracker.evaluate(signal, m5, null, SignalFixtures.now(m5))
        assertEquals(SignalPhase.PENDING, progress.phase)
        assertFalse(progress.entryReached)
    }

    @Test
    fun entryAvailableFromCurrentQuote() {
        val signal = buySignal()
        val quote = SignalFixtures.quote(m5)
        val progress = tracker.evaluate(signal, m5, quote, SignalFixtures.now(m5))
        assertEquals(SignalPhase.ACTIVE, progress.phase)
        assertTrue(progress.entryReached)
    }

    @Test
    fun expiresAfterTwoCandlesWithoutEntry() {
        val signal = buySignal()
        // Prix qui s'éloigne au-dessus de la zone d'entrée : l'entrée n'est jamais atteinte.
        val far = m5 + listOf(
            candleAbove(1, signal.levels.entry + 6.0),
            candleAbove(2, signal.levels.entry + 7.0),
            candleAbove(3, signal.levels.entry + 8.0),
        )
        val progress = tracker.evaluate(signal, far, null, far.last().epochSeconds + 300)
        assertEquals(SignalPhase.EXPIRED, progress.phase)
        assertFalse(progress.entryReached)
        assertTrue(progress.reason!!.contains("expiré"))
    }

    @Test
    fun invalidatedWhenStopCrossedBeforeEntry() {
        val signal = buySignal()
        // Gap sous le stop : le prix ne repasse jamais par la zone d'entrée.
        val stop = signal.levels.stopLoss
        val belowStop = Candle(
            epochSeconds = m5.last().epochSeconds + 300,
            open = stop - 0.6,
            high = stop - 0.2,
            low = stop - 1.2,
            close = stop - 0.5,
        )
        val progress = tracker.evaluate(signal, m5 + belowStop, null, SignalFixtures.now(m5) + 300)
        assertEquals(SignalPhase.INVALIDATED, progress.phase)
        assertTrue(progress.stopHit)
        assertFalse(progress.entryReached)
    }

    @Test
    fun tp1IsTrackedAfterEntry() {
        val signal = buySignal()
        val previous = m5.last()
        val entryCandle = Candle(
            epochSeconds = previous.epochSeconds + 300,
            open = signal.levels.entry,
            high = signal.levels.entry + 0.1,
            low = signal.levels.entry - 0.1,
            close = signal.levels.entry,
        )
        val tp1Candle = Candle(
            epochSeconds = entryCandle.epochSeconds + 300,
            open = signal.levels.entry,
            high = signal.levels.tp1 + 0.2,
            low = signal.levels.entry - 0.1,
            close = signal.levels.tp1,
        )
        val progress = tracker.evaluate(
            signal, m5 + entryCandle + tp1Candle, null, SignalFixtures.now(m5) + 600,
        )
        assertEquals(SignalPhase.ACTIVE, progress.phase)
        assertTrue(progress.entryReached)
        assertTrue(progress.tp1Hit)
        assertFalse(progress.tp2Hit)
    }

    @Test
    fun stopWinsWhenBothTouchedInSameCandle() {
        val signal = buySignal()
        val previous = m5.last()
        val entryCandle = Candle(
            epochSeconds = previous.epochSeconds + 300,
            open = signal.levels.entry,
            high = signal.levels.entry + 0.1,
            low = signal.levels.entry - 0.1,
            close = signal.levels.entry,
        )
        val ambiguous = Candle(
            epochSeconds = entryCandle.epochSeconds + 300,
            open = signal.levels.entry,
            high = signal.levels.tp3 + 1.0,
            low = signal.levels.stopLoss - 1.0,
            close = signal.levels.entry,
        )
        val progress = tracker.evaluate(
            signal, m5 + entryCandle + ambiguous, null, SignalFixtures.now(m5) + 600,
        )
        assertEquals(SignalPhase.FINISHED_SL, progress.phase)
        assertTrue(progress.stopHit)
    }

    @Test
    fun tp3EndsTheSignal() {
        val signal = buySignal()
        val previous = m5.last()
        val entryCandle = Candle(
            epochSeconds = previous.epochSeconds + 300,
            open = signal.levels.entry,
            high = signal.levels.entry + 0.1,
            low = signal.levels.entry - 0.1,
            close = signal.levels.entry,
        )
        val tp3Candle = Candle(
            epochSeconds = entryCandle.epochSeconds + 300,
            open = signal.levels.entry,
            high = signal.levels.tp3 + 0.5,
            low = signal.levels.entry - 0.1,
            close = signal.levels.tp3,
        )
        val progress = tracker.evaluate(
            signal, m5 + entryCandle + tp3Candle, null, SignalFixtures.now(m5) + 600,
        )
        assertEquals(SignalPhase.FINISHED_TP3, progress.phase)
        assertTrue(progress.tp1Hit && progress.tp2Hit && progress.tp3Hit)
    }

    @Test
    fun expiryDeadlineFollowsTwoCandles() {
        val signal = buySignal()
        assertEquals(
            signal.triggerCandleEpochSeconds + 3 * SignalFixtures.M5,
            signal.expiresAtEpochSeconds,
        )
    }

    @Test
    fun expiresWhenDeadlinePassesWithoutData() {
        val signal = buySignal()
        val progress = tracker.evaluate(signal, m5, null, signal.expiresAtEpochSeconds + 600)
        assertEquals(SignalPhase.EXPIRED, progress.phase)
    }
}
