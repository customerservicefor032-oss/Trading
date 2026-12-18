package com.goldsniper.pro.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.goldsniper.pro.MainActivity
import com.goldsniper.pro.R
import com.goldsniper.pro.marketdata.HistoryStore
import com.goldsniper.pro.marketdata.deriv.CfdCollectController
import com.goldsniper.pro.marketdata.deriv.OkHttpDerivCandleFetcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * Détenteur unique du contrôleur de collecte : l'écran et le service partagent le même état,
 * ce qui interdit deux collectes simultanées (mémoire et batterie).
 */
object CfdCollectHolder {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var instance: CfdCollectController? = null

    fun controller(): CfdCollectController =
        instance ?: CfdCollectController(OkHttpDerivCandleFetcher(), HistoryStore(), scope)
            .also { instance = it }
}

/**
 * Service de premier plan : la collecte survit à la fermeture de l'écran, pas à un arrêt forcé
 * par Android. Aucune reprise automatique n'est promise : la progression est seulement affichée.
 */
class CfdCollectService : Service() {

    private lateinit var controller: CfdCollectController

    override fun onCreate() {
        super.onCreate()
        controller = CfdCollectHolder.controller()
        ensureChannel()
        startForeground(NOTIFICATION_ID, buildNotification("Collecte CFD en préparation"))
        CoroutineScope(SupervisorJob() + Dispatchers.Main).launch {
            controller.snapshot.collect { state ->
                val text = buildString {
                    append("${state.symbol ?: "—"} ${state.timeframe?.name ?: ""}")
                    append(" · ${state.bars} bougies · ${state.pages} pages")
                    if (state.paused) append(" · EN PAUSE")
                    if (!state.running) append(" · terminé")
                }
                notificationManager().notify(NOTIFICATION_ID, buildNotification(text))
                if (!state.running && !state.paused) stopSelf()
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PAUSE -> controller.pause()
            ACTION_RESUME -> controller.resume()
            ACTION_CANCEL -> {
                controller.cancel()
                stopSelf()
            }
        }
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun notificationManager(): NotificationManager =
        getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    private fun ensureChannel() {
        val channel = NotificationChannel(
            CHANNEL_ID, "Collecte de données CFD", NotificationManager.IMPORTANCE_LOW,
        )
        channel.description = "Progression de la collecte des historiques CFD"
        notificationManager().createNotificationChannel(channel)
    }

    private fun buildNotification(text: String): Notification {
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        fun action(action: String, label: String): NotificationCompat.Action {
            val intent = PendingIntent.getService(
                this, action.hashCode(), Intent(this, CfdCollectService::class.java).setAction(action),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            return NotificationCompat.Action(0, label, intent)
        }
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_signal)
            .setContentTitle("GOLD SNIPER PRO — collecte CFD")
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText("$text\nSource : DERIV_API_PUBLIC"))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(open)
            .addAction(action(ACTION_PAUSE, "Pause"))
            .addAction(action(ACTION_RESUME, "Reprendre"))
            .addAction(action(ACTION_CANCEL, "Annuler"))
            .build()
    }

    companion object {
        private const val CHANNEL_ID = "collecte_cfd"
        private const val NOTIFICATION_ID = 4211
        const val ACTION_PAUSE = "com.goldsniper.pro.cfd.PAUSE"
        const val ACTION_RESUME = "com.goldsniper.pro.cfd.RESUME"
        const val ACTION_CANCEL = "com.goldsniper.pro.cfd.CANCEL"

        fun start(context: Context) {
            context.startForegroundService(Intent(context, CfdCollectService::class.java))
        }
    }
}
