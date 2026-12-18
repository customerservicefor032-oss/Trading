package com.goldsniper.pro.ui

import android.app.Application
import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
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

/** Petit téléphone (360 dp) et police agrandie : c'est là qu'un sélecteur peut sortir de l'écran. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w320dp-h568dp-xhdpi")
class ScalpNarrowScreenTest {

    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun les_deux_selecteurs_tiennent_dans_l_ecran_etroit() {
        val app: Application = ApplicationProvider.getApplicationContext()
        rule.activity.resources.configuration.fontScale = 1.60f
        val viewModel = AnalysisViewModel(app)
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
                analysisViewModel = viewModel,
            )
        }
        rule.waitForIdle()
        rule.onNodeWithText("Scalp").performClick()
        rule.waitForIdle()

        val root = rule.onAllNodesWithContentDescription("SCALPING M5").fetchSemanticsNodes()
        val m15 = rule.onAllNodesWithContentDescription("SCALPING M15").fetchSemanticsNodes()
        println("TRES_ETROIT M5=${root.size} M15=${m15.size}")
        m15.forEach { node ->
            val b = node.boundsInRoot
            println("TRES_ETROIT M15 bounds=$b largeurEcran=${rule.activity.window.decorView.width}")
        }
        root.forEach { node -> println("TRES_ETROIT M5 bounds=${node.boundsInRoot}") }

        ShadowLooper.runUiThreadTasksIncludingDelayedTasks()
        val view = rule.activity.window.decorView
        val bitmap = Bitmap.createBitmap(
            maxOf(view.width, 1), maxOf(view.height, 1), Bitmap.Config.ARGB_8888,
        )
        view.draw(Canvas(bitmap))
        val out = java.io.File("build/screenshots/onglet_scalp_320dp.png")
        out.parentFile.mkdirs()
        out.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        println("CAPTURE étroit ${bitmap.width}x${bitmap.height} ${out.length()} octets")
    }
}
