package com.goldsniper.pro.engine

import com.goldsniper.pro.domain.Candle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Vérifie les indicateurs contre des valeurs de référence calculées par une
 * implémentation indépendante (Python), sur une série déterministe identique.
 * Tolérance : 1e-9 (les deux implémentations utilisent des doubles IEEE 754).
 */
class IndicatorsTest {

    private val candles = Fixtures.candles()
    private val closes = candles.map { it.close }

    private fun assertClose(expected: Double, actual: Double?, label: String) {
        requireNotNull(actual) { "$label : valeur nulle alors qu'une valeur était attendue" }
        assertEquals(label, expected, actual, 1e-9)
    }

    @Test
    fun emaMatchesIndependentReference() {
        val ema9 = Indicators.ema(closes, 9)
        val ema21 = Indicators.ema(closes, 21)
        val ema50 = Indicators.ema(closes, 50)
        val ema200 = Indicators.ema(closes, 200)

        assertClose(2419.7534663863, ema9[120], "EMA9[120]")
        assertClose(2424.2681640136, ema9[219], "EMA9[219]")
        assertClose(2417.8063575503, ema21[120], "EMA21[120]")
        assertClose(2422.2756589524, ema21[219], "EMA21[219]")
        assertClose(2416.1449906844, ema50[120], "EMA50[120]")
        assertClose(2420.2782983908, ema50[219], "EMA50[219]")
        assertClose(2416.6603094797, ema200[219], "EMA200[219]")
    }

    @Test
    fun emaWarmUpPositionsAreNull() {
        val ema9 = Indicators.ema(closes, 9)
        val ema200 = Indicators.ema(closes, 200)
        for (i in 0 until 8) assertNull("EMA9[$i] doit être nulle", ema9[i])
        for (i in 0 until 199) assertNull("EMA200[$i] doit être nulle", ema200[i])
    }

    @Test
    fun rsiMatchesIndependentReference() {
        val rsi = Indicators.rsi(closes, 14)
        assertNull("RSI avant la période de chauffe", rsi[13])
        assertClose(54.8054080425, rsi[120], "RSI14[120]")
        assertClose(51.7757465201, rsi[219], "RSI14[219]")
    }

    @Test
    fun rsiStaysWithinBounds() {
        Indicators.rsi(closes, 14).filterNotNull().forEach { value ->
            assertTrue("RSI hors bornes : $value", value in 0.0..100.0)
        }
    }

    @Test
    fun rsiIsHundredOnStrictlyRisingSeries() {
        val rising = Fixtures.trending(40).map { it.close }
        val rsi = Indicators.rsi(rising, 14)
        assertClose(100.0, rsi.last(), "RSI d'une série strictement croissante")
    }

    @Test
    fun macdMatchesIndependentReference() {
        val macd = Indicators.macd(closes)
        assertClose(1.6427959586, macd.macd[120], "MACD[120]")
        assertClose(1.8946297658, macd.macd[219], "MACD[219]")
        assertClose(0.8347484889, macd.signal[120], "Signal[120]")
        assertClose(1.4127626076, macd.signal[219], "Signal[219]")
        assertClose(0.8080474697, macd.histogram[120], "Histogramme[120]")
        assertClose(0.4818671582, macd.histogram[219], "Histogramme[219]")
    }

    @Test
    fun atrMatchesIndependentReference() {
        val atr = Indicators.atr(candles, 14)
        assertClose(6.6784823485, atr[120], "ATR14[120]")
        assertClose(6.3005712818, atr[219], "ATR14[219]")
    }

    @Test
    fun atrEqualsRangeOnConstantBars() {
        val flat = (0 until 40).map { i ->
            Candle(1_700_000_000L + i * 300L, open = 2400.0, high = 2402.0, low = 2398.0, close = 2400.0)
        }
        assertClose(4.0, Indicators.atr(flat, 14)!![20], "ATR sur bougies de 4 points")
    }

    @Test
    fun adxMatchesIndependentReference() {
        val adx = Indicators.adx(candles, 14)
        assertClose(16.4852670551, adx.adx[120], "ADX[120]")
        assertClose(8.9751828024, adx.adx[219], "ADX[219]")
        assertClose(23.4501085384, adx.plusDi[120], "+DI[120]")
        assertClose(17.3245273557, adx.minusDi[120], "-DI[120]")
    }

    @Test
    fun adxWarmUpStartsAtTwiceThePeriod() {
        val adx = Indicators.adx(candles, 14)
        for (i in 0 until 27) assertNull("ADX[$i] doit être nulle", adx.adx[i])
        assertTrue("ADX doit exister à l'indice 27", adx.adx[27] != null)
    }

    @Test
    fun adxRisesOnStrongTrend() {
        val trending = Fixtures.trending(80, step = 1.0)
        val adx = Indicators.adx(trending, 14)
        val last = adx.adx.last()!!
        assertTrue("ADX d'une tendance forte attendu > 50, obtenu $last", last > 50.0)
        assertTrue(
            "+DI doit dominer -DI sur une tendance haussière",
            adx.plusDi.last()!! > adx.minusDi.last()!!,
        )
    }

    @Test
    fun indicatorsAreEmptyWhenNotEnoughData() {
        val short = Fixtures.candles(count = 10)
        assertTrue(Indicators.ema(short.map { it.close }, 21).all { it == null })
        assertTrue(Indicators.rsi(short.map { it.close }, 14).all { it == null })
        assertTrue(Indicators.atr(short, 14).all { it == null })
        assertTrue(Indicators.adx(short, 14).adx.all { it == null })
    }

    @Test
    fun smaMatchesManualAverage() {
        val values = listOf(1.0, 2.0, 3.0, 4.0, 5.0)
        val sma = Indicators.sma(values, 3)
        assertNull(sma[1])
        assertClose(2.0, sma[2], "SMA[2]")
        assertClose(3.0, sma[3], "SMA[3]")
        assertClose(4.0, sma[4], "SMA[4]")
    }
}
