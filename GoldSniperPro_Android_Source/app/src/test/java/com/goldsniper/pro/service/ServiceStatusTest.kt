package com.goldsniper.pro.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Suivi de vie du service : démarrage, battement, arrêt demandé, arrêt subi. */
class ServiceStatusTest {

    private class MemoryStorage : ServiceStatusStorage {
        private val longs = mutableMapOf<String, Long>()
        private val ints = mutableMapOf<String, Int>()
        override fun getLong(key: String): Long? = longs[key]
        override fun putLong(key: String, value: Long) { longs[key] = value }
        override fun getInt(key: String): Int = ints[key] ?: 0
        override fun putInt(key: String, value: Int) { ints[key] = value }
    }

    private val store = ServiceStatusStore(MemoryStorage())
    private val now = 1_800_000_000L

    @Test
    fun neverStartedIsReportedAsSuch() {
        val diagnosis = store.diagnose(now, running = false)
        assertEquals(ServiceVerdict.NEVER_STARTED, diagnosis.verdict)
        assertNull(diagnosis.snapshot.lastHeartbeat)
    }

    @Test
    fun runningServiceWins() {
        store.markStarted(now - 30)
        assertEquals(ServiceVerdict.RUNNING, store.diagnose(now, running = true).verdict)
    }

    @Test
    fun startIsCountedAndTimed() {
        store.markStarted(now - 90)
        store.markStarted(now - 10)
        val snapshot = store.snapshot()

        assertEquals(2, snapshot.starts)
        assertEquals(now - 10, snapshot.lastStart)
        assertEquals(now - 10, snapshot.lastHeartbeat)
    }

    @Test
    fun userStopIsDistinguishedFromASystemKill() {
        store.markStarted(now - 600)
        store.markUserStopped(now - 300)

        val stopped = store.diagnose(now, running = false)
        assertEquals(ServiceVerdict.STOPPED_BY_USER, stopped.verdict)
        assertEquals(now - 300, stopped.snapshot.lastUserStop)
    }

    @Test
    fun silentServiceIsDetectedAsKilledByTheSystem() {
        store.markStarted(now - 3_600)
        // Plus aucun battement depuis une heure, aucun arrêt demandé.
        val killed = store.diagnose(now, running = false, heartbeatTimeoutSeconds = 180)

        assertEquals(ServiceVerdict.KILLED_BY_SYSTEM, killed.verdict)
        assertEquals(now - 3_600, killed.snapshot.lastHeartbeat)
    }

    @Test
    fun aRestartAfterAUserStopBecomesRunningAgain() {
        store.markStarted(now - 900)
        store.markUserStopped(now - 600)
        store.markStarted(now - 60)

        assertEquals(ServiceVerdict.RUNNING, store.diagnose(now, running = true).verdict)
        assertEquals(2, store.snapshot().starts)
    }

    @Test
    fun recentHeartbeatWithoutRunningMeansStopping() {
        store.markStarted(now - 60)
        assertEquals(ServiceVerdict.STOPPING, store.diagnose(now, running = false).verdict)
    }
}
