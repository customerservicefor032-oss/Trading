package com.goldsniper.pro.domain.spread

import java.time.Instant
import java.time.ZoneId

/**
 * Session de marché, en heure de New York.
 *
 * C'est l'heure de New York qui pilote l'or, pas l'heure UTC ni celle du téléphone :
 * `java.time` applique les changements d'heure de la base tz du système.
 */
enum class MarketSession(val label: String, val range: String) {
    ASIE("Asie", "19:00-03:00"),
    LONDRES("Londres", "03:00-08:00"),
    CHEVAUCHEMENT("Chevauchement", "08:00-12:00"),
    NEW_YORK("New York", "12:00-17:00"),
    FERME("Fermé", "17:00-19:00");

    companion object {
        val ZONE: ZoneId = ZoneId.of("America/New_York")

        fun of(epochSeconds: Long, zone: ZoneId = ZONE): MarketSession {
            val local = Instant.ofEpochSecond(epochSeconds).atZone(zone).toLocalTime()
            val minute = local.hour * 60 + local.minute
            return when {
                minute >= 19 * 60 || minute < 3 * 60 -> ASIE
                minute < 8 * 60 -> LONDRES
                minute < 12 * 60 -> CHEVAUCHEMENT
                minute < 17 * 60 -> NEW_YORK
                else -> FERME
            }
        }

        fun fromLabel(label: String?): MarketSession? =
            values().firstOrNull { it.label == label }
    }
}
