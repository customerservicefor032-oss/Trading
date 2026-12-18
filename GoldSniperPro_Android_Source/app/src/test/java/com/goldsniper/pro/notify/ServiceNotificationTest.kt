package com.goldsniper.pro.notify

import android.app.Application
import android.app.Notification
import androidx.test.core.app.ApplicationProvider
import com.goldsniper.pro.domain.ConnectionState
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.domain.Quote
import com.goldsniper.pro.domain.SymbolInfo
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** La notification permanente doit porter le prix, la connexion et la dernière cotation. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ServiceNotificationTest {

    private val context: Application = ApplicationProvider.getApplicationContext()
    private val now = 1_800_000_000L

    private fun market(connection: ConnectionState, quote: Quote?) = MarketState(
        connection = connection,
        symbol = SymbolInfo("frxXAUUSD", "Gold/USD", isOpen = true),
        quote = quote,
        m5 = emptyList(),
        m15 = emptyList(),
        lastQuoteEpochSeconds = quote?.epochSeconds,
    )

    private fun text(notification: Notification): String =
        notification.extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()

    @Test
    fun connectedNotificationCarriesPriceAndConnection() {
        val quote = Quote("frxXAUUSD", 3521.31, bid = 3520.98, ask = 3521.64, epochSeconds = now)
        val notification = AppNotifications.serviceNotification(
            context,
            market(ConnectionState.Connected(now), quote),
        )

        assertNotNull(notification)
        assertTrue(notification.extras.getCharSequence(Notification.EXTRA_TITLE).toString().contains("FLUX ACTIF"))
        val body = text(notification)
        assertTrue("Prix attendu dans la notification : $body", body.contains("3521,31"))
        assertTrue("Spread attendu : $body", body.contains("spread"))
    }

    @Test
    fun retryNotificationExplainsTheReconnection() {
        val quote = Quote("frxXAUUSD", 3500.0, bid = 3499.5, ask = 3500.5, epochSeconds = now)
        val notification = AppNotifications.serviceNotification(
            context,
            market(ConnectionState.Retrying(attempt = 3, nextRetryInSeconds = 12, reason = "coupure"), quote),
        )

        val body = text(notification)
        assertTrue("Reconnexion attendue : $body", body.contains("Reconnexion dans 12 s"))
        assertTrue("Tentative attendue : $body", body.contains("tentative 3"))
        assertTrue("Dernier prix conservé : $body", body.contains("3500,00"))
    }

    @Test
    fun notificationWithoutQuoteSaysSoInsteadOfInventingAPrice() {
        val notification = AppNotifications.serviceNotification(
            context,
            market(ConnectionState.Connecting, quote = null),
        )

        val body = text(notification)
        assertTrue("Aucun prix inventé : $body", body.contains("aucun prix reçu"))
        assertTrue("Aucun chiffre de prix : $body", !body.contains("$"))
    }

    @Test
    fun stopActionIsPresent() {
        val notification = AppNotifications.serviceNotification(
            context,
            market(ConnectionState.Idle, quote = null),
        )
        val actions = notification.actions ?: emptyArray()
        assertTrue("Action d'arrêt attendue", actions.any { it.title.toString() == "Arrêter" })
    }
}
