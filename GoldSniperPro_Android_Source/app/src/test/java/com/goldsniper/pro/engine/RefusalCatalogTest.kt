package com.goldsniper.pro.engine

import com.goldsniper.pro.domain.Candle
import com.goldsniper.pro.domain.Quote
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Les motifs de refus doivent rester lisibles et classés.
 *
 * Chaque scénario ci-dessous fait réellement tourner le moteur : si un message change
 * de formulation sans être reclassé, le test tombe au lieu de laisser l'écran afficher
 * une famille « Autres filtres » fourre-tout.
 */
class RefusalCatalogTest {

    private val engine = SignalEngine()
    private val m5 = SignalFixtures.m5()

    private fun m15Of(candles: List<Candle>) = SignalFixtures.m15(candles)

    private fun now(candles: List<Candle>) = candles.last().epochSeconds + 300

    private fun reasonsOf(
        candles: List<Candle>,
        m15: List<Candle>,
        quote: Quote?,
        at: Long,
    ): List<String> =
        (engine.evaluate("frxXAUUSD", candles, m15, quote, at) as? EngineOutcome.NoSignal)?.reasons
            ?: emptyList()

    private fun flatCandles(count: Int, price: Double, endEpoch: Long, step: Long = 300L): List<Candle> =
        (0 until count).map { index ->
            val epoch = endEpoch - (count - 1 - index) * step
            Candle(epoch, price, price + 0.05, price - 0.05, price)
        }

    /** 210 bougies à amplitude 3,00 USD puis 10 bougies à 0,80 USD. */
    private fun candlesWithRange(endEpoch: Long, wideBars: Int, calmBars: Int): List<Candle> {
        val total = wideBars + calmBars
        var price = 2400.0
        return (0 until total).map { index ->
            val epoch = endEpoch - (total - 1 - index) * 300L
            val half = if (index < wideBars) 1.5 else 0.4
            price += 0.10
            Candle(epoch, price, price + half, price - half, price)
        }
    }

    @Test
    fun everyEngineRefusalFindsItsFamily() {
        val scenarios = linkedMapOf<RefusalCategory, List<String>>()

        // Données insuffisantes.
        val few = m5.takeLast(10)
        scenarios[RefusalCategory.DONNEES_INSUFFISANTES] =
            reasonsOf(few, m15Of(few), SignalFixtures.quote(m5), now(few))

        // Données périmées : horloge avancée de deux heures.
        scenarios[RefusalCategory.DONNEES_PERIMEES] =
            reasonsOf(m5, m15Of(m5), SignalFixtures.quote(m5), now(m5) + 7_200)

        // Spread trop élevé.
        val wide = SignalFixtures.quote(m5, spread = 9.0)
        scenarios[RefusalCategory.SPREAD] = reasonsOf(m5, m15Of(m5), wide, now(m5))

        // Volatilité extrême : dernière bougie à très grande amplitude.
        val spike = m5.dropLast(1) + Candle(
            epochSeconds = m5.last().epochSeconds,
            open = m5.last().close,
            high = m5.last().close + 40.0,
            low = m5.last().close - 40.0,
            close = m5.last().close + 0.2,
        )
        scenarios[RefusalCategory.VOLATILITE_EXTREME] =
            reasonsOf(spike, m15Of(spike), SignalFixtures.quote(spike), now(spike))

        // Volatilité trop faible : dix bougies calmes après une phase large.
        // L'ATR chute sous le P20 des 100 bougies précédentes, tout en restant
        // assez grand pour ne pas déclencher d'abord le filtre de spread.
        val narrow = candlesWithRange(m5.last().epochSeconds, wideBars = 210, calmBars = 10)
        scenarios[RefusalCategory.VOLATILITE_FAIBLE] =
            reasonsOf(narrow, m15Of(narrow), SignalFixtures.quote(narrow), now(narrow))

        // Tendance inexploitable : trois libellés distincts (non alignées, repli, rebond).
        val range = SignalFixtures.rangeM5()
        val trendReasons = reasonsOf(range, m15Of(range), SignalFixtures.quote(range), now(range))
        assertTrue(
            "Le scénario de tendance doit produire un refus de tendance, obtenu $trendReasons",
            trendReasons.any {
                RefusalCatalog.of(it) == RefusalCategory.TENDANCE_INDECISE ||
                    RefusalCatalog.of(it) == RefusalCategory.REPLI
            },
        )

        // Absence de croisement : la poursuite de la tendance éloigne le croisement
        // initial de plus de deux bougies, sans changer la volatilité.
        var lateCandles = m5
        repeat(4) {
            lateCandles = lateCandles + SignalFixtures.nextCandle(lateCandles.last(), lateCandles.last().close + 0.30)
        }
        val late = lateCandles
        scenarios[RefusalCategory.SANS_CROISEMENT] =
            reasonsOf(late, m15Of(late), SignalFixtures.quote(late), now(late))

        // Confirmation M15 absente : M15 parfaitement plat, donc ni haussier ni baissier.
        val flatM15 = flatCandles(60, m5.last().close, m5.last().epochSeconds)
        scenarios[RefusalCategory.M15_ABSENT] =
            reasonsOf(m5, flatM15, SignalFixtures.quote(m5), now(m5))

        scenarios.forEach { (expected, reasons) ->
            assertTrue("Le scénario $expected doit produire un refus", reasons.isNotEmpty())
            val families = reasons.map { RefusalCatalog.of(it) }
            assertTrue(
                "Attendu $expected, obtenu $families pour $reasons",
                families.contains(expected),
            )
            assertFalse(
                "Aucun motif ne doit tomber dans « Autres filtres » ici : $reasons",
                families.contains(RefusalCategory.AUTRES_FILTRES),
            )
        }
    }

    @Test
    fun theThreeTrendLabelsAreClassifiedSeparately() {
        assertEquals(
            RefusalCategory.TENDANCE_INDECISE,
            RefusalCatalog.of("EMA50 et EMA200 non alignées : écart de 0,03 ATR (< 0,25 ATR), aucune structure directionnelle."),
        )
        assertEquals(
            RefusalCategory.TENDANCE_INDECISE,
            RefusalCatalog.of("Tendance M5 indécise : EMA50, EMA200 ou ATR indisponible."),
        )
        assertEquals(
            RefusalCategory.REPLI,
            RefusalCatalog.of(
                "Tendance M5 haussière (EMA50 au-dessus de l'EMA200 de 4,04 ATR) mais prix 5,02 USD " +
                    "sous l'EMA50 : repli, pas de signal.",
            ),
        )
        assertEquals(
            RefusalCategory.REPLI,
            RefusalCatalog.of(
                "Tendance M5 baissière (EMA50 sous l'EMA200 de 3,10 ATR) mais prix 2,40 USD " +
                    "au-dessus de l'EMA50 : rebond, pas de signal.",
            ),
        )
    }

    @Test
    fun scoreAndMomentumRefusalsHaveTheirOwnFamily() {
        assertEquals(
            RefusalCategory.SCORE,
            RefusalCatalog.of("Qualité du setup insuffisante : 42/100 (minimum 50)."),
        )
        assertEquals(RefusalCategory.MOMENTUM, RefusalCatalog.of("RSI 51,57 hors zone d'achat 52,00–70,00."))
        assertEquals(RefusalCategory.MOMENTUM, RefusalCatalog.of("MACD défavorable (histogramme ≤ 0)."))
    }

    @Test
    fun theSevenRequestedFamiliesAreAllPresent() {
        val titles = RefusalCategory.entries.map { it.title }
        listOf(
            "Volatilité trop faible",
            "Volatilité extrême",
            "Spread trop élevé",
            "Tendance indécise",
            "Absence de croisement",
            "Confirmation M15 absente",
            "Données périmées",
        ).forEach { assertTrue("Famille manquante : $it", titles.contains(it)) }
        assertEquals("Familles dupliquées", titles.size, titles.toSet().size)
    }

    @Test
    fun groupingKeepsOrderAndMergesSameFamily() {
        val grouped = RefusalCatalog.group(
            listOf(
                "Spread excessif : 9,00 USD > 1,50 USD autorisé.",
                "Aucun croisement EMA9/EMA21 récent.",
                "Spread trop large face à la volatilité : 9,00 USD > 1,02 USD (25 % de l'ATR).",
            ),
        )

        assertEquals(2, grouped.size)
        assertEquals(RefusalCategory.SPREAD, grouped[0].first)
        assertEquals(2, grouped[0].second.size)
        assertEquals(RefusalCategory.SANS_CROISEMENT, grouped[1].first)
    }
}
