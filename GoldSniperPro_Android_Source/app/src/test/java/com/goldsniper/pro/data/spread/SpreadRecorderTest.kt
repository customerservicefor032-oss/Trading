package com.goldsniper.pro.data.spread

import com.goldsniper.pro.domain.spread.SpreadSample
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Ce qui entre en base est décidé ici. Les trois protections demandées — pas de cotation
 * périmée, pas de doublon, cadence maîtrisée — sont vérifiées séparément.
 */
class SpreadRecorderTest {

    private fun sample(
        epoch: Long,
        bid: Double = 3500.0,
        ask: Double = 3500.62,
        age: Long = 1,
    ) = SpreadSample(
        epochSeconds = epoch,
        receivedAtMillis = epoch * 1000,
        bid = bid,
        ask = ask,
        atrM5 = 4.0,
        quoteAgeSeconds = age,
        wsState = "Connecté",
        symbol = "frxXAUUSD",
    )

    @Test
    fun a_fresh_quote_is_accepted() {
        val recorder = SpreadRecorder()

        assertTrue(recorder.accept(sample(1_000)))
        assertEquals(1, recorder.counters().accepted)
        assertEquals(0, recorder.counters().rejected)
    }

    @Test
    fun a_quote_without_a_valid_ask_is_dropped() {
        val recorder = SpreadRecorder()

        assertFalse(recorder.accept(sample(1_000, bid = 3501.0, ask = 3500.0)))
        assertFalse(recorder.accept(sample(1_001, bid = 0.0, ask = 3500.0)))

        assertEquals(0, recorder.counters().accepted)
        assertEquals(2, recorder.counters().invalid)
    }

    @Test
    fun a_stale_quote_is_never_stored_as_current() {
        val recorder = SpreadRecorder(maxQuoteAgeSeconds = 30)

        assertFalse(recorder.accept(sample(1_000, age = 31)))
        assertEquals(1, recorder.counters().stale)
        assertEquals(0, recorder.counters().accepted)
    }

    @Test
    fun a_quote_dated_in_the_future_is_dropped() {
        val recorder = SpreadRecorder(maxFutureSkewSeconds = 5)

        assertFalse(recorder.accept(sample(1_000, age = -60)))
        assertEquals(1, recorder.counters().stale)
    }

    @Test
    fun the_same_quote_twice_is_a_duplicate() {
        val recorder = SpreadRecorder()

        assertTrue(recorder.accept(sample(1_000)))
        assertFalse(recorder.accept(sample(1_000)))

        assertEquals(1, recorder.counters().accepted)
        assertEquals(1, recorder.counters().duplicate)
    }

    @Test
    fun two_ticks_in_the_same_second_are_throttled() {
        val recorder = SpreadRecorder(minIntervalSeconds = 1)

        assertTrue(recorder.accept(sample(1_000)))
        assertFalse(recorder.accept(sample(1_000, bid = 3500.1, ask = 3500.7)))
        assertTrue(recorder.accept(sample(1_001)))

        assertEquals(2, recorder.counters().accepted)
        assertEquals(1, recorder.counters().tooSoon)
    }

    @Test
    fun a_reconnection_accepts_the_first_tick_immediately() {
        val recorder = SpreadRecorder(minIntervalSeconds = 1)

        assertTrue(recorder.accept(sample(1_000)))
        assertFalse(recorder.accept(sample(1_000, bid = 3500.5, ask = 3501.0)))

        recorder.onConnectionState(connected = false)
        assertTrue(recorder.accept(sample(1_000, bid = 3500.5, ask = 3501.0)))

        assertEquals(2, recorder.counters().accepted)
    }

    @Test
    fun reset_clears_every_counter() {
        val recorder = SpreadRecorder()

        recorder.accept(sample(1_000))
        recorder.accept(sample(1_000, bid = 3400.0, ask = 3400.5))
        recorder.reset()

        assertEquals(SpreadRecorder.Counters(), recorder.counters())
        assertTrue(recorder.accept(sample(1_000)))
    }
}
