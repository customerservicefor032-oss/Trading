package com.goldsniper.pro.ui

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.goldsniper.pro.BuildConfig
import com.goldsniper.pro.notify.AppNotifications
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * L'écran de diagnostic doit exposer l'état réel du système : endpoint compilé,
 * absence de données avant tout flux, aucune valeur inventée.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class DiagnosticViewModelTest {

    private val application: Application = ApplicationProvider.getApplicationContext()

    @Test
    fun endpointComesFromTheBuildConfiguration() {
        val viewModel = DiagnosticViewModel(application)

        assertEquals(BuildConfig.DERIV_WS_ENDPOINT, viewModel.endpoint)
        assertTrue(
            "L'endpoint Deriv doit être une URL WebSocket sécurisée",
            viewModel.endpoint.startsWith("wss://"),
        )
        assertEquals(BuildConfig.DERIV_APP_ID.isNotBlank(), viewModel.appIdConfigured)
    }

    @Test
    fun nothingIsReportedBeforeAnyDataArrives() {
        val viewModel = DiagnosticViewModel(application)

        assertFalse("Aucune cotation ne doit être inventée", viewModel.marketState.value.hasLiveData)
        assertFalse("Aucun service ne tourne au démarrage", viewModel.serviceRunning.value)
        assertTrue(
            "L'écran doit expliquer l'absence de données",
            viewModel.signalState.value.reasons.isNotEmpty(),
        )
    }

    @Test
    fun notificationPermissionIsReadFromTheSystem() {
        val viewModel = DiagnosticViewModel(application)

        assertEquals(
            AppNotifications.notificationsAllowed(application),
            viewModel.notificationsAllowed(),
        )
    }
}
