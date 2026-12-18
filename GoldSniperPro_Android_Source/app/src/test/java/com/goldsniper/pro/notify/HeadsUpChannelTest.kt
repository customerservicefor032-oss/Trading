package com.goldsniper.pro.notify

import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.goldsniper.pro.engine.SignalDirection
import com.goldsniper.pro.engine.analysis.AnalysisDirection
import com.goldsniper.pro.engine.analysis.AnalysisMode
import com.goldsniper.pro.engine.analysis.AnalysisSnapshot
import com.goldsniper.pro.engine.analysis.AnalysisState
import com.goldsniper.pro.engine.analysis.TradeLevels
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** LOT 14 : canal flottant (heads-up) pour les alertes BUY/SELL. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class HeadsUpChannelTest {

    private val app: Application = ApplicationProvider.getApplicationContext()
    private val manager get() = app.getSystemService(NotificationManager::class.java)

    @Before
    fun setUp() {
        shadowOf(app).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
        AppNotifications.ensureChannels(app)
    }

    private val levels = TradeLevels(
        direction = AnalysisDirection.BUY,
        entryLow = 3499.9, entryHigh = 3500.1, stopLoss = 3499.0,
        tp1 = 3501.0, tp2 = 3501.5, tp3 = 3502.0,
        riskPerUnit = 1.0, rewardRisk1 = 1.0, rewardRisk2 = 1.5, rewardRisk3 = 2.0,
        lots = 0.01, minLotRiskUsd = 0.45, riskBudgetUsd = 0.50,
    )

    private fun snapshot(
        state: AnalysisState,
        direction: AnalysisDirection = AnalysisDirection.BUY,
        blocked: Boolean = false,
        riskStatus: String? = null,
    ) = AnalysisSnapshot(
        mode = AnalysisMode.M5_SCALPING,
        direction = direction,
        state = state,
        score = 77,
        levels = levels.copy(direction = direction),
        price = 3500.0,
        triggerCandleEpoch = 42L,
        executionBlocked = blocked,
        riskStatus = riskStatus,
        reasons = listOf("Raison de test."),
    )

    @Test
    fun le_canal_flottant_est_en_importance_haute_avec_son_et_vibration() {
        val channel = manager.getNotificationChannel(AppNotifications.CHANNEL_ALERTS)
        assertNotNull("le canal doit exister", channel)
        assertEquals(NotificationManager.IMPORTANCE_HIGH, channel.importance)
        assertNotNull("un son doit être défini", channel.sound)
        assertTrue("la vibration doit être activée", channel.shouldVibrate())
        assertEquals(Notification.VISIBILITY_PUBLIC, channel.lockscreenVisibility)
    }

    @Test
    fun les_cinq_evenements_sortent_sur_le_canal_flottant() {
        val cases = listOf(
            "BUY POTENTIEL" to snapshot(AnalysisState.POTENTIEL),
            "SELL POTENTIEL" to snapshot(AnalysisState.POTENTIEL, AnalysisDirection.SELL),
            "BUY CONFIRMÉ" to snapshot(AnalysisState.CONFIRME),
            "SELL CONFIRMÉ" to snapshot(AnalysisState.CONFIRME, AnalysisDirection.SELL),
            "RISQUE REFUSÉ" to snapshot(AnalysisState.CONFIRME, blocked = true, riskStatus = "REFUSE_LOT_MINIMUM"),
        )
        for ((label, snap) in cases) {
            val alert = AnalysisAlerts.decide(snap, null, AlertPolicy.PAR_DEFAUT)
            assertTrue("publication de $label", AppNotifications.postAnalysis(app, alert))
            val id = AppNotifications.analysisNotificationId(alert)
            val n = shadowOf(manager).getNotification(id)
            assertNotNull("notification $label absente", n)
            assertEquals("canal de $label", AppNotifications.CHANNEL_ALERTS, n.channelId)
            assertEquals("priorité de $label", Notification.PRIORITY_HIGH, n.priority)
            assertTrue("$label ne doit pas devenir une notification permanente", n.flags and Notification.FLAG_ONGOING_EVENT == 0)
        }
    }

    @Test
    fun deux_sens_differents_ne_se_remplacent_pas() {
        val buy = AnalysisAlerts.decide(snapshot(AnalysisState.POTENTIEL), null, AlertPolicy.PAR_DEFAUT)
        val sell = AnalysisAlerts.decide(snapshot(AnalysisState.POTENTIEL, AnalysisDirection.SELL), null, AlertPolicy.PAR_DEFAUT)
        AppNotifications.postAnalysis(app, buy)
        AppNotifications.postAnalysis(app, sell)
        assertTrue(
            "identifiants distincts BUY / SELL",
            AppNotifications.analysisNotificationId(buy) != AppNotifications.analysisNotificationId(sell),
        )
        assertEquals(2, shadowOf(manager).size())
    }

    @Test
    fun reposter_le_meme_evenement_ne_cree_pas_de_doublon() {
        val alert = AnalysisAlerts.decide(snapshot(AnalysisState.POTENTIEL), null, AlertPolicy.PAR_DEFAUT)
        AppNotifications.postAnalysis(app, alert)
        AppNotifications.postAnalysis(app, alert)
        assertEquals("un seul identifiant pour le même événement", 1, shadowOf(manager).size())
    }

    @Test
    fun sans_permission_rien_n_est_publie() {
        shadowOf(app).denyPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
        val alert = AnalysisAlerts.decide(snapshot(AnalysisState.CONFIRME), null, AlertPolicy.PAR_DEFAUT)
        assertTrue("le refus doit être signalé", !AppNotifications.postAnalysis(app, alert))
        assertNull(shadowOf(manager).getNotification(AppNotifications.analysisNotificationId(alert)))
    }

    @Test
    fun la_notification_du_service_reste_inchangee() {
        val n = AppNotifications.serviceNotification(app, com.goldsniper.pro.domain.MarketState())
        assertEquals("canal du service", AppNotifications.CHANNEL_SERVICE, n.channelId)
        assertTrue("le service reste permanent", n.flags and Notification.FLAG_ONGOING_EVENT != 0)
    }
}
