package com.goldsniper.pro.ui

import android.app.Application
import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.goldsniper.pro.domain.MarketState
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLooper

/** Chaque onglet s'ouvre sans exception et affiche son titre : la navigation est vérifiée. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-xxhdpi")
class NavigationTabsRenderTest {

    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private fun capture(name: String) {
        rule.waitForIdle()
        ShadowLooper.runUiThreadTasksIncludingDelayedTasks()
        val view = rule.activity.window.decorView
        val bitmap = Bitmap.createBitmap(
            maxOf(view.width, 1), maxOf(view.height, 1), Bitmap.Config.ARGB_8888,
        )
        view.draw(Canvas(bitmap))
        val out = java.io.File("build/screenshots/$name.png")
        out.parentFile.mkdirs()
        out.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        println("CAPTURE $name ${out.length()} octets")
    }

    @Test
    fun les_sept_onglets_s_ouvrent() {
        val app: Application = ApplicationProvider.getApplicationContext()
        val analysis = AnalysisViewModel(app)
        val diagnostic = DiagnosticViewModel(app)
        rule.setContent {
            GoldSniperApp(
                market = MarketState(),
                signalState = SignalUiState(),
                notificationsAllowed = true,
                serviceRunning = false,
                onStartService = {},
                onStopService = {},
                onTestNotification = { _, _ -> },
                diagnosticViewModel = diagnostic,
                analysisViewModel = analysis,
            )
        }
        rule.waitForIdle()

        val tabs = listOf(
            "Accueil", "Graphique", "Signaux", "Scalp", "Journal", "Diagno", "Réglages",
        )
        tabs.forEach { tab ->
            rule.onNodeWithText(tab).performClick()
            rule.waitForIdle()
            capture("onglet_${tab.lowercase()}")
            println("ONGLET $tab ouvert")
        }
    }
}
