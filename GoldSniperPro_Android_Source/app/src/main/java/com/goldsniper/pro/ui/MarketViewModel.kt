package com.goldsniper.pro.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.runtime.MarketWatchRuntime
import com.goldsniper.pro.runtime.WatchCaller
import com.goldsniper.pro.service.MarketWatchService
import kotlinx.coroutines.flow.StateFlow

/**
 * Vue sur le runtime partagé : le ViewModel ne possède plus la connexion, sinon
 * le service et l'écran ouvriraient chacun leur WebSocket.
 */
class MarketViewModel(application: Application) : AndroidViewModel(application) {

    private val runtime = MarketWatchRuntime.get(application)

    val state: StateFlow<MarketState> = runtime.marketState
    val signalState: StateFlow<SignalUiState> = runtime.signalState
    val serviceRunning: StateFlow<Boolean> = runtime.serviceRunning

    /** Écran visible : demande la surveillance. */
    fun onScreenVisible() = runtime.acquire(WatchCaller.SCREEN)

    /** Écran masqué : relâche la demande ; le service, s'il tourne, garde le flux ouvert. */
    fun onScreenHidden() = runtime.release(WatchCaller.SCREEN)

    fun startService() = MarketWatchService.start(getApplication())

    fun stopService() = MarketWatchService.stop(getApplication())

    override fun onCleared() {
        runtime.release(WatchCaller.SCREEN)
    }
}
