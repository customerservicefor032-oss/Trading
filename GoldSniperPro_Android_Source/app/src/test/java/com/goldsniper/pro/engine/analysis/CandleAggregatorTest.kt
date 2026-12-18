package com.goldsniper.pro.engine.analysis

import com.goldsniper.pro.domain.Candle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CandleAggregatorTest {

    private fun candle(epoch: Long, open: Double, close: Double, high: Double, low: Double) =
        Candle(epoch, open, high, low, close)

    @Test
    fun twelve_five_minute_candles_become_one_hour() {
        val source = (0 until 12).map { index ->
            candle(3_600L + index * 300L, 100.0 + index, 100.5 + index, 101.0 + index, 99.0 + index)
        }

        val hourly = CandleAggregator.aggregate(source, 300L, 3600L)

        assertEquals(1, hourly.size)
        assertEquals(3_600L, hourly.first().epochSeconds)
        assertEquals(100.0, hourly.first().open, 1e-9)
        assertEquals(111.5, hourly.first().close, 1e-9)
        assertEquals(112.0, hourly.first().high, 1e-9)
        assertEquals(99.0, hourly.first().low, 1e-9)
    }

    @Test
    fun an_incomplete_period_is_dropped_not_completed() {
        // 12 bougies complètes + 5 bougies d'une heure incomplète.
        val source = (0 until 17).map { index ->
            candle(3_600L + index * 300L, 100.0, 100.0, 101.0, 99.0)
        }

        val hourly = CandleAggregator.aggregate(source, 300L, 3600L)

        assertEquals(1, hourly.size)
    }

    @Test
    fun period_start_is_aligned_like_exchange_candles() {
        assertEquals(3_600L, CandleAggregator.periodStart(3_601L, 3600L))
        assertEquals(3_600L, CandleAggregator.periodStart(7_199L, 3600L))
        assertEquals(7_200L, CandleAggregator.periodStart(7_200L, 3600L))
        assertEquals(0L, CandleAggregator.periodStart(299L, 300L))
    }

    @Test
    fun a_non_multiple_target_is_refused() {
        val failure = runCatching { CandleAggregator.aggregate(listOf(candle(0, 1.0, 1.0, 1.0, 1.0)), 300L, 700L) }

        assertTrue(failure.isFailure)
    }

    @Test
    fun hour_four_is_built_from_four_hours() {
        val hourly = (0 until 8).map { index ->
            candle(index * 3600L, 100.0 + index, 100.5 + index, 101.0 + index, 99.0 + index)
        }

        val fourHours = CandleAggregator.aggregate(hourly, 3600L, 14400L)

        assertEquals(2, fourHours.size)
        assertEquals(100.0, fourHours[0].open, 1e-9)
        assertEquals(103.5, fourHours[0].close, 1e-9)
        assertEquals(104.0, fourHours[0].high, 1e-9)
        assertEquals(104.0, fourHours[1].open, 1e-9)
    }

    @Test
    fun no_candle_is_invented_when_the_source_is_empty() {
        assertTrue(CandleAggregator.aggregate(emptyList(), 300L, 3600L).isEmpty())
    }
}
