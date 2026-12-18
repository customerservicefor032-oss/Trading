package com.goldsniper.pro.domain.spread

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SpreadStatsTest {

    private fun sample(epoch: Long, spread: Double, age: Long = 1, atr: Double? = 4.0) =
        SpreadSample(
            epochSeconds = epoch,
            receivedAtMillis = epoch * 1000,
            bid = 3500.0,
            ask = 3500.0 + spread,
            atrM5 = atr,
            quoteAgeSeconds = age,
            wsState = "Connecté",
            symbol = "frxXAUUSD",
        )

    @Test
    fun spread_and_mid_are_derived_from_bid_and_ask() {
        val row = sample(1_000, 0.62)

        assertEquals(0.62, row.spread, 1e-9)
        assertEquals(3500.31, row.mid, 1e-9)
        assertTrue(row.isValid)
    }

    @Test
    fun an_inverted_quote_is_invalid() {
        val row = SpreadSample(1_000, 1_000_000, bid = 3501.0, ask = 3500.0,
            atrM5 = null, quoteAgeSeconds = 0, wsState = "Connecté", symbol = "frxXAUUSD")

        assertTrue(!row.isValid)
    }

    @Test
    fun median_averages_the_two_middle_values_when_the_count_is_even() {
        assertEquals(0.50, SpreadStats.median(listOf(0.40, 0.60))!!, 1e-9)
        assertEquals(0.50, SpreadStats.median(listOf(0.40, 0.50, 0.60))!!, 1e-9)
        assertEquals(1.50, SpreadStats.median(listOf(1.0, 1.0, 2.0, 2.0))!!, 1e-9)
        assertNull(SpreadStats.median(emptyList()))
    }

    @Test
    fun percentile_offsets_stay_inside_the_list() {
        assertEquals(0, SpreadStats.offsetFor(0.0, 10))
        assertEquals(9, SpreadStats.offsetFor(1.0, 10))
        assertEquals(0, SpreadStats.offsetFor(0.5, 1))
        assertEquals(0, SpreadStats.offsetFor(0.5, 0))
        assertEquals(8, SpreadStats.offsetFor(0.90, 10))
        // 0,95 × 9 = 8,55 : le rang le plus proche est 8, pas 9.
        assertEquals(8, SpreadStats.offsetFor(0.95, 10))
    }

    @Test
    fun the_snapshot_reports_every_requested_measure() {
        val samples = listOf(
            sample(1_000, 0.50),
            sample(1_001, 0.60),
            sample(1_002, 0.70),
            sample(1_003, 1.20),
        )

        val snapshot = SpreadStats.of(samples, collecting = true)

        assertEquals(4, snapshot.count)
        assertEquals(1.20, snapshot.current!!, 1e-9)
        assertEquals(0.65, snapshot.median!!, 1e-9)
        assertEquals(0.70, snapshot.p90!!, 1e-9)
        assertEquals(0.70, snapshot.p95!!, 1e-9)
        assertEquals(0.50, snapshot.min!!, 1e-9)
        assertEquals(1.20, snapshot.max!!, 1e-9)
        assertEquals(0.75, snapshot.mean!!, 1e-9)
        assertEquals(3L, snapshot.durationSeconds)
        assertTrue(snapshot.collecting)
        assertEquals(1, snapshot.bySession.size)
        assertEquals(4, snapshot.bySession.first().count)
    }

    @Test
    fun an_empty_snapshot_says_nothing_rather_than_zero() {
        val snapshot = SpreadStats.of(emptyList(), collecting = false)

        assertTrue(snapshot.isEmpty)
        assertEquals(0, snapshot.count)
        assertNull(snapshot.median)
        assertNull(snapshot.durationSeconds)
        assertEquals("—", snapshot.currentText())
    }

    @Test
    fun sessions_are_grouped_and_ordered() {
        // 11:00 UTC = 06:00 NY (Londres) ; 23:00 UTC = 18:00 NY (fermé)
        val samples = listOf(sample(1_000, 0.60), sample(1_001, 0.64))

        val groups = SpreadStats.bySession(samples)

        assertEquals(1, groups.size)
        assertEquals(MarketSession.of(1_000), groups.first().session)
        assertEquals(2, groups.first().count)
        assertEquals(0.62, groups.first().median!!, 1e-9)
    }
}
