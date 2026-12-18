package com.goldsniper.pro.marketdata

import com.goldsniper.pro.domain.instrument.DataSource
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** LOT 17 : import CSV, validation, doublons, trous, séparation par source. */
class HistoryCsvImporterTest {

    private val key = SeriesKey("R_50", Timeframe.M1, DataSource.TEST)

    private fun csv(vararg lines: String) = lines.joinToString("\n")

    @Test
    fun un_fichier_propre_est_importe() {
        val r = HistoryCsvImporter.importBars(
            csv("60,100.0,101.0,99.5,100.5,12", "120,100.5,101.5,100.0,101.0,9"), key,
        )
        assertEquals(2, r.data.size)
        assertEquals(0, r.report.invalid)
        assertEquals("BONNE", r.report.quality)
        assertTrue(r.report.usable)
    }

    @Test
    fun l_en_tete_et_les_commentaires_sont_ignores() {
        val r = HistoryCsvImporter.importBars(
            csv("# export test", "time,open,high,low,close,volume", "60,1,2,0.5,1.5,3"), key,
        )
        assertEquals(1, r.data.size)
        assertEquals(0, r.report.invalid)
    }

    @Test
    fun les_doublons_sont_comptes_et_fusionnes() {
        val r = HistoryCsvImporter.importBars(
            csv("60,100,101,99,100.5,1", "60,100,101,99,100.5,1", "120,100,101,99,100.5,1"), key,
        )
        assertEquals(2, r.data.size)
        assertEquals(1, r.report.duplicates)
    }

    @Test
    fun un_ohlc_incoherent_est_rejete() {
        val r = HistoryCsvImporter.importBars(csv("60,100,99,101,100.5,1"), key)
        assertEquals(0, r.data.size)
        assertEquals(1, r.report.invalid)
        assertEquals("INUTILISABLE", r.report.quality)
    }

    @Test
    fun un_prix_negatif_ou_nul_est_rejete() {
        val r = HistoryCsvImporter.importBars(csv("60,100,101,99,-5,1"), key)
        assertEquals(0, r.data.size)
        assertEquals(1, r.report.invalid)
    }

    @Test
    fun un_horodatage_non_aligne_sur_le_timeframe_est_rejete() {
        val r = HistoryCsvImporter.importBars(csv("90,100,101,99,100.5,1"), key)
        assertEquals(0, r.data.size)
        assertEquals(1, r.report.unaligned)
    }

    @Test
    fun les_millisecondes_sont_converties_en_secondes() {
        // Export MT5 réel : horodatages en millisecondes (13 chiffres), pas 60 000.
        val r = HistoryCsvImporter.importBars(
            csv("1795700100000,100,101,99,100.5,1", "1795700160000,100,101,99,100.5,1"), key,
        )
        assertEquals(2, r.data.size)
        assertEquals(1_795_700_100L, r.data.first().epochSeconds)
    }

    @Test
    fun les_trous_sont_detectes_et_signales() {
        val r = HistoryCsvImporter.importBars(
            csv("60,100,101,99,100.5,1", "300,100,101,99,100.5,1"), key,
        )
        assertEquals(2, r.data.size)
        assertEquals(3, r.report.gaps)
        assertEquals("ACCEPTABLE (trous)", r.report.quality)
    }

    @Test
    fun le_separateur_point_virgule_est_supporte() {
        val r = HistoryCsvImporter.importBars(csv("60;100;101;99;100.5;1", "120;100;101;99;100.5;1"), key)
        assertEquals(2, r.data.size)
    }

    @Test
    fun les_ticks_sont_importes_avec_leur_spread() {
        val k = SeriesKey("R_50", Timeframe.M1, DataSource.TEST)
        val r = HistoryCsvImporter.importTicks(csv("1000,2500.00,2500.50", "1001,2500.10,2500.60"), k)
        assertEquals(2, r.data.size)
        assertEquals(0.5, r.data.first().spread, 1e-9)
        assertEquals(2500.25, r.data.first().mid, 1e-9)
    }

    @Test
    fun un_tick_avec_ask_inferieur_au_bid_est_rejete() {
        val r = HistoryCsvImporter.importTicks(csv("1000,2500.50,2500.00"), key)
        assertEquals(0, r.data.size)
        assertEquals(1, r.report.invalid)
    }

    @Test
    fun les_sources_ne_se_melangent_jamais() {
        val store = HistoryStore()
        val testKey = SeriesKey("R_50", Timeframe.M1, DataSource.TEST)
        val realKey = SeriesKey("R_50", Timeframe.M1, DataSource.MT5_REAL)
        store.putBars(testKey, listOf(Bar(60, 1.0, 1.0, 1.0, 1.0)))
        store.putBars(realKey, listOf(Bar(60, 2.0, 2.0, 2.0, 2.0)))
        assertEquals(1.0, store.bars(testKey).single().close, 1e-9)
        assertEquals(2.0, store.bars(realKey).single().close, 1e-9)
        assertEquals(1, store.count(DataSource.TEST))
        assertEquals(1, store.count(DataSource.MT5_REAL))
    }

    @Test
    fun les_timeframes_d_un_meme_symbole_sont_separes() {
        val store = HistoryStore()
        store.putBars(SeriesKey("R_50", Timeframe.M1, DataSource.TEST), listOf(Bar(60, 1.0, 1.0, 1.0, 1.0)))
        store.putBars(SeriesKey("R_50", Timeframe.M5, DataSource.TEST), listOf(Bar(300, 2.0, 2.0, 2.0, 2.0)))
        assertEquals(1.0, store.bars(SeriesKey("R_50", Timeframe.M1, DataSource.TEST)).single().close, 1e-9)
        assertEquals(2.0, store.bars(SeriesKey("R_50", Timeframe.M5, DataSource.TEST)).single().close, 1e-9)
    }

    @Test
    fun les_donnees_de_test_peuvent_etre_purgees() {
        val store = HistoryStore()
        store.putBars(SeriesKey("R_50", Timeframe.M1, DataSource.TEST), listOf(Bar(60, 1.0, 1.0, 1.0, 1.0)))
        store.putBars(SeriesKey("R_50", Timeframe.M1, DataSource.MT5_REAL), listOf(Bar(60, 2.0, 2.0, 2.0, 2.0)))
        store.clear(DataSource.TEST)
        assertEquals(0, store.count(DataSource.TEST))
        assertEquals(1, store.count(DataSource.MT5_REAL))
        assertFalse(store.keys().any { it.source == DataSource.TEST })
    }
}
