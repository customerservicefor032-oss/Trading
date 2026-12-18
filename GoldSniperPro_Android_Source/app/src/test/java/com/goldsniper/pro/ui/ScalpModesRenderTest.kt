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
import com.goldsniper.pro.data.deriv.DerivConfig
import com.goldsniper.pro.data.repo.FakeNetwork
import com.goldsniper.pro.data.repo.MarketRepository
import com.goldsniper.pro.data.repo.ScriptedDerivTransport
import com.goldsniper.pro.domain.Candle
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.engine.analysis.AnalysisFixtures
import com.goldsniper.pro.engine.analysis.AnalysisMode
import com.goldsniper.pro.engine.analysis.CandleAggregator
import com.goldsniper.pro.runtime.MarketWatchRuntime
import com.goldsniper.pro.runtime.WatchCaller
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLooper

/**
 * Rend l'application réelle (thème, barre du haut, barre d'onglets, onglet SCALP) et vérifie
 * que les deux modes sont visibles, sélectionnables, et que le changement de mode change
 * réellement l'analyse affichée.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-xxhdpi")
class ScalpModesRenderTest {

    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private lateinit var scope: CoroutineScope
    private lateinit var repository: MarketRepository
    private lateinit var runtime: MarketWatchRuntime

    private val nowEpoch = System.currentTimeMillis() / 1000
    private val m5 = AnalysisFixtures.trend(
        count = 900,
        start = (nowEpoch - 900 * 300L) - (nowEpoch - 900 * 300L) % 300L,
        seconds = 300L,
        step = 0.80,
    )

    private fun json(seconds: Long, candles: List<Candle>): String {
        val items = candles.joinToString(",") { c ->
            """{"epoch":${c.epochSeconds},"open":${c.open},"high":${c.high},"low":${c.low},"close":${c.close}}"""
        }
        val tf = if (seconds == 300L) "M5" else "M15"
        return """{"candles":[$items],"echo_req":{"passthrough":{"tf":"$tf"}},"msg_type":"candles"}"""
    }

    private fun responses(payload: String): List<String> = when {
        payload.contains("active_symbols") -> listOf(
            """{"active_symbols":[{"underlying_symbol":"frxXAUUSD","underlying_symbol_name":"Gold/USD","market":"commodities","exchange_is_open":1}],"msg_type":"active_symbols"}"""
        )
        payload.contains("\"granularity\":300") -> listOf(json(300L, m5))
        payload.contains("\"granularity\":900") ->
            listOf(json(900L, CandleAggregator.aggregate(m5, 300L, 900L)))
        payload.contains("\"subscribe\":1") -> listOf(
            """{"tick":{"ask":3500.10,"bid":3500.00,"epoch":${nowEpoch},"quote":3500.05,"symbol":"frxXAUUSD"},"msg_type":"tick"}"""
        )
        else -> emptyList()
    }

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
        println("CAPTURE $name ${bitmap.width}x${bitmap.height} ${out.length()} octets")
    }

    @After
    fun tearDown() {
        if (::runtime.isInitialized) {
            runtime.release(WatchCaller.SCREEN)
            MarketWatchRuntime.resetForTest()
        }
        if (::repository.isInitialized) repository.stop()
        if (::scope.isInitialized) scope.cancel()
    }

    private fun prepareRuntime() {
        val app: Application = ApplicationProvider.getApplicationContext()
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        repository = MarketRepository(
            config = DerivConfig("wss://example.test/ws", "12345"),
            network = FakeNetwork(),
            transportFactory = { ScriptedDerivTransport(::responses) },
            scope = scope,
        )
        runtime = MarketWatchRuntime.installForTest(app, repository, scope)
        runtime.acquire(WatchCaller.SCREEN)
        val market = runBlocking {
            withTimeoutOrNull(25_000) {
                runtime.marketState.first { it.m5.size >= 60 && it.m15.size >= 20 && it.quote != null }
            }
        }
        println("MARCHÉ m5=${market?.m5?.size} m15=${market?.m15?.size} quote=${market?.quote?.price}")
        val analyses = runBlocking {
            withTimeoutOrNull(25_000) {
                runtime.analysis.first { it[AnalysisMode.M5_SCALPING] != null }
            }
        }
        println(
            "ANALYSES " + (analyses?.entries?.joinToString {
                "${it.key.label}: état=${it.value.state} score=${it.value.score} " +
                    "conf=${it.value.confirmation?.candles} ctx=${it.value.context?.candles}"
            } ?: "aucune"),
        )
    }

    @Test
    fun les_deux_modes_sont_visibles_et_le_changement_actualise_l_analyse() {
        prepareRuntime()
        val app: Application = ApplicationProvider.getApplicationContext()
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

        val m5Selector = rule.onAllNodesWithContentDescription("SCALPING M5").fetchSemanticsNodes().size
        val m15Selector = rule.onAllNodesWithContentDescription("SCALPING M15").fetchSemanticsNodes().size
        println("SÉLECTEURS M5=$m5Selector M15=$m15Selector")
        assertTrue("le sélecteur SCALPING M5 doit être affiché", m5Selector > 0)
        assertTrue("le sélecteur SCALPING M15 doit être affiché", m15Selector > 0)

        rule.onNodeWithText("ANALYSE DIRECTIONNELLE M5").assertExists()
        rule.onNodeWithText("Entrée M5 · Confirmation M15 · Contexte H1").assertExists()
        rule.onNodeWithText("ATR M5").assertExists()
        capture("onglet_scalp_m5")

        rule.onNodeWithContentDescription("SCALPING M15").performClick()
        rule.waitForIdle()

        rule.onNodeWithText("ANALYSE DIRECTIONNELLE M15").assertExists()
        rule.onNodeWithText("Entrée M15 · Confirmation H1 · Contexte H4").assertExists()
        rule.onNodeWithText("ATR M15").assertExists()
        capture("onglet_scalp_m15")

        rule.onNodeWithContentDescription("SCALPING M5").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("ANALYSE DIRECTIONNELLE M5").assertExists()
        println("RETOUR M5 OK")
    }
}
