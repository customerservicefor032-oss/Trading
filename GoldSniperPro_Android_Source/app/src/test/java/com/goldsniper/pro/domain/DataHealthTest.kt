package com.goldsniper.pro.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Règles de fraîcheur partagées par l'interface, le moteur et les notifications.
 *
 * Deux mesures ont été corrigées après le test terrain du 25/11/2026 :
 * - l'âge d'une bougie se compte depuis sa clôture, pas depuis son ouverture ;
 * - l'âge d'une cotation se compte depuis sa réception locale, pas depuis l'heure serveur.
 */
class DataHealthTest {

    private val now = 1_800_000_000L

    private fun candle(epoch: Long) = Candle(epoch, 2400.0, 2401.0, 2399.0, 2400.5)

    private fun m5At(epoch: Long) = listOf(candle(epoch))

    private fun market(
        connection: ConnectionState = ConnectionState.Connected(now),
        quote: Quote? = Quote("frxXAUUSD", 2400.0, bid = 2399.8, epochSeconds = now),
        m5: List<Candle> = m5At(now - CANDLE_M5_SECONDS),
        m15: List<Candle> = m5At(now - CANDLE_M15_SECONDS),
    ) = MarketState(
        connection = connection,
        quote = quote,
        m5 = m5,
        m15 = m15,
        lastQuoteEpochSeconds = quote?.epochSeconds,
    )

    @Test
    fun freshQuoteAndCandlesAreLive() {
        assertEquals(DataHealth.LIVE, market().health(now))
    }

    @Test
    fun quoteOlderThanNinetySecondsIsStale() {
        val stale = market(quote = Quote("frxXAUUSD", 2400.0, epochSeconds = now - 91))
        assertEquals(DataHealth.STALE, stale.health(now))

        val borderline = market(quote = Quote("frxXAUUSD", 2400.0, epochSeconds = now - 90))
        assertEquals(DataHealth.LIVE, borderline.health(now))
    }

    @Test
    fun candleOlderThanFifteenMinutesAfterCloseIsStale() {
        // Clôture il y a 901 s : périmée.
        val stale = market(m5 = m5At(now - CANDLE_M5_SECONDS - 901))
        assertEquals(DataHealth.STALE, stale.health(now))

        // Clôture il y a 900 s pile : encore valable.
        val borderline = market(m5 = m5At(now - CANDLE_M5_SECONDS - 900))
        assertEquals(DataHealth.LIVE, borderline.health(now))
    }

    @Test
    fun m15OpenedTwentySevenMinutesAgoIsStillLive() {
        // Cas réel du 25/11/2026 : bougie M15 ouverte il y a 27 min, donc clôturée il y a 12 min.
        val opened27MinutesAgo = now - 27 * 60
        val state = market(m15 = m5At(opened27MinutesAgo))

        assertEquals(12 * 60L, state.m15AgeSeconds(now))
        assertEquals(DataHealth.LIVE, state.health(now))
    }

    @Test
    fun staleM15BlocksEvenWhenM5IsFresh() {
        // M5 impeccable, M15 en retard de 20 min après clôture : le verdict doit être STALE.
        val state = market(m15 = m5At(now - CANDLE_M15_SECONDS - 20 * 60))

        assertEquals(DataHealth.STALE, state.health(now))
        val report = state.assess(now)
        assertTrue(
            "Le motif doit nommer M15 : ${report.reasons}",
            report.reasons.any { it.contains("M15") },
        )
    }

    @Test
    fun staleM5BlocksEvenWhenM15IsFresh() {
        val state = market(m5 = m5At(now - CANDLE_M5_SECONDS - 20 * 60))
        assertEquals(DataHealth.STALE, state.health(now))
    }

    @Test
    fun missingQuoteOrCandlesIsUnavailable() {
        assertEquals(DataHealth.UNAVAILABLE, market(quote = null).health(now))
        assertEquals(DataHealth.UNAVAILABLE, market(m5 = emptyList()).health(now))
        assertEquals(DataHealth.UNAVAILABLE, market(m15 = emptyList()).health(now))
    }

    @Test
    fun disconnectedSourceIsUnavailableEvenWithOldData() {
        val state = market(connection = ConnectionState.Idle)
        assertEquals(DataHealth.UNAVAILABLE, state.health(now))
    }

    @Test
    fun agesAreNullWithoutData() {
        assertNull(market(quote = null).quoteAgeSeconds(now))
        assertNull(market(m5 = emptyList()).m5AgeSeconds(now))
        assertNull(market(m15 = emptyList()).m15AgeSeconds(now))
        assertEquals(0L, market().quoteAgeSeconds(now))
        assertEquals(0L, market().m5AgeSeconds(now))
        assertEquals(0L, market().m15AgeSeconds(now))
    }

    @Test
    fun futureServerTimestampNeverProducesNegativeAge() {
        // Cas réel : téléphone en retard d'une seconde sur Deriv -> âge « -1 s » affiché.
        val quote = Quote("frxXAUUSD", 2400.0, epochSeconds = now + 1, receivedAtEpochSeconds = now)
        val state = market(quote = quote)

        assertEquals(0L, state.quoteAgeSeconds(now))
        assertEquals(1L, quote.clockOffsetSeconds)
        assertEquals(DataHealth.LIVE, state.health(now))
    }

    @Test
    fun ageUsesLocalReceptionEvenWhenServerClockIsFarOff() {
        // Téléphone en retard de 10 min : l'heure serveur daterait la cotation de -600 s.
        val quote = Quote("frxXAUUSD", 2400.0, epochSeconds = now, receivedAtEpochSeconds = now - 600)
        val state = market(quote = quote)

        assertEquals(600L, state.quoteAgeSeconds(now))
        assertEquals(DataHealth.STALE, state.health(now))
        // Positif : le serveur est en avance, donc le téléphone retarde.
        assertEquals(600L, quote.clockOffsetSeconds)
    }

    @Test
    fun verdictAndReasonsComeFromTheSameCall() {
        val state = market(quote = null, m15 = m5At(now - CANDLE_M15_SECONDS - 1200))
        val report = state.assess(now)

        assertEquals(report.health, state.health(now))
        assertEquals(DataHealth.UNAVAILABLE, report.health)
        assertTrue(report.reasons.any { it.contains("cotation") })
        assertTrue(report.reasons.any { it.contains("M15") })
    }
}
