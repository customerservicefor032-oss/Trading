package com.goldsniper.pro.domain.cfd

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 18.2 : indicateurs CFD, valeurs de référence calculées à la main. */
class CfdIndicatorsTest {

    private fun b(ts: Long, o: Double, h: Double, l: Double, c: Double) = CfdBar(ts, o, h, l, c)

    private fun barsFrom(closes: List<Double>): List<CfdBar> =
        closes.mapIndexed { i, c -> CfdBar(60L * (i + 1), c, c + 1.0, c - 1.0, c) }

    // ---------- EMA ----------

    @Test
    fun ema_valeurs_de_reference() {
        // [1,2,3,4,5], p=3 : SMA(1,2,3)=2 puis k=0,5 -> 3 puis 4
        val e = CfdIndicators.ema(listOf(1.0, 2.0, 3.0, 4.0, 5.0), 3)
        assertNull(e[0]); assertNull(e[1])
        assertEquals(2.0, e[2]!!, 1e-9)
        assertEquals(3.0, e[3]!!, 1e-9)
        assertEquals(4.0, e[4]!!, 1e-9)
    }

    @Test
    fun ema_periode_insuffisante_renvoie_des_nuls_de_meme_taille() {
        val e = CfdIndicators.ema(listOf(1.0, 2.0), 3)
        assertEquals(2, e.size)
        assertTrue(e.all { it == null })
    }

    @Test
    fun ema_refuse_une_valeur_invalide() {
        val e = CfdIndicators.ema(listOf(1.0, Double.NaN, 3.0), 2)
        assertTrue(e.all { it == null })
    }

    // ---------- RSI ----------

    @Test
    fun rsi_hausse_continue_vaut_100() {
        val r = CfdIndicators.rsi(listOf(1.0, 2.0, 3.0, 4.0), 2)
        assertEquals(100.0, r[2]!!, 1e-9)
        assertEquals(100.0, r[3]!!, 1e-9)
    }

    @Test
    fun rsi_baisse_continue_vaut_0() {
        val r = CfdIndicators.rsi(listOf(4.0, 3.0, 2.0, 1.0), 2)
        assertEquals(0.0, r[2]!!, 1e-9)
        assertEquals(0.0, r[3]!!, 1e-9)
    }

    @Test
    fun rsi_serie_plate_vaut_50() {
        val r = CfdIndicators.rsi(listOf(5.0, 5.0, 5.0, 5.0), 2)
        assertEquals(50.0, r[2]!!, 1e-9)
    }

    @Test
    fun rsi_valeurs_de_reference() {
        // [10,11,10.5,11.5], p=2
        val r = CfdIndicators.rsi(listOf(10.0, 11.0, 10.5, 11.5), 2)
        assertEquals(66.6666667, r[2]!!, 1e-6)   // gain 0,5 / perte 0,25 -> RS=2
        assertEquals(85.7142857, r[3]!!, 1e-6)   // gain 0,75 / perte 0,125 -> RS=6
    }

    @Test
    fun rsi_periode_insuffisante_renvoie_des_nuls() {
        val r = CfdIndicators.rsi(listOf(1.0, 2.0), 2)
        assertTrue(r.all { it == null })
    }

    // ---------- ATR ----------

    private val atrBars = listOf(
        b(60, 10.0, 11.0, 9.0, 10.5),
        b(120, 10.5, 12.0, 10.0, 11.5),
        b(180, 11.5, 12.0, 11.0, 11.2),
    )

    @Test
    fun atr_valeurs_de_reference() {
        val a = CfdIndicators.atr(atrBars, 2)
        assertNull(a[0])
        assertEquals(2.0, a[1]!!, 1e-9)   // moyenne de TR1=2 et TR2=2
        assertEquals(1.5, a[2]!!, 1e-9)    // Wilder : (2*1 + TR3=1) / 2
    }

    @Test
    fun atr_periode_insuffisante_renvoie_des_nuls() {
        val a = CfdIndicators.atr(atrBars.take(1), 2)
        assertEquals(1, a.size)
        assertNull(a[0])
    }

    @Test
    fun atr_refuse_une_barre_invalide() {
        val corrupted = atrBars + b(240, 1.0, Double.NaN, 0.5, 1.0)
        assertTrue(CfdIndicators.atr(corrupted, 2).all { it == null })
    }

    // ---------- ADX ----------

    private val upBars = listOf(
        b(60, 9.0, 10.0, 9.0, 9.5),
        b(120, 9.5, 11.0, 9.5, 10.5),
        b(180, 10.5, 12.0, 10.5, 11.5),
    )

    private val downBars = listOf(
        b(60, 11.0, 12.0, 10.0, 11.0),
        b(120, 10.0, 11.5, 9.0, 9.5),
        b(180, 9.0, 10.5, 8.0, 8.5),
    )

    @Test
    fun adx_hausse_monotone() {
        val a = CfdIndicators.adx(upBars, 2)
        assertEquals(66.6666667, a.plusDi[2]!!, 1e-6)
        assertEquals(0.0, a.minusDi[2]!!, 1e-9)
        assertEquals(100.0, a.adx[2]!!, 1e-9)
    }

    @Test
    fun adx_baisse_monotone() {
        val a = CfdIndicators.adx(downBars, 2)
        // -DI = 100 * (1+1) / (2,5+2,5) = 40 ; +DI = 0 ; DX = 100
        assertEquals(0.0, a.plusDi[2]!!, 1e-9)
        assertEquals(40.0, a.minusDi[2]!!, 1e-9)
        assertEquals(100.0, a.adx[2]!!, 1e-9)
    }

    @Test
    fun adx_periode_insuffisante_renvoie_des_nuls() {
        val a = CfdIndicators.adx(upBars.take(2), 2)
        assertTrue(a.adx.all { it == null })
        assertTrue(a.plusDi.all { it == null })
    }

    // ---------- MACD ----------

    @Test
    fun macd_serie_constante_donne_zero() {
        val values = List(60) { 100.0 }
        val m = CfdIndicators.macd(values)
        val last = m.macd.last { it != null }!!
        assertEquals(0.0, last, 1e-9)
        assertEquals(0.0, m.histogram.last { it != null }!!, 1e-9)
    }

    @Test
    fun macd_histogramme_est_macd_moins_signal() {
        val values = (1..80).map { 100.0 + it * 0.3 }
        val m = CfdIndicators.macd(values)
        val i = values.lastIndex
        assertNotNull(m.macd[i]); assertNotNull(m.signal[i])
        assertEquals(m.macd[i]!! - m.signal[i]!!, m.histogram[i]!!, 1e-9)
    }

    @Test
    fun macd_donnees_insuffisantes_renvoie_des_nuls() {
        val m = CfdIndicators.macd((1..20).map { it.toDouble() })
        assertTrue(m.macd.all { it == null })
        assertTrue(m.signal.all { it == null })
    }

    // ---------- Structure ----------

    @Test
    fun structure_haussiere() {
        val s = CfdIndicators.structure(barsFrom(listOf(10.0, 10.5, 11.0, 10.8, 11.5, 12.0)), 3)
        assertEquals(StructureBias.UP, s.bias)
        assertTrue(s.trending)
    }

    @Test
    fun structure_baissiere() {
        val s = CfdIndicators.structure(barsFrom(listOf(12.0, 11.5, 11.0, 11.2, 10.5, 10.0)), 3)
        assertEquals(StructureBias.DOWN, s.bias)
    }

    @Test
    fun structure_en_range() {
        val s = CfdIndicators.structure(barsFrom(List(6) { 10.0 }), 3)
        assertEquals(StructureBias.RANGE, s.bias)
        assertTrue(!s.trending)
    }

    @Test
    fun structure_insuffisante_renvoie_range() {
        val s = CfdIndicators.structure(barsFrom(listOf(1.0, 2.0)), 3)
        assertEquals(StructureBias.RANGE, s.bias)
        assertNull(s.swingHigh)
    }

    // ---------- Validation ----------

    @Test
    fun la_validation_detecte_les_defauts() {
        val casse = listOf(
            b(120, 10.0, 9.0, 11.0, 10.0),      // high < low
            b(120, 10.0, 11.0, 9.0, 0.0),       // clôture nulle
            b(120, 10.0, Double.NaN, 9.0, 10.0),// NaN
        )
        casse.forEach { assertTrue(CfdIndicators.validate(listOf(it, b(60, 10.0, 11.0, 9.0, 10.0)), 2).isNotEmpty()) }
    }

    @Test
    fun la_validation_detecte_les_horodatages_non_croissants_et_la_serie_courte() {
        val desordre = listOf(b(180, 10.0, 11.0, 9.0, 10.0), b(60, 10.0, 11.0, 9.0, 10.0))
        assertTrue(CfdIndicators.validate(desordre, 1).any { it.contains("croissants") })
        assertTrue(CfdIndicators.validate(desordre, 10).any { it.contains("insuffisantes") })
    }

    @Test
    fun toutes_les_sorties_conservent_la_taille_de_l_entree() {
        val values = (1..40).map { it.toDouble() }
        val bs = barsFrom(values)
        assertEquals(values.size, CfdIndicators.ema(values, 9).size)
        assertEquals(values.size, CfdIndicators.rsi(values, 14).size)
        assertEquals(values.size, CfdIndicators.macd(values).macd.size)
        assertEquals(bs.size, CfdIndicators.atr(bs, 14).size)
        assertEquals(bs.size, CfdIndicators.adx(bs, 14).adx.size)
    }
}
