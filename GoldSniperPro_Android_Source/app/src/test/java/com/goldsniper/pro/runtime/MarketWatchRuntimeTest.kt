package com.goldsniper.pro.runtime

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.goldsniper.pro.data.deriv.DerivConfig
import com.goldsniper.pro.data.repo.FakeNetwork
import com.goldsniper.pro.data.repo.MarketRepository
import com.goldsniper.pro.data.repo.ScriptedDerivTransport
import com.goldsniper.pro.domain.ConnectionState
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
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Une seule connexion Deriv pour tout le processus, quel que soit le nombre de
 * demandeurs (écran, service, les deux).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MarketWatchRuntimeTest {

    private lateinit var context: Context
    private lateinit var scope: CoroutineScope
    private lateinit var transport: ScriptedDerivTransport
    private lateinit var repository: MarketRepository
    private lateinit var runtime: MarketWatchRuntime

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        transport = ScriptedDerivTransport()
        repository = MarketRepository(
            config = DerivConfig("wss://example.test/ws", "12345"),
            network = FakeNetwork(),
            transportFactory = { transport },
            scope = scope,
        )
        runtime = MarketWatchRuntime.installForTest(context, repository, scope)
    }

    @After
    fun tearDown() {
        runtime.release(WatchCaller.SCREEN)
        runtime.release(WatchCaller.SERVICE)
        repository.stop()
        scope.cancel()
        MarketWatchRuntime.resetForTest()
    }

    @Test
    fun screenAndServiceShareOneConnection() = runBlocking {
        runtime.acquire(WatchCaller.SCREEN)
        withTimeout(5_000) { repository.state.first { it.hasLiveData } }

        runtime.acquire(WatchCaller.SERVICE)
        withTimeout(5_000) { repository.state.first { it.hasLiveData } }

        assertEquals("Un seul WebSocket malgré deux demandeurs", 1, transport.opens)
        assertTrue(runtime.isWatching)
    }

    @Test
    fun connectionStaysOpenWhileTheServiceWatches() = runBlocking {
        runtime.acquire(WatchCaller.SCREEN)
        runtime.acquire(WatchCaller.SERVICE)
        withTimeout(5_000) { repository.state.first { it.hasLiveData } }

        runtime.release(WatchCaller.SCREEN)
        assertTrue("Le service garde la surveillance", runtime.isWatching)
        assertTrue(repository.state.value.hasLiveData)

        runtime.release(WatchCaller.SERVICE)
        assertFalse(runtime.isWatching)
        assertEquals(ConnectionState.Idle, repository.state.value.connection)
    }

    @Test
    fun releasingAnInactiveCallerChangesNothing() {
        runtime.release(WatchCaller.SERVICE)
        assertFalse(runtime.isWatching)

        runtime.acquire(WatchCaller.SERVICE)
        runtime.release(WatchCaller.SERVICE)
        runtime.release(WatchCaller.SERVICE)
        assertFalse("Un relâchement en trop ne laisse pas le compteur négatif", runtime.isWatching)
    }

    @Test
    fun reconnectsAfterAConnectionLoss() = runBlocking {
        val localScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        // La première ouverture échoue : le dépôt doit réessayer et rétablir le flux.
        val localTransport = ScriptedDerivTransport(failFirstOpens = 1)
        val localRepo = MarketRepository(
            config = DerivConfig("wss://example.test/ws", "12345"),
            network = FakeNetwork(),
            transportFactory = { localTransport },
            scope = localScope,
        )
        val localRuntime = MarketWatchRuntime.installForTest(context, localRepo, localScope)
        try {
            localRuntime.acquire(WatchCaller.SERVICE)

            withTimeout(5_000) {
                localRepo.state.first { it.connection is ConnectionState.Retrying }
            }
            withTimeout(15_000) { localRepo.state.first { it.hasLiveData } }

            assertTrue(
                "Une nouvelle connexion doit être ouverte après l'échec",
                localTransport.opens >= 2,
            )
            assertTrue(localRepo.state.value.hasLiveData)
        } finally {
            localRuntime.release(WatchCaller.SERVICE)
            localScope.cancel()
        }
    }
}
