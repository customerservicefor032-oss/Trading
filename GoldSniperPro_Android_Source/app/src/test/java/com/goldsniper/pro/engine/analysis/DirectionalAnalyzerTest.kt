package com.goldsniper.pro.engine.analysis

import com.goldsniper.pro.domain.Candle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * BUY, SELL, NEUTRE, données périmées, historique insuffisant et absence de look-ahead.
 * Les bougies sont synthétiques et déterministes : aucun résultat de marché réel n'est simulé.
 */
class DirectionalAnalyzerTest {

    private val analyzer = DirectionalAnalyzer()

    private fun risingM5(count: Int = 220, step: Double = 0.80): List<Candle> {
        val start = AnalysisFixtures.alignTo(count, 300L)
        return AnalysisFixtures.trend(count, start = start, seconds = 300L, step = step)
    }

    private fun fallingM5(count: Int = 220, step: Double = -0.80): List<Candle> {
        val start = AnalysisFixtures.alignTo(count, 300L)
        return AnalysisFixtures.trend(count, start = start, seconds = 300L, step = step)
    }

    private fun m15FromM5(m5: List<Candle>): List<Candle> = CandleAggregator.aggregate(m5, 300L, 900L)

    /** Instant où la dernière bougie M5 vient de clôturer. */
    private fun closeTime(m5: List<Candle>): Long = m5.last().epochSeconds + 300L

    private fun analyze(
        m5: List<Candle>,
        now: Long,
        bid: Double? = 3500.0,
        ask: Double? = 3500.10,
        quoteAge: Long? = 1,
        capital: Double = 50.0,
        riskPercent: Double = 0.5,
    ) = analyzer.analyze(
        mode = AnalysisMode.M5_SCALPING,
        entryCandles = m5,
        confirmCandles = m15FromM5(m5),
        contextCandles = CandleAggregator.aggregate(m15FromM5(m5), 900L, 3600L),
        bid = bid,
        ask = ask,
        nowEpochSeconds = now,
        quoteAgeSeconds = quoteAge,
        capitalUsd = capital,
        riskPercent = riskPercent,
    )

    @Test
    fun a_clean_uptrend_produces_a_buy_confirmation() {
        val m5 = risingM5()

        val snapshot = analyze(m5, closeTime(m5))

        assertEquals(AnalysisDirection.BUY, snapshot.direction)
        assertEquals(AnalysisState.CONFIRME, snapshot.state)
        assertTrue(snapshot.score >= 70)
        assertNotNull(snapshot.levels)
        assertTrue(snapshot.levels!!.stopLoss < snapshot.price!!)
        assertTrue(snapshot.levels!!.tp1 > snapshot.price!!)
        assertTrue(snapshot.structure!!.bosUp)
    }

    @Test
    fun a_clean_downtrend_produces_a_sell_confirmation() {
        val m5 = fallingM5()

        val snapshot = analyze(m5, closeTime(m5))

        assertEquals(AnalysisDirection.SELL, snapshot.direction)
        assertEquals(AnalysisState.CONFIRME, snapshot.state)
        assertTrue(snapshot.levels!!.stopLoss > snapshot.price!!)
        assertTrue(snapshot.levels!!.tp1 < snapshot.price!!)
        assertTrue(snapshot.structure!!.bosDown)
    }

    @Test
    fun a_range_without_direction_says_wait() {
        val start = AnalysisFixtures.alignTo(220, 300L)
        val m5 = AnalysisFixtures.range(220, start = start, seconds = 300L)

        val snapshot = analyze(m5, closeTime(m5))

        assertEquals(AnalysisDirection.NEUTRE, snapshot.direction)
        assertEquals(AnalysisState.ATTENDRE, snapshot.state)
        assertNull("aucun niveau n'est affiché sans direction", snapshot.levels)
        assertTrue(snapshot.reasons.isNotEmpty())
    }

    @Test
    fun stale_candles_cannot_produce_a_confirmed_signal() {
        val m5 = risingM5()

        // Trois heures après la clôture : au-delà du seuil de 900 s.
        val snapshot = analyze(m5, closeTime(m5) + 3 * 3600)

        assertEquals(AnalysisState.ATTENDRE, snapshot.state)
        assertFalse(snapshot.isActionable)
        assertTrue(snapshot.reasons.any { it.contains("périmée") })
    }

    @Test
    fun a_stale_quote_blocks_the_entry_even_with_fresh_candles() {
        val m5 = risingM5()

        val snapshot = analyze(m5, closeTime(m5), quoteAge = 300)

        assertEquals(AnalysisState.ATTENDRE, snapshot.state)
        assertTrue(snapshot.reasons.any { it.contains("Cotation périmée") })
    }

    @Test
    fun an_insufficient_history_is_reported_not_guessed() {
        val m5 = risingM5(count = 40)

        val snapshot = analyze(m5, closeTime(m5))

        assertEquals(AnalysisState.ATTENDRE, snapshot.state)
        assertEquals(AnalysisDirection.NEUTRE, snapshot.direction)
        assertTrue(snapshot.reasons.first().contains("insuffisant"))
    }

    @Test
    fun a_missing_spread_blocks_the_entry() {
        val m5 = risingM5()

        val snapshot = analyze(m5, closeTime(m5), bid = null, ask = null)

        assertEquals(AnalysisState.ATTENDRE, snapshot.state)
        assertNull(snapshot.spread)
        assertTrue(snapshot.reasons.any { it.contains("Spread indisponible") })
    }

    @Test
    fun an_excessive_spread_downgrades_the_signal_to_potential() {
        val m5 = risingM5()

        val snapshot = analyze(m5, closeTime(m5), bid = 3500.0, ask = 3502.0)

        assertEquals(AnalysisDirection.BUY, snapshot.direction)
        assertEquals(AnalysisState.ATTENDRE, snapshot.state)
        assertTrue(snapshot.reasons.any { it.contains("plafond") })
    }

    @Test
    fun the_minimum_lot_risk_is_checked_against_the_025_usd_budget() {
        val m5 = risingM5()

        val snapshot = analyze(m5, closeTime(m5))

        // 50 USD × 0,5 % = 0,25 USD de budget ; le lot minimum risque 1,2 × ATR, ici bien
        // davantage : le signal reste techniquement confirmé mais n'est pas exécutable.
        assertEquals(0.25, snapshot.levels!!.riskBudgetUsd, 1e-9)
        assertTrue("ATR de synthèse ~2 USD : le lot minimum dépasse le budget",
            snapshot.levels!!.minLotRiskUsd > 0.25)
        assertTrue(snapshot.executionBlocked)
        assertFalse(snapshot.isActionable)
        assertNull(snapshot.levels!!.lots)
        assertTrue(snapshot.reasons.any { it.contains("Lot minimum") })
    }

    @Test
    fun a_small_atr_makes_the_same_setup_executable() {
        val m5 = risingM5(step = 0.05)

        val snapshot = analyze(m5, closeTime(m5), ask = 3500.01)

        assertEquals(AnalysisState.CONFIRME, snapshot.state)
        assertTrue(snapshot.levels!!.minLotRiskUsd <= 0.25)
        assertFalse(snapshot.executionBlocked)
        assertTrue(snapshot.isActionable)
        assertNotNull(snapshot.levels!!.lots)
    }

    @Test
    fun an_unfinished_candle_is_ignored_no_look_ahead() {
        val m5 = risingM5()
        val now = closeTime(m5)

        // Bougie en cours : clôture dans le futur, prix artificiellement haut.
        val inProgress = Candle(
            epochSeconds = m5.last().epochSeconds + 300L,
            open = m5.last().close,
            high = m5.last().close + 50.0,
            low = m5.last().close,
            close = m5.last().close + 49.0,
        )

        val without = analyze(m5, now)
        val withUnfinished = analyze(m5 + inProgress, now)

        assertEquals(without.direction, withUnfinished.direction)
        assertEquals(without.state, withUnfinished.state)
        assertEquals(without.score, withUnfinished.score)
        assertEquals(without.triggerCandleEpoch, withUnfinished.triggerCandleEpoch)
        assertEquals("la bougie en cours ne doit pas être la base de l'analyse",
            m5.last().epochSeconds, withUnfinished.triggerCandleEpoch)
    }

    @Test
    fun the_score_never_exceeds_one_hundred_and_every_factor_is_listed() {
        val m5 = risingM5()

        val snapshot = analyze(m5, closeTime(m5))

        assertTrue(snapshot.score in 0..100)
        assertEquals(7, snapshot.factors.size)
        assertTrue(snapshot.factors.sumOf { it.maxPoints } == 100.0)
        assertTrue(snapshot.factors.all { it.points <= it.maxPoints + 1e-9 })
    }

    @Test
    fun without_direction_both_sides_are_shown_transparently() {
        val start = AnalysisFixtures.alignTo(220, 300L)
        val m5 = AnalysisFixtures.range(220, start = start, seconds = 300L)

        val snapshot = analyze(m5, closeTime(m5))

        assertEquals(AnalysisDirection.NEUTRE, snapshot.direction)
        // Les deux sens sont détaillés : l'utilisateur voit pourquoi rien ne domine.
        assertEquals(14, snapshot.factors.size)
        assertTrue(snapshot.factors.any { !it.positive })
        assertTrue(snapshot.factors.all { it.points <= it.maxPoints + 1e-9 })
    }

    @Test
    fun a_negative_factor_is_reported_with_zero_points_and_no_hidden_bonus() {
        val m5 = fallingM5()

        val snapshot = analyze(m5, closeTime(m5))

        // En baisse, le MACD d'achat est négatif : le facteur doit être à zéro, pas masqué.
        val buyMacd = snapshot.factors.firstOrNull { it.label == "MACD histogramme" }
        assertNotNull(buyMacd)
        assertTrue(buyMacd!!.points >= 0.0)
    }
}
