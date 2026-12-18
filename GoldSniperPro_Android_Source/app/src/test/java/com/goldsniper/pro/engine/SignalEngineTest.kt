package com.goldsniper.pro.engine

import com.goldsniper.pro.domain.Candle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SignalEngineTest {

    private val engine = SignalEngine()
    private val m5 = SignalFixtures.m5()
    private val m15 = SignalFixtures.m15(m5)

    private fun signal(m5: List<Candle>, m15: List<Candle>, spread: Double = 0.20): Signal {
        val outcome = engine.evaluate(
            symbol = "frxXAUUSD",
            m5 = m5,
            m15 = m15,
            quote = SignalFixtures.quote(m5, spread),
            nowEpochSeconds = SignalFixtures.now(m5),
        )
        assertTrue("Un signal était attendu, obtenu : $outcome", outcome is EngineOutcome.SignalReady)
        return (outcome as EngineOutcome.SignalReady).signal
    }

    private fun reasons(
        m5: List<Candle>,
        m15: List<Candle>,
        quote: com.goldsniper.pro.domain.Quote?,
        now: Long,
        engine: SignalEngine = this.engine,
    ): List<String> {
        val outcome = engine.evaluate("frxXAUUSD", m5, m15, quote, now)
        assertTrue("Aucun signal attendu, obtenu : $outcome", outcome is EngineOutcome.NoSignal)
        return (outcome as EngineOutcome.NoSignal).reasons
    }

    @Test
    fun buyInUptrendWithPullback() {
        val result = signal(m5, m15)
        assertEquals(SignalDirection.BUY, result.direction)
        assertEquals("frxXAUUSD", result.symbol)
        // Score v2 (4 familles) : le setup de référence reste largement au-dessus du seuil.
        assertTrue("Score du setup de référence attendu entre 70 et 100, obtenu ${result.score.total}", result.score.total in 70..100)
        assertTrue("Score attendu <= 100", result.score.total <= 100)
        assertEquals(4, result.score.components.size)
        assertTrue(result.reasons.isNotEmpty())
        assertTrue("Expiration après le déclencheur", result.expiresAtEpochSeconds > result.triggerCandleEpochSeconds)
    }

    @Test
    fun sellInDowntrendWithBounce() {
        val downM5 = SignalFixtures.m5(down = true)
        val downM15 = SignalFixtures.m15(downM5)
        val result = signal(downM5, downM15)
        assertEquals(SignalDirection.SELL, result.direction)
        assertTrue(result.levels.stopLoss > result.levels.entry)
        assertTrue(result.levels.tp1 < result.levels.entry)
        assertTrue(result.levels.tp2 < result.levels.tp1)
        assertTrue(result.levels.tp3 < result.levels.tp2)
    }

    @Test
    fun noSignalInDirectionlessMarket() {
        val range = SignalFixtures.rangeM5()
        val rangeM15 = SignalFixtures.m15(range)
        val outcome = engine.evaluate(
            "frxXAUUSD", range, rangeM15, SignalFixtures.quote(range), SignalFixtures.now(range),
        )
        assertTrue(outcome is EngineOutcome.NoSignal)
        val text = (outcome as EngineOutcome.NoSignal).reasons.joinToString(" ")
        assertTrue("L'absence de direction doit être expliquée : $text", text.contains("indécise") || text.contains("ADX"))
    }

    @Test
    fun rejectsExcessiveSpread() {
        val strict = SignalEngine(EngineSettings(maxSpreadUsd = 0.50, maxSpreadAtrRatio = 10.0))
        val text = reasons(
            m5, m15, SignalFixtures.quote(m5, spread = 0.80), SignalFixtures.now(m5), strict,
        ).joinToString(" ")
        assertTrue("Rejet du spread attendu : $text", text.contains("Spread excessif"))
    }

    @Test
    fun rejectsSpreadTooWideForTheVolatility() {
        // Plafond absolu volontairement large : seul le ratio à l'ATR peut refuser.
        val ratioOnly = SignalEngine(EngineSettings(maxSpreadUsd = 100.0, maxSpreadAtrRatio = 0.25))
        val text = reasons(
            m5, m15, SignalFixtures.quote(m5, spread = 1.50), SignalFixtures.now(m5), ratioOnly,
        ).joinToString(" ")
        assertTrue("Rejet par le ratio ATR attendu : $text", text.contains("volatilité"))
    }

    @Test
    fun rejectsExtremeVolatility() {
        val spiked = m5.dropLast(1) + Candle(
            epochSeconds = m5.last().epochSeconds,
            open = m5.last().open,
            high = m5.last().close + 14.0,
            low = m5.last().close - 14.0,
            close = m5.last().close,
        )
        val text = reasons(spiked, SignalFixtures.m15(spiked), SignalFixtures.quote(spiked), SignalFixtures.now(spiked))
            .joinToString(" ")
        assertTrue("Rejet de volatilité attendu : $text", text.contains("Volatilité extrême"))
    }

    @Test
    fun rejectsWhenM15ContradictsM5() {
        val downM15 = SignalFixtures.m15(SignalFixtures.m5(down = true))
        val text = reasons(m5, downM15, SignalFixtures.quote(m5), SignalFixtures.now(m5)).joinToString(" ")
        assertTrue("Contradiction M15 attendue : $text", text.contains("M15 contredit M5"))
    }

    @Test
    fun levelsFollowAtrAndRatios() {
        val result = signal(m5, m15)
        val levels = result.levels
        val risk = levels.riskPerUnit
        val expectedRisk = maxOf(1.2 * result.atr, 2.0 * result.spread)

        assertEquals("Distance au stop = max(1,2×ATR ; 2×spread)", expectedRisk, risk, 1e-9)
        assertEquals("TP1 = 1R", levels.entry + risk, levels.tp1, 1e-9)
        assertEquals("TP2 = 1,6R", levels.entry + 1.6 * risk, levels.tp2, 1e-9)
        assertEquals("TP3 = 2,2R", levels.entry + 2.2 * risk, levels.tp3, 1e-9)
        assertTrue(levels.stopLoss < levels.entry)
        assertTrue(levels.entry < levels.tp1 && levels.tp1 < levels.tp2 && levels.tp2 < levels.tp3)
        assertEquals(SignalFixtures.quote(m5).price, levels.entry, 1e-9)
    }

    @Test
    fun noSignalWithIncompleteData() {
        val shortM5 = m5.take(60)
        val shortM15 = SignalFixtures.m15(shortM5)
        val text = reasons(shortM5, shortM15, SignalFixtures.quote(shortM5), SignalFixtures.now(shortM5))
            .joinToString(" ")
        assertTrue("Données insuffisantes attendues : $text", text.contains("Données insuffisantes"))
    }

    @Test
    fun noSignalWithoutQuote() {
        val text = reasons(m5, m15, null, SignalFixtures.now(m5)).joinToString(" ")
        assertTrue("Absence de cotation attendue : $text", text.contains("Aucune cotation"))
    }

    @Test
    fun noSignalWhenQuoteIsStale() {
        val staleQuote = SignalFixtures.quote(m5).copy(epochSeconds = SignalFixtures.now(m5) - 600)
        val text = reasons(m5, m15, staleQuote, SignalFixtures.now(m5)).joinToString(" ")
        assertTrue("Cotation périmée attendue : $text", text.contains("périmée"))
    }

    @Test
    fun noSignalWhenCandlesAreStale() {
        val now = SignalFixtures.now(m5) + 3_600
        val text = reasons(m5, m15, SignalFixtures.quote(m5), now).joinToString(" ")
        assertTrue("Bougies périmées attendues : $text", text.contains("périmées") || text.contains("Cotation périmée"))
    }

    /**
     * Vérifie la fenêtre et l'unité du filtre de volatilité : le plafond P95 doit être
     * exactement le 95ᵉ centile de l'ATR (même série, même unité USD/once) des 100 bougies
     * M5 clôturées précédant la bougie courante.
     */
    @Test
    fun volatilityBandMatchesTheManualPercentileOfTheAtrSeries() {
        val atr = Indicators.atr(m5, 14)
        val window = atr.dropLast(1).filterNotNull().takeLast(100).sorted()
        val p95 = manualPercentile(window, 0.95)
        val currentAtr = atr.last()!!
        val expectedRejection = currentAtr > p95 * 1.02 + 1e-9

        val outcome = engine.evaluate("frxXAUUSD", m5, m15, SignalFixtures.quote(m5), SignalFixtures.now(m5))
        val text = (outcome as? EngineOutcome.NoSignal)?.reasons?.joinToString(" ") ?: ""
        assertEquals(
            "Décision attendue à partir du P95 recalculé ($p95, ATR courant $currentAtr) : $text",
            expectedRejection,
            text.contains("Volatilité extrême"),
        )
    }

    @Test
    fun volatilityBandIgnoresAtrOlderThanOneHundredCandles() {
        // Pic de volatilité situé au-delà de la fenêtre de 100 bougies : il ne doit pas compter.
        val withOldSpike = m5.mapIndexed { index, candle ->
            if (index == m5.size - 140) candle.copy(high = candle.high + 30.0, low = candle.low - 30.0) else candle
        }
        val outcome = engine.evaluate(
            "frxXAUUSD", withOldSpike, m15, SignalFixtures.quote(withOldSpike), SignalFixtures.now(withOldSpike),
        )
        val text = (outcome as? EngineOutcome.NoSignal)?.reasons?.joinToString(" ") ?: "" 
        assertTrue("Un pic hors fenêtre ne doit pas déclencher « volatilité extrême » : $text",
            !text.contains("Volatilité extrême"))
    }

    @Test
    fun formingCandleNeverReachesTheVolatilityBand() {
        // Bougie en formation avec une amplitude énorme : elle ne doit pas influencer le P95.
        val forming = m5 + Candle(
            epochSeconds = m5.last().epochSeconds + 300,
            open = m5.last().close,
            high = m5.last().close + 60.0,
            low = m5.last().close - 60.0,
            close = m5.last().close + 0.1,
        )
        val outcome = engine.evaluate(
            "frxXAUUSD", forming, m15, SignalFixtures.quote(m5), SignalFixtures.now(m5),
        )
        val text = (outcome as? EngineOutcome.NoSignal)?.reasons?.joinToString(" ") ?: ""
        assertTrue("La bougie en formation ne doit pas déclencher « volatilité extrême » : $text",
            !text.contains("Volatilité extrême"))
    }

    /** Même interpolation que le moteur, écrite indépendamment : référence de contrôle. */
    private fun manualPercentile(sorted: List<Double>, q: Double): Double {
        val position = (sorted.size - 1) * q
        val lower = kotlin.math.floor(position).toInt()
        val upper = kotlin.math.ceil(position).toInt()
        return if (lower == upper) sorted[lower]
        else sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower)
    }

    @Test
    fun noSignalWhenM15CandlesAreStale() {
        // M5 fraîches, M15 en retard de 20 min : la confirmation de tendance n'est plus à jour.
        val oldM15 = m15.map { it.copy(epochSeconds = it.epochSeconds - 1_200) }
        val text = reasons(m5, oldM15, SignalFixtures.quote(m5), SignalFixtures.now(m5)).joinToString(" ")
        assertTrue("Blocage sur M15 attendu : $text", text.contains("M15 périmées"))
    }

    @Test
    fun futureServerTimestampDoesNotBlockTheSignal() {
        // Téléphone en retard d'une seconde sur Deriv : l'horodatage serveur est « dans le futur ».
        val now = SignalFixtures.now(m5)
        val quote = SignalFixtures.quote(m5).copy(epochSeconds = now + 1)
        val outcome = engine.evaluate("frxXAUUSD", m5, m15, quote, now)
        assertTrue("Âge négatif ne doit pas bloquer : $outcome", outcome is EngineOutcome.SignalReady)
    }

    @Test
    fun openCandleIsIgnored() {
        // La bougie en cours (non clôturée) ne doit pas influencer la décision.
        val forming = m5 + Candle(
            epochSeconds = m5.last().epochSeconds + 300,
            open = m5.last().close,
            high = m5.last().close + 0.5,
            low = m5.last().close - 0.5,
            close = m5.last().close + 0.4,
        )
        val outcome = engine.evaluate(
            "frxXAUUSD", forming, m15, SignalFixtures.quote(m5), SignalFixtures.now(m5),
        )
        assertTrue("Le signal doit rester calculable : $outcome", outcome is EngineOutcome.SignalReady)
        val result = (outcome as EngineOutcome.SignalReady).signal
        assertEquals("Bougie de déclenchement = dernière bougie clôturée", m5.last().epochSeconds, result.triggerCandleEpochSeconds)
    }

    @Test
    fun scoreIsNotPresentedAsProbability() {
        val result = signal(m5, m15)
        assertNotNull(result.score)
        assertTrue("Le total doit rester borné", result.score.total in 0..100)
        assertTrue("Chaque critère doit être borné", result.score.components.all { it.points in 0..it.maxPoints })
        assertEquals("Somme des critères = total", result.score.total, result.score.components.sumOf { it.points })
    }
}
