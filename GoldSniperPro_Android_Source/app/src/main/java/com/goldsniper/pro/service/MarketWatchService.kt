package com.goldsniper.pro.service

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.domain.label
import com.goldsniper.pro.notify.AppNotifications
import com.goldsniper.pro.notify.NotificationLog
import com.goldsniper.pro.notify.SignalPipelineKey
import com.goldsniper.pro.notify.TradeEventPolicy
import com.goldsniper.pro.runtime.MarketWatchRuntime
import com.goldsniper.pro.runtime.WatchCaller
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

/**
 * Service de premier plan qui garde la connexion Deriv ouverte quand l'application
 * n'est plus visible.
 *
 * Type déclaré : `specialUse` (sous-type `market_data_streaming`). Aucun autre type ne
 * correspond à un flux de cotations continu : `dataSync` est plafonné à 6 h par 24 h sur
 * Android 15 et vise des transferts finis, `remoteMessaging` est réservé à la messagerie
 * entre appareils. Ce choix impose une justification dans la Play Console.
 *
 * Le service n'est démarré que par une action explicite de l'utilisateur, ne duplique
 * jamais la connexion (le runtime compte les demandeurs) et n'envoie aucun ordre.
 */
class MarketWatchService : Service() {

    private val runtime by lazy { MarketWatchRuntime.get(applicationContext) }
    private val statusStore by lazy { ServiceStatusStore(PrefsServiceStatusStorage(applicationContext)) }
    private var scope: CoroutineScope? = null
    private val policy = TradeEventPolicy()
    private var watching = false

    override fun onCreate() {
        super.onCreate()
        AppNotifications.ensureChannels(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            statusStore.markUserStopped(System.currentTimeMillis() / 1000)
            stopWatching()
            return START_NOT_STICKY
        }
        startWatching()
        return START_STICKY
    }

    private fun startWatching() {
        if (watching) {
            // Second démarrage : on rafraîchit la notification, sans créer d'autre connexion.
            AppNotifications.updateServiceNotification(this, runtime.marketState.value)
            return
        }
        watching = true
        runtime.setServiceRunning(true)
        runtime.acquire(WatchCaller.SERVICE)
        statusStore.markStarted(System.currentTimeMillis() / 1000)

        val notification = AppNotifications.serviceNotification(this, runtime.marketState.value)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                ServiceCompat.startForeground(
                    this,
                    AppNotifications.SERVICE_NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
                )
            } else {
                startForeground(AppNotifications.SERVICE_NOTIFICATION_ID, notification)
            }
        } catch (blocked: Exception) {
            // Android refuse parfois le premier plan (restriction constructeur, quota).
            // Mieux vaut arrêter proprement que laisser un service invisible tourner.
            watching = false
            runtime.setServiceRunning(false)
            runtime.release(WatchCaller.SERVICE)
            stopSelf()
            return
        }

        // Reprend là où le journal s'est arrêté : rien n'est renotifié après un redémarrage.
        val signal = runtime.currentSignal()
        val status = runtime.persistedStatus()
        if (signal != null && status != null) {
            policy.seed(SignalPipelineKey.of(signal), status)
        }

        val jobScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        scope = jobScope
        jobScope.launch {
            runtime.marketState.collect { market -> updateStatusNotification(market) }
        }
        jobScope.launch {
            combine(runtime.signalState, runtime.marketState) { signalState, market -> signalState to market }
                .collect { (signalState, market) ->
                    val now = System.currentTimeMillis() / 1000
                    val events = policy.events(
                        signal = signalState.signal,
                        progress = signalState.progress,
                        market = market,
                        nowEpochSeconds = now,
                    )
                    val signal = signalState.signal
                    if (signal != null) {
                        NotificationLog.recordSignal(
                            "${signal.direction.name} ${signal.symbol} · bougie " +
                                "${signal.triggerCandleEpochSeconds} · score ${signal.score.total}/100"
                        )
                    }
                    if (events.isEmpty()) {
                        policy.lastSkipReason?.let { reason ->
                            // « aucun signal suivi » n'est pas une alerte perdue : c'est le
                            // moteur qui n'a rien produit, et cela se lit dans l'histogramme
                            // des motifs de refus.
                            if (reason != "événement déjà notifié" && reason != "aucun signal suivi") {
                                NotificationLog.recordDropped(reason)
                            }
                        }
                    } else {
                        NotificationLog.recordEvents(events.map { "${it.kind} ${if (it.isBuy) "BUY" else "SELL"}" })
                        events.forEach { event -> AppNotifications.postTradeEvent(this@MarketWatchService, event) }
                    }
                }
        }
    }

    private var lastStatusKey: String? = null

    private fun updateStatusNotification(market: MarketState) {
        // Évite une écriture par tick : on ne rafraîchit que si l'état ou la minute change.
        val key = "${market.connection.label}|${market.lastQuoteEpochSeconds?.div(10)}|${market.quote?.price}"
        if (key == lastStatusKey) return
        lastStatusKey = key
        statusStore.heartbeat(System.currentTimeMillis() / 1000)
        AppNotifications.updateServiceNotification(this, market)
    }

    private fun stopWatching() {
        val wasWatching = watching
        watching = false
        scope?.cancel()
        scope = null
        if (wasWatching) {
            runtime.setServiceRunning(false)
            runtime.release(WatchCaller.SERVICE)
        }
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        scope?.cancel()
        scope = null
        if (watching) {
            watching = false
            runtime.setServiceRunning(false)
            runtime.release(WatchCaller.SERVICE)
        }
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val ACTION_START = "com.goldsniper.pro.action.START_WATCH"
        const val ACTION_STOP = "com.goldsniper.pro.action.STOP_WATCH"

        /** Démarrage explicite depuis l'interface (application au premier plan). */
        fun start(context: Context) {
            val intent = Intent(context, MarketWatchService::class.java).setAction(ACTION_START)
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            val intent = Intent(context, MarketWatchService::class.java).setAction(ACTION_STOP)
            runCatching { context.startService(intent) }
        }
    }
}
