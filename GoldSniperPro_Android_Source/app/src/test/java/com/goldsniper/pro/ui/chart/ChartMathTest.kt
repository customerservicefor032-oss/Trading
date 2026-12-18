package com.goldsniper.pro.ui.chart

import com.goldsniper.pro.domain.Candle
import com.goldsniper.pro.engine.Indicators
import com.goldsniper.pro.engine.Signal
import com.goldsniper.pro.engine.SignalDirection
import com.goldsniper.pro.engine.SignalLevels
import com.goldsniper.pro.engine.ScoreBreakdown
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Géométrie du graphique : fenêtre, zoom, bornes, niveaux. Aucune bougie inventée. */
class ChartMathTest {

    private val start = 1_700_000_000L

    private fun candles(count: Int, step: Long = 300L, base: Double = 2400.0): List<Candle> =
        (0 until count).map { index ->
            val price = base + index * 0.5
            Candle(
                epochSeconds = start + index * step,
                open = price,
                high = price + 1.0,
                low = price - 1.0,
                close = price + 0.3,
            )
        }

    private fun signal(): Signal = Signal(
        direction = SignalDirection.BUY,
        symbol = "frxXAUUSD",
        createdAtEpochSeconds = start,
        triggerCandleEpochSeconds = start,
        levels = SignalLevels(entry = 2410.0, stopLoss = 2405.0, tp1 = 2415.0, tp2 = 2420.0, tp3 = 2425.0),
        score = ScoreBreakdown(total = 80, components = emptyList()),
        atr = 4.0,
        spread = 0.9,
        adx = 25.0,
        rsi = 55.0,
        expiresAtEpochSeconds = start + 900,
        reasons = emptyList(),
    )

    @Test
    fun seriesKeepsTheLastTwoHundredRealCandles() {
        val input = candles(250)
        val series = ChartMath.series(input)

        assertEquals(ChartMath.HISTORY, series.candles.size)
        assertEquals("Aucune bougie fabriquée, aucune interpolation", input.takeLast(200), series.candles)
        assertEquals(input.last().epochSeconds, series.candles.last().epochSeconds)
    }

    @Test
    fun emptyInputNeverProducesCandles() {
        val series = ChartMath.series(emptyList())
        assertTrue(series.isEmpty)
        assertTrue(series.candles.isEmpty())
        assertTrue(series.ema9.isEmpty())
        assertTrue(ChartMath.visibleRange(series, ChartMath.Viewport()).isEmpty())
    }

    @Test
    fun emaSeriesAreAlignedWithTheCandles() {
        val input = candles(220)
        val series = ChartMath.series(input)
        val closes = input.takeLast(200).map { it.close }

        assertEquals(series.candles.size, series.ema9.size)
        assertEquals(series.candles.size, series.ema21.size)
        assertEquals(series.candles.size, series.ema50.size)
        assertEquals(Indicators.ema(closes, 9).last()!!, series.ema9.last()!!, 1e-9)
        assertEquals(Indicators.ema(closes, 21).last()!!, series.ema21.last()!!, 1e-9)
        assertEquals(Indicators.ema(closes, 50).last()!!, series.ema50.last()!!, 1e-9)
    }

    @Test
    fun visibleRangeFollowsTheZoom() {
        val series = ChartMath.series(candles(200))

        assertEquals(140..199, ChartMath.visibleRange(series, ChartMath.Viewport(visibleCount = 60)))
        assertEquals(170..199, ChartMath.visibleRange(series, ChartMath.Viewport(visibleCount = 30)))
        assertEquals(0..199, ChartMath.visibleRange(series, ChartMath.Viewport(visibleCount = 200)))
    }

    @Test
    fun panMovesTheWindowIntoTheHistory() {
        val series = ChartMath.series(candles(200))
        val viewport = ChartMath.Viewport(visibleCount = 60, panFromLatest = 10)

        assertEquals(130..189, ChartMath.visibleRange(series, viewport))
    }

    @Test
    fun zoomAndPanAreClamped() {
        val series = ChartMath.series(candles(50))

        assertEquals(ChartMath.MIN_VISIBLE, ChartMath.clampViewport(ChartMath.Viewport(visibleCount = 2), 50).visibleCount)
        assertEquals(50, ChartMath.clampViewport(ChartMath.Viewport(visibleCount = 999), 50).visibleCount)
        assertEquals(30, ChartMath.clampViewport(ChartMath.Viewport(visibleCount = 20, panFromLatest = 999), 50).panFromLatest)
        assertEquals(6f, ChartMath.clampViewport(ChartMath.Viewport(verticalZoom = 100f), 50).verticalZoom, 0f)
    }

    @Test
    fun aNewCandleDoesNotShiftTheViewAwayFromTheLatestOne() {
        val before = ChartMath.series(candles(100))
        val after = ChartMath.series(candles(101))
        val viewport = ChartMath.Viewport(visibleCount = 30)

        assertEquals(99, ChartMath.visibleRange(before, viewport).last)
        assertEquals(100, ChartMath.visibleRange(after, viewport).last)
    }

    @Test
    fun priceBoundsCoverVisibleCandlesOnly() {
        val series = ChartMath.series(candles(200))
        val range = ChartMath.visibleRange(series, ChartMath.Viewport(visibleCount = 20))
        val bounds = ChartMath.priceBounds(series, range)

        val visible = series.candles.subList(range.first, range.last + 1)
        assertEquals(visible.minOf { it.low }, bounds.start, 1e-9)
        assertEquals(visible.maxOf { it.high }, bounds.endInclusive, 1e-9)
    }

    @Test
    fun priceBoundsIncludeSignalLevelsSoNoLineLeavesTheFrame() {
        // Bougies bien au-dessus des niveaux : sans extension, le stop sortirait du cadre.
        val series = ChartMath.series(candles(60, base = 2500.0))
        val range = ChartMath.visibleRange(series, ChartMath.Viewport(visibleCount = 20))
        val levels = ChartMath.levels(signal())

        val plain = ChartMath.priceBounds(series, range)
        val withLevels = ChartMath.priceBounds(series, range, levels)

        assertTrue("Le stop doit être sous le cadre sans extension", levels.minOf { it.price } < plain.start)
        assertEquals(levels.minOf { it.price }, withLevels.start, 1e-9)
    }

    @Test
    fun verticalZoomNarrowsTheBounds() {
        val series = ChartMath.series(candles(60))
        val range = ChartMath.visibleRange(series, ChartMath.Viewport(visibleCount = 20))

        val normal = ChartMath.priceBounds(series, range)
        val zoomed = ChartMath.priceBounds(series, range, viewport = ChartMath.Viewport(verticalZoom = 2f))

        val normalSpan = normal.endInclusive - normal.start
        val zoomedSpan = zoomed.endInclusive - zoomed.start
        assertEquals(normalSpan / 2, zoomedSpan, 1e-9)
    }

    @Test
    fun xMappingStaysInsideTheDrawingAreaAndIsMonotonic() {
        val range = 10..19
        val width = 300f
        val xs = range.map { ChartMath.xFor(it, range, width) }

        assertTrue(xs.all { it in 0f..width })
        assertEquals(xs.sorted(), xs)
        assertTrue("Chaque bougie occupe une position distincte", xs.toSet().size == xs.size)
    }

    @Test
    fun yMappingPutsHigherPricesHigher() {
        val bounds = 2400.0..2500.0
        val high = ChartMath.yFor(2490.0, bounds, 200f)
        val low = ChartMath.yFor(2410.0, bounds, 200f)

        assertTrue(high < low)
    }

    @Test
    fun noLevelsAreDrawnWithoutASignal() {
        assertTrue(ChartMath.levels(null).isEmpty())
    }

    @Test
    fun levelsCoverEntryStopAndThreeTargets() {
        val labels = ChartMath.levels(signal()).map { it.label }
        assertEquals(listOf("Entrée", "SL", "TP1", "TP2", "TP3"), labels)
    }

    @Test
    fun timeframeSwitchUsesTheSeriesOfThatTimeframe() {
        val m5 = candles(120, step = 300L)
        val m15 = candles(80, step = 900L, base = 2500.0)

        val seriesM5 = ChartMath.series(m5)
        val seriesM15 = ChartMath.series(m15)

        assertEquals(m5.last().epochSeconds, seriesM5.candles.last().epochSeconds)
        assertEquals(m15.last().epochSeconds, seriesM15.candles.last().epochSeconds)
        assertFalse(seriesM5.candles.last().epochSeconds == seriesM15.candles.last().epochSeconds)
    }

    @Test
    fun ema200IsExposedAndAlignedWithTheCandles() {
        val source = candles(400)
        val series = ChartMath.series(source)

        assertEquals(ChartMath.HISTORY, series.candles.size)
        assertEquals(series.candles.size, series.ema200.size)
        assertEquals(series.candles.size, series.ema50.size)
    }

    @Test
    fun ema200IsComputedOnTheWholeSeriesNotOnTheDisplayedWindow() {
        // Saut de régime : la fenêtre seule réinitialiserait l'amorce de l'EMA200.
        val source = (0 until 400).map { index ->
            val price = if (index < 200) 2400.0 else 2500.0
            Candle(start + index * 300L, price, price + 0.5, price - 0.5, price)
        }
        val series = ChartMath.series(source)
        val fullEma200 = Indicators.ema(source.map { it.close }, 200).last()

        assertEquals(fullEma200!!, series.ema200.last()!!, 1e-9)
        // Découper la fenêtre avant le calcul donnerait une autre valeur.
        val windowOnly = Indicators.ema(series.candles.map { it.close }, 200).last()
        assertTrue(
            "L'EMA200 de la fenêtre seule doit différer de la valeur sur toute la série",
            kotlin.math.abs(windowOnly!! - fullEma200) > 1e-6,
        )
    }

    @Test
    fun emptySeriesHasNoEma200() {
        val series = ChartMath.series(emptyList())

        assertTrue(series.ema200.isEmpty())
        assertTrue(series.ema50.isEmpty())
        assertTrue(series.candles.isEmpty())
    }
}
