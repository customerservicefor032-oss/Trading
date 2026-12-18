package com.goldsniper.pro.domain.spread

import java.time.Instant
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * La session est calculée en heure de New York, jamais en UTC ni dans le fuseau du
 * téléphone : les changements d'heure doivent donc décaler le résultat.
 */
class MarketSessionTest {

    private fun epoch(iso: String): Long = Instant.parse(iso).epochSecond

    @Test
    fun london_morning_is_london() {
        assertEquals(MarketSession.LONDRES, MarketSession.of(epoch("2026-11-26T11:08:00Z")))
    }

    @Test
    fun asian_session_wraps_over_midnight_in_new_york() {
        // 02:00 UTC = 21:00 NY la veille, 04:00 UTC = 23:00 NY la veille.
        assertEquals(MarketSession.ASIE, MarketSession.of(epoch("2026-11-26T02:00:00Z")))
        assertEquals(MarketSession.ASIE, MarketSession.of(epoch("2026-11-26T04:00:00Z")))
    }

    @Test
    fun overlap_and_new_york_are_distinct() {
        assertEquals(MarketSession.CHEVAUCHEMENT, MarketSession.of(epoch("2026-11-26T14:00:00Z")))
        assertEquals(MarketSession.NEW_YORK, MarketSession.of(epoch("2026-11-26T18:00:00Z")))
    }

    @Test
    fun the_daily_break_is_reported_as_closed() {
        assertEquals(MarketSession.FERME, MarketSession.of(epoch("2026-11-26T22:00:00Z")))
    }

    @Test
    fun daylight_saving_shifts_the_same_instant_by_one_hour() {
        // 12:00 UTC = 07:00 à New York en janvier (Londres) et 08:00 en juillet
        // (chevauchement). Si l'heure d'été n'était pas appliquée, les deux seraient
        // dans la même session.
        assertEquals(MarketSession.LONDRES, MarketSession.of(epoch("2026-01-15T12:00:00Z")))
        assertEquals(MarketSession.CHEVAUCHEMENT, MarketSession.of(epoch("2026-07-15T12:00:00Z")))
    }

    @Test
    fun the_reference_zone_is_new_york_not_utc() {
        // 12:30 UTC = 08:30 à New York (chevauchement), mais 12:30 en UTC tombe déjà
        // dans la session de New York : la même seconde doit donner deux réponses.
        val instant = epoch("2026-07-15T12:30:00Z")

        assertEquals(MarketSession.CHEVAUCHEMENT, MarketSession.of(instant))
        assertEquals(MarketSession.NEW_YORK, MarketSession.of(instant, ZoneOffset.UTC))
    }

    @Test
    fun label_round_trip_for_stored_rows() {
        MarketSession.values().forEach { session ->
            assertEquals(session, MarketSession.fromLabel(session.label))
        }
        assertEquals(null, MarketSession.fromLabel("Inconnue"))
    }
}
