package com.goldsniper.pro.service

import android.app.Application
import android.app.NotificationManager
import android.content.Intent
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import com.goldsniper.pro.data.deriv.DerivConfig
import com.goldsniper.pro.data.repo.FakeNetwork
import com.goldsniper.pro.data.repo.MarketRepository
import com.goldsniper.pro.data.repo.ScriptedDerivTransport
import com.goldsniper.pro.notify.AppNotifications
import com.goldsniper.pro.runtime.MarketWatchRuntime
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * Cycle de vie du service de premier plan : démarrage explicite, notification
 * permanente, absence de doublon, arrêt propre.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MarketWatchServiceTest {

    private lateinit var context: Application
    private lateinit var scope: CoroutineScope
    private lateinit var transport: ScriptedDerivTransport
    private lateinit var runtime: MarketWatchRuntime

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        shadowOf(context).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        transport = ScriptedDerivTransport()
        val repository = MarketRepository(
            config = DerivConfig("wss://example.test/ws", "12345"),
            network = FakeNetwork(),
            transportFactory = { transport },
            scope = scope,
        )
        runtime = MarketWatchRuntime.installForTest(context, repository, scope)
    }

    @After
    fun tearDown() {
        runtime.release(com.goldsniper.pro.runtime.WatchCaller.SERVICE)
        runtime.release(com.goldsniper.pro.runtime.WatchCaller.SCREEN)
        scope.cancel()
        MarketWatchRuntime.resetForTest()
    }

    private fun startIntent() =
        Intent(context, MarketWatchService::class.java).setAction(MarketWatchService.ACTION_START)

    private fun notifications() =
        shadowOf(context.getSystemService(NotificationManager::class.java))

    @Test
    fun startShowsThePersistentNotificationAndWatches() {
        val controller = Robolectric.buildService(MarketWatchService::class.java, startIntent())
        controller.create()
        controller.startCommand(0, 1)
        shadowOf(Looper.getMainLooper()).idle()

        assertTrue("Le service doit être marqué actif", runtime.serviceRunning.value)
        assertNotNull(
            "La notification permanente doit être publiée",
            notifications().getNotification(AppNotifications.SERVICE_NOTIFICATION_ID),
        )
    }

    @Test
    fun aSecondStartDoesNotCreateAnotherServiceOrNotification() = runBlocking {
        val controller = Robolectric.buildService(MarketWatchService::class.java, startIntent())
        controller.create()
        controller.startCommand(0, 1)
        withTimeout(5_000) { runtime.marketState.first { it.hasLiveData } }
        shadowOf(Looper.getMainLooper()).idle()
        controller.startCommand(0, 2)
        shadowOf(Looper.getMainLooper()).idle()

        assertEquals("Une seule notification permanente", 1, notifications().allNotifications.size)
        assertEquals("Une seule connexion Deriv", 1, transport.opens)
        assertTrue(runtime.serviceRunning.value)
    }

    @Test
    fun stopActionReleasesTheWatch() {
        val controller = Robolectric.buildService(MarketWatchService::class.java, startIntent())
        controller.create()
        controller.startCommand(0, 1)
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(runtime.serviceRunning.value)

        controller.get().onStartCommand(
            Intent(context, MarketWatchService::class.java).setAction(MarketWatchService.ACTION_STOP),
            0,
            2,
        )

        assertFalse("Le service doit relâcher la surveillance", runtime.serviceRunning.value)
        assertFalse(runtime.isWatching)
    }

    @Test
    fun stoppingAnAlreadyStoppedServiceIsHarmless() {
        val controller = Robolectric.buildService(MarketWatchService::class.java, startIntent())
        controller.create()
        val stop = Intent(context, MarketWatchService::class.java).setAction(MarketWatchService.ACTION_STOP)

        controller.get().onStartCommand(stop, 0, 1)
        controller.get().onStartCommand(stop, 0, 2)

        assertFalse(runtime.serviceRunning.value)
        assertFalse(runtime.isWatching)
    }

    @Test
    fun startAndStopAreRecordedInTheServiceStatus() {
        val controller = Robolectric.buildService(MarketWatchService::class.java, startIntent())
        controller.create()
        controller.startCommand(0, 1)
        shadowOf(Looper.getMainLooper()).idle()

        val store = ServiceStatusStore(PrefsServiceStatusStorage(context))
        val afterStart = store.diagnose(System.currentTimeMillis() / 1000, running = true)
        assertTrue("Le démarrage doit être compté", afterStart.snapshot.starts >= 1)
        assertNotNull("Un battement doit être écrit", afterStart.snapshot.lastHeartbeat)

        controller.get().onStartCommand(
            Intent(context, MarketWatchService::class.java).setAction(MarketWatchService.ACTION_STOP),
            0,
            2,
        )

        val afterStop = store.diagnose(System.currentTimeMillis() / 1000, running = false)
        assertEquals(ServiceVerdict.STOPPED_BY_USER, afterStop.verdict)
    }

    @Test
    fun destroyingTheServiceReleasesTheWatch() {
        val controller = Robolectric.buildService(MarketWatchService::class.java, startIntent())
        controller.create()
        controller.startCommand(0, 1)
        assertTrue(runtime.serviceRunning.value)

        controller.destroy()

        assertFalse("Aucune surveillance fantôme après destruction", runtime.isWatching)
    }
}
