package com.goldsniper.pro.notify

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import androidx.test.core.app.ApplicationProvider
import com.goldsniper.pro.domain.journal.SignalStatus
import com.goldsniper.pro.engine.EngineOutcome
import com.goldsniper.pro.engine.SignalEngine
import com.goldsniper.pro.engine.SignalFixtures
import com.goldsniper.pro.engine.SignalTracker
import com.goldsniper.pro.data.db.JournalDatabase
import com.goldsniper.pro.data.db.JournalRepository
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * Permissions de notification et cohérence entre le journal Room et les alertes.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AppNotificationsTest {

    private lateinit var context: Application

    private val m5 = SignalFixtures.m5()
    private val signal = run {
        val outcome = SignalEngine().evaluate(
            "frxXAUUSD", m5, SignalFixtures.m15(m5), SignalFixtures.quote(m5), SignalFixtures.now(m5),
        )
        (outcome as EngineOutcome.SignalReady).signal
    }

    private fun event(kind: TradeEventKind = TradeEventKind.NEW_SIGNAL) = TradeEvent(
        kind = kind,
        signalKey = SignalPipelineKey.of(signal),
        symbol = signal.symbol,
        direction = signal.direction,
        price = signal.levels.entry,
        entry = signal.levels.entry,
        stopLoss = signal.levels.stopLoss,
        tp1 = signal.levels.tp1,
        tp2 = signal.levels.tp2,
        tp3 = signal.levels.tp3,
        score = signal.score.total,
        occurredAtEpochSeconds = SignalFixtures.now(m5),
    )

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        AppNotifications.ensureChannels(context)
    }

    private fun notifications() =
        shadowOf(context.getSystemService(NotificationManager::class.java))

    @Test
    fun notificationDeniedBlocksTheAlert() {
        shadowOf(context).denyPermissions(Manifest.permission.POST_NOTIFICATIONS)

        assertFalse(AppNotifications.notificationsAllowed(context))
        assertFalse(AppNotifications.postTradeEvent(context, event()))
        assertNull("Aucune notification ne doit être publiée", notifications().allNotifications.firstOrNull())
    }

    @Test
    fun notificationGrantedPublishesSymbolDirectionAndPrice() {
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)

        assertTrue(AppNotifications.notificationsAllowed(context))
        assertTrue(AppNotifications.postTradeEvent(context, event()))

        val posted = notifications().allNotifications.single()
        val title = posted.extras.getCharSequence("android.title").toString()
        val text = posted.extras.getCharSequence("android.text").toString()
        assertTrue("Le sens doit apparaître : $title", title.contains("BUY"))
        assertTrue("Le symbole doit apparaître : $title", title.contains("frxXAUUSD"))
        assertTrue("Le prix concerné doit apparaître : $text", text.contains("2437"))
    }

    @Test
    fun theSameEventReplacesItsNotificationInsteadOfStacking() {
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)

        AppNotifications.postTradeEvent(context, event())
        AppNotifications.postTradeEvent(context, event())

        assertEquals(1, notifications().allNotifications.size)
    }

    @Test
    fun journalAndNotificationAgreeOnEveryMilestone() = runBlocking {
        context.deleteDatabase(DB_NAME)
        val database = JournalDatabase.build(context, DB_NAME, mainThreadQueries = true)
        try {
            val repository = JournalRepository(database)
            val tracker = SignalTracker()
            val policy = TradeEventPolicy()
            val id = repository.recordSignal(signal)

            val now = SignalFixtures.now(m5)
            val market = com.goldsniper.pro.domain.MarketState(
                connection = com.goldsniper.pro.domain.ConnectionState.Connected(now),
                symbol = com.goldsniper.pro.domain.SymbolInfo("frxXAUUSD", "Gold/USD", isOpen = true),
                quote = com.goldsniper.pro.domain.Quote("frxXAUUSD", signal.levels.entry, epochSeconds = now),
                m5 = m5,
                m15 = SignalFixtures.m15(m5),
                lastQuoteEpochSeconds = now,
            )

            var expectedStatus: SignalStatus? = SignalStatus.PENDING
            var lastEventKind: TradeEventKind? = null

            // Bougies réelles, de plus en plus hautes : entrée, TP1, TP2, TP3.
            var candles = m5
            val steps = listOf(
                signal.levels.entry to SignalStatus.ACTIVE,
                signal.levels.tp1 to SignalStatus.TP1,
                signal.levels.tp2 to SignalStatus.TP2,
                signal.levels.tp3 to SignalStatus.TP3,
            )

            steps.forEachIndexed { index, (level, expected) ->
                candles = candles + com.goldsniper.pro.domain.Candle(
                    epochSeconds = m5.last().epochSeconds + (index + 1) * 300L,
                    open = level - 0.3,
                    high = level + 0.4,
                    low = level - 0.6,
                    close = level + 0.1,
                )
                val stepNow = now + (index + 1) * 300L
                val progress = tracker.evaluate(signal, candles, null, stepNow)
                val status = repository.syncStatus(id, progress, stepNow)
                // Le dépôt rafraîchit M15 toutes les 5 min : la série reste donc fraîche.
                val baseM15 = SignalFixtures.m15(m5)
                val m15Shift = stepNow - (baseM15.last().epochSeconds + 900)
                val freshMarket = market.copy(
                    connection = com.goldsniper.pro.domain.ConnectionState.Connected(stepNow),
                    quote = market.quote!!.copy(epochSeconds = stepNow, receivedAtEpochSeconds = stepNow),
                    m5 = candles,
                    m15 = baseM15.map { it.copy(epochSeconds = it.epochSeconds + m15Shift) },
                    lastQuoteEpochSeconds = stepNow,
                )
                val events = policy.events(signal, progress, freshMarket, stepNow)

                assertEquals("Le journal doit suivre le moteur", expected, status)
                expectedStatus = status
                if (events.isNotEmpty()) lastEventKind = events.last().kind
            }

            assertEquals(SignalStatus.TP3, expectedStatus)
            assertEquals(
                "La dernière alerte doit correspondre au statut enregistré",
                TradeEventKind.TP3,
                lastEventKind,
            )
            assertEquals(2.2, repository.signalById(id)!!.resultR!!, 1e-6)
        } finally {
            database.close()
            context.deleteDatabase(DB_NAME)
        }
    }

    private fun sellEvent() = event().copy(direction = com.goldsniper.pro.engine.SignalDirection.SELL)

    @Test
    fun buySignalProducesABuyNotification() {
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        NotificationLog.reset()

        assertTrue(AppNotifications.postTradeEvent(context, event()))

        val posted = notifications().allNotifications.single()
        assertTrue(posted.extras.getCharSequence("android.title").toString().contains("BUY"))
        assertTrue(NotificationLog.snapshot().lastBuyNotification!!.contains("BUY"))
        assertNull(NotificationLog.snapshot().lastSellNotification)
    }

    @Test
    fun sellSignalProducesASellNotification() {
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        NotificationLog.reset()

        assertTrue(AppNotifications.postTradeEvent(context, sellEvent()))

        val posted = notifications().allNotifications.single()
        assertTrue(posted.extras.getCharSequence("android.title").toString().contains("SELL"))
        assertTrue(NotificationLog.snapshot().lastSellNotification!!.contains("SELL"))
        assertNull(NotificationLog.snapshot().lastBuyNotification)
    }

    @Test
    fun aBlockedNotificationIsNowVisibleInTheLog() {
        shadowOf(context).denyPermissions(Manifest.permission.POST_NOTIFICATIONS)
        NotificationLog.reset()

        assertFalse(AppNotifications.postTradeEvent(context, event()))

        val snapshot = NotificationLog.snapshot()
        assertNull("Aucune alerte ne doit être annoncée", snapshot.lastBuyNotification)
        assertTrue(
            "L'erreur doit être tracée : ${snapshot.lastError}",
            snapshot.lastError!!.contains("POST_NOTIFICATIONS"),
        )
    }

    @Test
    fun testNotificationsAreLabelledTestAndUseTheSignalChannel() {
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        NotificationLog.reset()

        assertTrue(AppNotifications.postTest(context, com.goldsniper.pro.engine.SignalDirection.BUY))
        assertTrue(AppNotifications.postTest(context, com.goldsniper.pro.engine.SignalDirection.SELL))

        val posted = notifications().allNotifications
        assertEquals(2, posted.size)
        posted.forEach { notification ->
            assertEquals(
                "Le test doit passer par le canal des vraies alertes",
                AppNotifications.CHANNEL_SIGNALS,
                notification.channelId,
            )
            assertTrue(
                "Le titre doit dire TEST : ${notification.extras.getCharSequence("android.title")}",
                notification.extras.getCharSequence("android.title").toString().contains("TEST"),
            )
        }
        assertTrue(posted.any { it.extras.getCharSequence("android.title").toString().contains("BUY") })
        assertTrue(posted.any { it.extras.getCharSequence("android.title").toString().contains("SELL") })

        val snapshot = NotificationLog.snapshot()
        assertNull("Un test n'est pas un signal BUY", snapshot.lastBuyNotification)
        assertNull("Un test n'est pas un signal SELL", snapshot.lastSellNotification)
        assertTrue(snapshot.lastTestLabel!!.contains("TEST"))
    }

    @Test
    fun testNotificationIdsNeverCollideWithRealSignals() {
        val signalIds = TradeEventKind.values().map { kind ->
            AppNotifications.idFor(event().copy(kind = kind))
        }
        val testIds = listOf(
            AppNotifications.testNotificationId(com.goldsniper.pro.engine.SignalDirection.BUY),
            AppNotifications.testNotificationId(com.goldsniper.pro.engine.SignalDirection.SELL),
        )

        assertTrue(testIds.none { it in signalIds })
        assertEquals(2, testIds.distinct().size)
    }

    @Test
    fun deniedPermissionBlocksTheTestNotificationToo() {
        shadowOf(context).denyPermissions(Manifest.permission.POST_NOTIFICATIONS)
        NotificationLog.reset()

        assertFalse(AppNotifications.postTest(context, com.goldsniper.pro.engine.SignalDirection.SELL))

        assertNull(notifications().allNotifications.firstOrNull())
        assertTrue(NotificationLog.snapshot().lastError!!.contains("POST_NOTIFICATIONS"))
    }

    @Test
    fun aDuplicateSignalDoesNotProduceASecondNotification() {
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        val policy = TradeEventPolicy()
        val now = SignalFixtures.now(m5)
        val market = com.goldsniper.pro.domain.MarketState(
            connection = com.goldsniper.pro.domain.ConnectionState.Connected(now),
            symbol = com.goldsniper.pro.domain.SymbolInfo("frxXAUUSD", "Gold/USD", isOpen = true),
            quote = com.goldsniper.pro.domain.Quote("frxXAUUSD", signal.levels.entry, epochSeconds = now),
            m5 = m5,
            m15 = SignalFixtures.m15(m5),
            lastQuoteEpochSeconds = now,
        )
        val pending = com.goldsniper.pro.engine.SignalProgress(com.goldsniper.pro.engine.SignalPhase.PENDING)

        val first = policy.events(signal, pending, market, now)
        first.forEach { AppNotifications.postTradeEvent(context, it) }
        val second = policy.events(signal, pending, market, now + 5)

        assertEquals(1, first.size)
        assertTrue("Un doublon ne doit rien produire : $second", second.isEmpty())
        assertEquals(1, notifications().allNotifications.size)
    }

    @Test
    fun aStoppedServiceCannotPromiseAnyAlert() {
        val policy = TradeEventPolicy()

        val events = policy.events(signal = null, progress = null, market = marketWithoutData(), nowEpochSeconds = 1L)

        assertTrue(events.isEmpty())
        assertEquals("aucun signal suivi", policy.lastSkipReason)
    }

    private fun marketWithoutData() = com.goldsniper.pro.domain.MarketState()

    @After
    fun tearDown() {
        context.deleteDatabase(DB_NAME)
        NotificationLog.reset()
    }

    private companion object {
        const val DB_NAME = "notifications-consistency.db"
    }
}
