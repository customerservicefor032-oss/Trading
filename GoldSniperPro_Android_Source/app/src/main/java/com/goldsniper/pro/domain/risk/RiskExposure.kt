package com.goldsniper.pro.domain.risk

import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime

/**
 * Exposition réelle lue dans le journal, jamais estimée.
 *
 * `openRiskUsd` et `dailyRealizedLossUsd` sont des sommes SQL : une position ou une perte ne
 * peut pas être comptée deux fois, même si l'écran est relu plusieurs fois par seconde.
 */
data class RiskExposure(
    val openPositions: Int,
    val openRiskUsd: Double,
    val dailyRealizedLossUsd: Double,
    val dayStartEpoch: Long,
) {
    companion object {
        val AUCUNE = RiskExposure(0, 0.0, 0.0, 0L)

        /** Minuit America/New_York du jour de [nowEpochSeconds], heure d'été comprise. */
        fun dayStartEpoch(nowEpochSeconds: Long): Long {
            val zone = ZoneId.of("America/New_York")
            val start = ZonedDateTime.ofInstant(Instant.ofEpochSecond(nowEpochSeconds), zone)
                .toLocalDate()
                .atStartOfDay(zone)
            return start.toEpochSecond()
        }
    }
}
