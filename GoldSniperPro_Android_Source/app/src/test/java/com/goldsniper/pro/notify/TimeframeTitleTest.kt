package com.goldsniper.pro.notify

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.goldsniper.pro.engine.SignalDirection
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** LOT 15 etape 2 : le timeframe apparait dans le titre, et seulement s'il est fourni. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class TimeframeTitleTest {

    private val app: Application = ApplicationProvider.getApplicationContext()

    private fun event(tf: String) = TradeEvent(
        kind = TradeEventKind.NEW_SIGNAL,
        signalKey = "k1",
        symbol = "frxXAUUSD",
        timeframe = tf,
        direction = SignalDirection.BUY,
        price = 3500.0, entry = 3500.0, stopLoss = 3499.0,
        tp1 = 3501.0, tp2 = 3501.5, tp3 = 3502.0,
        score = 72, occurredAtEpochSeconds = 1_795_700_000L,
    )

    private fun title(tf: String): String =
        AppNotifications.tradeNotification(app, event(tf))
            .extras.getCharSequence("android.title").toString()

    @Test
    fun le_timeframe_est_affiche_quand_il_existe() {
        assertTrue(title("M5").contains("M5"))
        assertTrue(title("M15").contains("M15"))
    }

    @Test
    fun le_titre_reste_inchange_sans_timeframe() {
        val t = title("")
        assertTrue(t.contains("frxXAUUSD"))
        assertFalse(t.contains("\u00b7"))
    }
}
