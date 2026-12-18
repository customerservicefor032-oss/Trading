package com.goldsniper.pro.notify

import com.goldsniper.pro.engine.SignalDirection
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Trace des notifications : sans elle, une alerte bloquée était invisible. */
class NotificationLogTest {

    private fun event(direction: SignalDirection, kind: TradeEventKind = TradeEventKind.NEW_SIGNAL) = TradeEvent(
        kind = kind,
        signalKey = "1700000000:$direction",
        symbol = "frxXAUUSD",
        direction = direction,
        price = 3500.0,
        entry = 3500.0,
        stopLoss = 3494.0,
        tp1 = 3506.0,
        tp2 = 3510.0,
        tp3 = 3513.0,
        score = 72,
        occurredAtEpochSeconds = 1_700_000_000,
    )

    @Before
    fun setUp() = NotificationLog.reset()

    @After
    fun tearDown() = NotificationLog.reset()

    @Test
    fun nothingIsClaimedBeforeAnyAttempt() {
        val snapshot = NotificationLog.snapshot()

        assertNull(snapshot.lastBuyNotification)
        assertNull(snapshot.lastSellNotification)
        assertNull(snapshot.lastError)
        assertFalse(snapshot.hasSentSomething)
    }

    @Test
    fun buyAndSellAreRecordedSeparately() {
        NotificationLog.recordPost(event(SignalDirection.BUY), success = true, error = null)
        NotificationLog.recordPost(event(SignalDirection.SELL), success = true, error = null)

        val snapshot = NotificationLog.snapshot()
        assertTrue(snapshot.lastBuyNotification!!.contains("BUY"))
        assertTrue(snapshot.lastSellNotification!!.contains("SELL"))
        assertNull("Aucune erreur ne doit être inventée", snapshot.lastError)
    }

    @Test
    fun aRefusedNotificationLeavesATrace() {
        NotificationLog.recordPost(event(SignalDirection.BUY), success = false, error = "permission refusée")

        val snapshot = NotificationLog.snapshot()
        assertEquals("permission refusée", snapshot.lastError)
        assertNull("Un échec n'est pas un envoi", snapshot.lastBuyNotification)
    }

    @Test
    fun testNotificationsAreTracedApartFromRealSignals() {
        NotificationLog.recordTest(SignalDirection.SELL, success = true, error = null)

        val snapshot = NotificationLog.snapshot()
        assertTrue(snapshot.lastTestLabel!!.contains("TEST SELL"))
        assertNull("Un test n'est jamais un signal BUY", snapshot.lastBuyNotification)
        assertNull("Un test n'est jamais un signal SELL", snapshot.lastSellNotification)
        assertFalse(snapshot.hasSentSomething)
    }

    @Test
    fun droppedEventsAreCountedWithTheirReason() {
        NotificationLog.recordDropped("données périmées (STALE)")
        NotificationLog.recordDropped("aucune cotation reçue")

        val snapshot = NotificationLog.snapshot()
        assertEquals(2, snapshot.droppedCount)
        assertEquals("aucune cotation reçue", snapshot.lastDropReason)
    }

    @Test
    fun theLastSignalAndEventAreVisible() {
        NotificationLog.recordSignal("BUY frxXAUUSD · score 72/100")
        NotificationLog.recordEvents(listOf("NEW_SIGNAL BUY", "TP1 BUY"))

        val snapshot = NotificationLog.snapshot()
        assertTrue(snapshot.lastSignalLabel!!.contains("BUY frxXAUUSD"))
        assertEquals("NEW_SIGNAL BUY, TP1 BUY", snapshot.lastEventLabel)
    }
}
