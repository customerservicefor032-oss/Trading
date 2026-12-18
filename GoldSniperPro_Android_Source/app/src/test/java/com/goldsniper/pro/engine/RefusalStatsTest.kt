package com.goldsniper.pro.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Le compteur doit refléter exactement ce que le moteur a refusé, sans gonfler les chiffres. */
class RefusalStatsTest {

    @Test
    fun anEmptyCounterClaimsNothing() {
        val snapshot = RefusalStats().snapshot()

        assertTrue(snapshot.isEmpty)
        assertEquals(0, snapshot.total)
        assertEquals(0.0, snapshot.share(RefusalCode.VOLATILITE_FAIBLE), 0.0)
    }

    @Test
    fun eachRefusalIsCountedByItsOwnBarrier() {
        val stats = RefusalStats()
        stats.record(RefusalCode.VOLATILITE_FAIBLE, "ATR trop bas", null)
        stats.record(RefusalCode.VOLATILITE_FAIBLE, "ATR trop bas", null)
        stats.record(RefusalCode.CROISEMENT, "aucun croisement", null)

        val snapshot = stats.snapshot()
        assertEquals(3, snapshot.total)
        assertEquals(2, snapshot.counts.first { it.first == RefusalCode.VOLATILITE_FAIBLE }.second)
        assertEquals(66.7, snapshot.share(RefusalCode.VOLATILITE_FAIBLE), 0.1)
        assertEquals(RefusalCode.CROISEMENT, snapshot.lastCode)
        assertEquals("aucun croisement", snapshot.lastMessage)
    }

    @Test
    fun anEmittedSignalIsNotARefusal() {
        val stats = RefusalStats()
        stats.record(RefusalCode.AUCUN, null, null)

        val snapshot = stats.snapshot()
        assertEquals(1, snapshot.signals)
        assertEquals(1, snapshot.total)
        assertTrue("Un signal émis ne doit pas apparaître dans les refus", snapshot.counts.isEmpty())
    }

    @Test
    fun theCountsAreSortedByFrequency() {
        val stats = RefusalStats()
        repeat(3) { stats.record(RefusalCode.TENDANCE, null, null) }
        repeat(5) { stats.record(RefusalCode.M15, null, null) }
        stats.record(RefusalCode.ADX, null, null)

        val order = stats.snapshot().counts.map { it.first }
        assertEquals(listOf(RefusalCode.M15, RefusalCode.TENDANCE, RefusalCode.ADX), order)
    }

    @Test
    fun resetClearsEverything() {
        val stats = RefusalStats()
        stats.record(RefusalCode.SPREAD, "spread", RefusalDetail(spread = 2.0))
        stats.reset()

        assertTrue(stats.snapshot().isEmpty)
        assertEquals(null, stats.snapshot().lastCode)
    }
}
