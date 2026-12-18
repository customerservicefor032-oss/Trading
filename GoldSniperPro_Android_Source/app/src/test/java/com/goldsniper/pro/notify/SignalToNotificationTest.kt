package com.goldsniper.pro.notify

import android.Manifest
import android.app.NotificationManager
import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.goldsniper.pro.domain.ConnectionState
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.domain.SymbolInfo
import com.goldsniper.pro.engine.SignalDirection
import com.goldsniper.pro.engine.SignalEngine
import com.goldsniper.pro.engine.SignalPipeline
import com.goldsniper.pro.engine.SignalFixtures
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/**
 * Chaîne complète sur des bougies réelles de fixture : moteur → suivi → politique → notification.
 *
 * C'est la preuve demandée : un vrai signal BUY, puis un vrai signal SELL, produisent chacun
 * une notification. Aucun signal n'est fabriqué pour le test : les deux setups sortent du
 * moteur avec ses règles normales.
 */
@RunWith(RobolectricTestRunner::class)
class SignalToNotificationTest {

    private lateinit var context: Application

    private fun notifications() =
        shadowOf(context.getSystemService(NotificationManager::class.java))

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        NotificationLog.reset()
        AppNotifications.ensureChannels(context)
    }

    @After
    fun tearDown() {
        NotificationLog.reset()
    }

    private fun market(m5: List<com.goldsniper.pro.domain.Candle>, now: Long) = MarketState(
        connection = ConnectionState.Connected(now),
        symbol = SymbolInfo("frxXAUUSD", "Gold/USD", isOpen = true),
        quote = SignalFixtures.quote(m5, spread = 0.20),
        m5 = m5,
        m15 = SignalFixtures.m15(m5),
        lastQuoteEpochSeconds = now,
    )

    private fun runChain(down: Boolean): Pair<SignalDirection?, List<String>> {
        val m5 = SignalFixtures.m5(down = down)
        val now = SignalFixtures.now(m5)
        val state = market(m5, now)
        val output = SignalPipeline(SignalEngine()).onMarketState(state, now)

        assertNotNull("Le moteur doit produire un signal (down=$down)", output.signal)
        assertTrue("Le premier passage doit être une nouveauté", output.isNewSignal)

        val policy = TradeEventPolicy()
        val events = policy.events(output.signal, output.progress, state, now)
        assertTrue("Un événement d'entrée est attendu, obtenu : $events", events.isNotEmpty())
        events.forEach { assertTrue(AppNotifications.postTradeEvent(context, it)) }
        val titles = notifications().allNotifications
            .map { it.extras.getCharSequence("android.title").toString() }
        return output.signal!!.direction to titles
    }

    @Test
    fun aRealBuySignalProducesABuyNotification() {
        val (direction, titles) = runChain(down = false)

        assertEquals(SignalDirection.BUY, direction)
        assertTrue("Au moins une notification attendue, obtenu : $titles", titles.isNotEmpty())
        assertTrue("Toutes les alertes doivent dire BUY : $titles", titles.all { it.contains("BUY") })
        val first = notifications().allNotifications.first()
        assertTrue("La notification doit passer par le canal des signaux",
            first.channelId == AppNotifications.CHANNEL_SIGNALS)
        assertNotNull("La trace doit confirmer l'envoi BUY", NotificationLog.snapshot().lastBuyNotification)
    }

    @Test
    fun aRealSellSignalProducesASellNotification() {
        val (direction, titles) = runChain(down = true)

        assertEquals(SignalDirection.SELL, direction)
        assertTrue("Au moins une notification attendue, obtenu : $titles", titles.isNotEmpty())
        assertTrue("Toutes les alertes doivent dire SELL : $titles", titles.all { it.contains("SELL") })
        assertNotNull("La trace doit confirmer l'envoi SELL", NotificationLog.snapshot().lastSellNotification)
    }

    @Test
    fun theRefusalCodeIsRecordedWhenTheEngineRefuses() {
        val m5 = SignalFixtures.m5()
        val now = SignalFixtures.now(m5)
        val output = SignalPipeline(SignalEngine(com.goldsniper.pro.engine.EngineSettings(atrPercentileLow = 0.99)))
            .onMarketState(market(m5, now), now)

        assertTrue(output.evaluated)
        assertEquals(com.goldsniper.pro.engine.RefusalCode.VOLATILITE_FAIBLE, output.refusalCode)
        assertNotNull("Le refus doit porter ses chiffres", output.refusalDetail?.atr)
    }
}
