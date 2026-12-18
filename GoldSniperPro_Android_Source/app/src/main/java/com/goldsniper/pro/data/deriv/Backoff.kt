package com.goldsniper.pro.data.deriv

import kotlin.math.min
import kotlin.random.Random

/** Temporisation exponentielle avec gigue, plafonnée : évite les reconnexions en rafale. */
object Backoff {

    const val BASE_MILLIS = 2_000L
    const val MAX_MILLIS = 60_000L
    private const val JITTER_RATIO = 0.2
    private const val FLOOR_MILLIS = 500L

    fun delayMillis(
        attempt: Int,
        baseMillis: Long = BASE_MILLIS,
        maxMillis: Long = MAX_MILLIS,
        random: Random = Random.Default,
    ): Long {
        val safeAttempt = attempt.coerceAtLeast(1)
        var exponential = baseMillis
        repeat(safeAttempt - 1) {
            exponential = min(exponential * 2, maxMillis)
        }
        val jitter = exponential * JITTER_RATIO * (random.nextDouble() * 2 - 1)
        return (exponential + jitter).toLong().coerceIn(FLOOR_MILLIS, maxMillis)
    }
}
