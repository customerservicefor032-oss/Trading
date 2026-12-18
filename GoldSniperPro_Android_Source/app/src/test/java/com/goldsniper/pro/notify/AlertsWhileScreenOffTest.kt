package com.goldsniper.pro.notify

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import androidx.test.core.app.ApplicationProvider
import com.goldsniper.pro.data.deriv.DerivConfig
import com.goldsniper.pro.data.repo.FakeNetwork
import com.goldsniper.pro.data.repo.MarketRepository
import com.goldsniper.pro.data.repo.ScriptedDerivTransport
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
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * Alerte évaluée et publiée **sans aucun écran** : seul le service de premier plan garde la
 * surveillance. C'est la situation « téléphone verrouillé, application en arrière-plan ».
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AlertsWhileScreenOffTest {

    private lateinit var context: Application
    private lateinit var scope: CoroutineScope
    private lateinit var repository: MarketRepository
    private lateinit var runtime: MarketWatchRuntime
    private lateinit var manager: NotificationManager

    /**
     * Bougies **récentes** (l'analyseur refuse des bougies périmées) et cotation à 3500,00 :
     * c'est exactement le scénario de `DirectionalAnalyzerTest.a_clean_uptrend_produces_a_buy_confirmation`,
     * une entrée en repli dans la zone. Le but de ce test est la publication en arrière-plan,
     * pas la simulation d'un marché réel.
     */
    private val nowEpoch = System.currentTimeMillis() / 1000
    private val m5 = AnalysisFixtures.trend(
        count = 220,
        start = (nowEpoch - 220 * 300L) - (nowEpoch - 220 * 300L) % 300L,
        seconds = 300L,
        step = 0.80,
    )

    private fun candlesJson(seconds: Long, candles: List<com.goldsniper.pro.domain.Candle>): String {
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
        payload.contains("\"granularity\":300") -> listOf(candlesJson(300L, m5))
        payload.contains("\"granularity\":900") ->
            listOf(candlesJson(900L, CandleAggregator.aggregate(m5, 300L, 900L)))
        payload.contains("\"subscribe\":1") -> listOf(
            """{"tick":{"ask":3500.10,"bid":3500.00,"epoch":${nowEpoch},"quote":3500.05,"symbol":"frxXAUUSD"},"msg_type":"tick"}"""
        )
        else -> emptyList()
    }

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        manager = context.getSystemService(NotificationManager::class.java)
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        AppNotifications.ensureChannels(context)
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        repository = MarketRepository(
            config = DerivConfig("wss://example.test/ws", "12345"),
            network = FakeNetwork(),
            transportFactory = { ScriptedDerivTransport(::responses) },
            scope = scope,
        )
        runtime = MarketWatchRuntime.installForTest(context, repository, scope)
    }

    @After
    fun tearDown() {
        runtime.release(WatchCaller.SERVICE)
        repository.stop()
        scope.cancel()
        MarketWatchRuntime.resetForTest()
    }

    @Test
    fun an_alert_is_published_with_no_screen_at_all() = runBlocking {
        // Aucune Activity n'est créée : seul le service demande la surveillance.
        runtime.acquire(WatchCaller.SERVICE)

        // On attend que l'historique soit réellement chargé, sinon la première décision est
        // « données insuffisantes » et ne prouve rien.
        withTimeout(20_000) { runtime.marketState.first { it.m5.size >= 60 } }
        withTimeout(20_000) { runtime.marketState.first { it.quote != null } }
        // L'analyse qui compte est celle qui voit à la fois l'historique et une cotation :
        // `analysis` n'est publié qu'après la décision d'alerte, donc il sert de barrière.
        withTimeout(20_000) {
            runtime.analysis.first { it[AnalysisMode.M5_SCALPING]?.spread != null }
        }
        val decision = runtime.lastAlerts.value[AnalysisMode.M5_SCALPING].orEmpty()
        val snapshot = runtime.analysis.value[AnalysisMode.M5_SCALPING]
        println("DÉCISION M5 EN ARRIÈRE-PLAN : $decision")
        println("SNAPSHOT : état=${snapshot?.state} sens=${snapshot?.direction} score=${snapshot?.score} motifs=${snapshot?.reasons}")

        val shadow = shadowOf(manager)
        val analysisNotifications = shadow.allNotifications.filter {
            it.channelId == AppNotifications.CHANNEL_ALERTS
        }
        val eventPublished = AnalysisEvent.entries.any { it != AnalysisEvent.AUCUN && decision.startsWith(it.name) }

        assertTrue(
            "l'analyse en arrière-plan doit produire une alerte, pas un silence : $decision",
            eventPublished,
        )
        assertTrue("une alerte annoncée doit exister sur le canal analyse", analysisNotifications.isNotEmpty())
        val title = analysisNotifications.last().extras.getCharSequence("android.title").toString()
        assertTrue("le mode doit apparaître dans le titre : $title", title.contains("M5"))
    }
}
