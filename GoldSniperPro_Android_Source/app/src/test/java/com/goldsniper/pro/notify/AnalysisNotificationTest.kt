package com.goldsniper.pro.notify

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import androidx.test.core.app.ApplicationProvider
import com.goldsniper.pro.engine.analysis.AnalysisDirection
import com.goldsniper.pro.engine.analysis.AnalysisMode
import com.goldsniper.pro.engine.analysis.AnalysisSnapshot
import com.goldsniper.pro.engine.analysis.AnalysisState
import com.goldsniper.pro.engine.analysis.TradeLevels
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * Vérifie qu'une alerte d'analyse est **réellement publiée** dans le gestionnaire de
 * notifications d'Android (Robolectric), avec le contenu exigé : mode, direction, prix,
 * score, statut, SL et TP.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AnalysisNotificationTest {

    private lateinit var context: Application
    private lateinit var manager: NotificationManager

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        manager = context.getSystemService(NotificationManager::class.java)
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        AppNotifications.ensureChannels(context)
    }

    private fun levels() = TradeLevels(
        direction = AnalysisDirection.BUY,
        entryLow = 3499.80,
        entryHigh = 3501.20,
        stopLoss = 3496.50,
        tp1 = 3504.00,
        tp2 = 3507.00,
        tp3 = 3510.00,
        riskPerUnit = 3.50,
        rewardRisk1 = 1.0,
        rewardRisk2 = 1.8,
        rewardRisk3 = 2.7,
        lots = null,
        minLotRiskUsd = 3.50,
        riskBudgetUsd = 0.25,
    )

    private fun snapshot(
        mode: AnalysisMode = AnalysisMode.M5_SCALPING,
        direction: AnalysisDirection = AnalysisDirection.BUY,
        state: AnalysisState = AnalysisState.POTENTIEL,
        blocked: Boolean = false,
        trigger: Long = 1_795_700_100L,
    ) = AnalysisSnapshot(
        mode = mode,
        direction = direction,
        state = state,
        score = 68,
        price = 3500.40,
        levels = levels(),
        triggerCandleEpoch = trigger,
        analyzedAtEpoch = 1_795_700_400L,
        reasons = listOf("Confirmation M15 non alignée"),
        executionBlocked = blocked,
    )

    private fun title(id: Int): String =
        shadowOf(manager).getNotification(id).extras.getCharSequence("android.title").toString()

    private fun bigText(id: Int): String =
        shadowOf(manager).getNotification(id).extras.getCharSequence("android.bigText").toString()

    @Test
    fun the_analysis_channel_is_created() {
        val channel = manager.getNotificationChannel(AppNotifications.CHANNEL_ANALYSIS)

        assertTrue(channel != null)
        assertEquals(NotificationManager.IMPORTANCE_DEFAULT, channel!!.importance)
    }

    @Test
    fun a_potential_buy_is_published_with_mode_direction_score_price_and_levels() {
        val alert = AnalysisAlerts.decide(snapshot(), null, AlertPolicy.PAR_DEFAUT)

        assertTrue("potentiel publié par défaut", AppNotifications.postAnalysis(context, alert))
        val id = AppNotifications.analysisNotificationId(alert)
        val text = bigText(id)

        assertEquals("BUY POTENTIEL — M5", title(id))
        assertTrue(text.contains("Mode SCALPING M5"))
        assertTrue(text.contains("Direction BUY"))
        assertTrue(text.contains("Score 68/100"))
        assertTrue(text.contains("Prix 3500,40 USD"))
        assertTrue(text.contains("SL 3496,50"))
        assertTrue(text.contains("TP1 3504,00"))
        assertTrue(text.contains("TP2 3507,00"))
        assertTrue(text.contains("TP3 3510,00"))
    }

    @Test
    fun a_potential_is_never_worded_as_a_confirmed_entry() {
        val alert = AnalysisAlerts.decide(snapshot(), null, AlertPolicy.PAR_DEFAUT)
        AppNotifications.postAnalysis(context, alert)
        val id = AppNotifications.analysisNotificationId(alert)

        assertFalse("le titre ne doit pas dire confirmé", title(id).contains("CONFIRMÉ"))
        assertTrue(bigText(id).contains("NE PAS EXÉCUTER"))
    }

    @Test
    fun a_confirmed_signal_says_confirmed_and_manual() {
        val confirmed = snapshot(state = AnalysisState.CONFIRME)
        val alert = AnalysisAlerts.decide(confirmed, null, AlertPolicy.PAR_DEFAUT)

        assertTrue(AppNotifications.postAnalysis(context, alert))
        val id = AppNotifications.analysisNotificationId(alert)

        assertEquals("BUY CONFIRMÉ — M5", title(id))
        assertTrue(bigText(id).contains("entrée manuelle à recaler sur MT5"))
    }

    @Test
    fun a_confirmation_blocked_by_the_risk_budget_is_published_as_refused() {
        val blocked = snapshot(state = AnalysisState.CONFIRME, blocked = true)
        val alert = AnalysisAlerts.decide(blocked, null, AlertPolicy.PAR_DEFAUT)

        assertEquals(AnalysisEvent.RISQUE_REFUSE, alert.event)
        assertTrue(AppNotifications.postAnalysis(context, alert))
        val id = AppNotifications.analysisNotificationId(alert)

        assertEquals("RISQUE REFUSÉ — M5", title(id))
        val text = bigText(id)
        assertTrue(text.contains("NON EXÉCUTABLE"))
        assertTrue(text.contains("0,25 USD"))
    }

    @Test
    fun the_mode_is_visible_in_every_title() {
        val m5 = AnalysisAlerts.decide(snapshot(mode = AnalysisMode.M5_SCALPING), null)
        val m15 = AnalysisAlerts.decide(
            snapshot(mode = AnalysisMode.M15_SCALPING, trigger = 1_795_700_700L), null,
        )

        assertTrue(AppNotifications.postAnalysis(context, m5))
        assertTrue(AppNotifications.postAnalysis(context, m15))

        assertTrue(title(AppNotifications.analysisNotificationId(m5)).endsWith("M5"))
        assertTrue(title(AppNotifications.analysisNotificationId(m15)).endsWith("M15"))
    }

    @Test
    fun each_new_signal_gets_its_own_notification() {
        val first = AnalysisAlerts.decide(snapshot(trigger = 1_000L), null)
        val second = AnalysisAlerts.decide(snapshot(trigger = 1_300L), null)

        assertNotEquals(
            AppNotifications.analysisNotificationId(first),
            AppNotifications.analysisNotificationId(second),
        )
        AppNotifications.postAnalysis(context, first)
        AppNotifications.postAnalysis(context, second)

        assertEquals("deux signaux, deux notifications", 2, shadowOf(manager).size())
    }

    @Test
    fun the_same_signal_is_never_published_twice() {
        val alert = AnalysisAlerts.decide(snapshot(), null)

        AppNotifications.postAnalysis(context, alert)
        AppNotifications.postAnalysis(context, alert)

        assertEquals("une notification par signal", 1, shadowOf(manager).size())
    }

    @Test
    fun no_notification_is_published_without_the_android_permission() {
        shadowOf(context).denyPermissions(Manifest.permission.POST_NOTIFICATIONS)
        val alert = AnalysisAlerts.decide(snapshot(), null)

        assertFalse(AppNotifications.postAnalysis(context, alert))
        assertEquals(0, shadowOf(manager).size())
    }

    @Test
    fun every_alert_uses_the_analysis_channel() {
        val alert = AnalysisAlerts.decide(snapshot(), null)
        AppNotifications.postAnalysis(context, alert)

        val notification = shadowOf(manager).getNotification(AppNotifications.analysisNotificationId(alert))
        assertEquals(AppNotifications.CHANNEL_ALERTS, notification.channelId)
    }

    @Test
    fun a_disabled_category_publishes_nothing() {
        val policy = AlertPolicy(buyPotential = false)
        val alert = AnalysisAlerts.decide(snapshot(), null, policy)

        assertFalse(alert.notify)
        assertFalse(AppNotifications.postAnalysis(context, alert))
        assertEquals(0, shadowOf(manager).size())
    }
}
