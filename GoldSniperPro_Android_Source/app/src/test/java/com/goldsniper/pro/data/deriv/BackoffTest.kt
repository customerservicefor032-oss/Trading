package com.goldsniper.pro.data.deriv

import kotlin.random.Random
import org.junit.Assert.assertTrue
import org.junit.Test

class BackoffTest {

    @Test
    fun delayGrowsThenCapsAtMaximum() {
        val random = Random(42)
        val delays = (1..10).map { Backoff.delayMillis(it, random = random) }
        assertTrue("Premier délai proche de 2 s", delays.first() in 1_600L..2_400L)
        assertTrue("Le plafond de 60 s doit être respecté", delays.all { it <= Backoff.MAX_MILLIS })
        assertTrue("Le délai doit croître", delays[4] > delays[0])
        assertTrue("Le délai doit finir plafonné", delays.last() >= 48_000L)
    }

    @Test
    fun delayNeverGoesBelowFloor() {
        val random = Random(7)
        repeat(200) {
            val delay = Backoff.delayMillis(1, baseMillis = 1L, maxMillis = 60_000L, random = random)
            assertTrue("Délai trop court : $delay", delay >= 500L)
        }
    }

    @Test
    fun attemptZeroIsTreatedAsFirstAttempt() {
        val a = Backoff.delayMillis(0, random = Random(1))
        val b = Backoff.delayMillis(1, random = Random(1))
        assertTrue("Essai 0 et 1 doivent produire le même ordre de grandeur", kotlin.math.abs(a - b) < 1_000L)
    }
}
