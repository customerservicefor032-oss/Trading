package com.goldsniper.pro.notify

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.goldsniper.pro.MainActivity
import com.goldsniper.pro.R
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.domain.label
import com.goldsniper.pro.engine.SignalDirection
import com.goldsniper.pro.service.MarketWatchService
import java.util.Locale

/** Canaux, identifiants et construction des notifications. */
object AppNotifications {

    const val CHANNEL_ALERTS = "alertes_trading_v2"

    const val CHANNEL_SERVICE = "surveillance_marche"
    const val CHANNEL_SIGNALS = "signaux_trading"
    const val CHANNEL_ANALYSIS = "analyse_directionnelle"

    const val SERVICE_NOTIFICATION_ID = 1001
    private const val SIGNAL_NOTIFICATION_BASE = 2000
    /** Identifiants réservés aux tests : jamais confondus avec un vrai signal. */
    const val TEST_NOTIFICATION_BASE = 9000
    /** Identifiants des alertes d'analyse : un par mode et par sens. */
    const val ANALYSIS_NOTIFICATION_BASE = 5000

    fun ensureChannels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return

        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL_SERVICE,
                "Surveillance du marché",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "Connexion permanente aux cotations publiques Deriv"
                setShowBadge(false)
            }
        )
        // Canal NEUF (identifiant v2) : l'importance d'un canal existant ne peut pas être
        // relevée par le code une fois créé, seule l'utilisateur le peut dans Android.
        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL_ALERTS,
                "Alertes de trading (flottantes)",
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = "Bannières flottantes BUY/SELL : potentiel, confirmé, autorisé, risque refusé"
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 250, 150, 250)
                setSound(
                    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build(),
                )
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                setShowBadge(true)
            }
        )
        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL_ANALYSIS,
                "Analyse directionnelle",
                NotificationManager.IMPORTANCE_DEFAULT,
            ).apply {
                description = "Opportunités BUY/SELL potentielles ou confirmées, M5 et M15"
                setShowBadge(true)
            }
        )
        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL_SIGNALS,
                "Signaux de trading",
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = "Nouveaux signaux XAUUSD et jalons atteints"
            }
        )
    }

    fun notificationsAllowed(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
    }

    /** Identifiant stable : un même événement remplace sa notification au lieu de s'empiler. */
    fun idFor(event: TradeEvent): Int =
        SIGNAL_NOTIFICATION_BASE + (("${event.signalKey}:${event.kind}").hashCode() and 0x7FFFFFFF) % 100_000

    fun serviceNotification(context: Context, market: MarketState): Notification {
        val openApp = PendingIntent.getActivity(
            context,
            0,
            Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val stop = PendingIntent.getService(
            context,
            1,
            Intent(context, MarketWatchService::class.java).setAction(MarketWatchService.ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val quote = market.quote
        val priceText = quote?.let { "${price(it.price)} $ (${formatClock(it.epochSeconds)})" }
            ?: "aucun prix reçu"
        val connectionText = when (val connection = market.connection) {
            is com.goldsniper.pro.domain.ConnectionState.Retrying ->
                "Reconnexion dans ${connection.nextRetryInSeconds} s (tentative ${connection.attempt})"
            is com.goldsniper.pro.domain.ConnectionState.Failed ->
                "Erreur : ${connection.message}"
            else -> market.connection.label
        }
        val spread = quote?.spread?.let { " • spread ${price(it)} $" } ?: ""
        val detail = "$connectionText • $priceText$spread"
        val bigText = buildString {
            append(detail)
            append('\n')
            append("Symbole ${market.symbol?.displayName ?: "XAUUSD"} • ${market.m5.size} bougies M5, ")
            append("${market.m15.size} bougies M15")
            if (quote == null) {
                append("\nAucune cotation reçue : vérifie la connexion Internet.")
            }
        }

        return NotificationCompat.Builder(context, CHANNEL_SERVICE)
            .setSmallIcon(R.drawable.ic_stat_watch)
            .setContentTitle("Surveillance ${market.connection.label}")
            .setContentText(detail)
            .setStyle(NotificationCompat.BigTextStyle().bigText(bigText))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(openApp)
            .addAction(0, "Arrêter", stop)
            .build()
    }

    private fun tf(event: TradeEvent): String =
        if (event.timeframe.isBlank()) "" else " \u00b7 ${event.timeframe}"

    fun tradeNotification(context: Context, event: TradeEvent): Notification {
        val direction = if (event.isBuy) "BUY" else "SELL"
        val title = when (event.kind) {
            TradeEventKind.NEW_SIGNAL ->
                "Nouveau signal $direction ${event.symbol}${tf(event)}"
            TradeEventKind.ACTIVATED -> "Signal $direction activé ${event.symbol}${tf(event)}"
            TradeEventKind.TP1 -> "TP1 atteint — $direction ${event.symbol}"
            TradeEventKind.TP2 -> "TP2 atteint — $direction ${event.symbol}"
            TradeEventKind.TP3 -> "TP3 atteint — $direction ${event.symbol}"
            TradeEventKind.SL -> "Stop touché — $direction ${event.symbol}"
            TradeEventKind.EXPIRED -> "Signal expiré — $direction ${event.symbol}"
            TradeEventKind.INVALIDATED -> "Signal invalidé — $direction ${event.symbol}"
        }

        val priceLine = when (event.kind) {
            TradeEventKind.NEW_SIGNAL, TradeEventKind.ACTIVATED -> "Prix ${price(event.price)}"
            TradeEventKind.TP1 -> "TP1 ${price(event.tp1)}"
            TradeEventKind.TP2 -> "TP2 ${price(event.tp2)}"
            TradeEventKind.TP3 -> "TP3 ${price(event.tp3)}"
            TradeEventKind.SL -> "Stop ${price(event.stopLoss)}"
            else -> "Dernier prix ${price(event.price)}"
        }

        val levels = "Entrée ${price(event.entry)} • Stop ${price(event.stopLoss)}\n" +
            "TP1 ${price(event.tp1)} • TP2 ${price(event.tp2)} • TP3 ${price(event.tp3)}"
        val footer = "Qualité du setup ${event.score}/100 • Aucun ordre n'est exécuté. " +
            "Entrée et sortie restent manuelles sur MT5. Prix Deriv : peut différer de MT5."

        val openApp = PendingIntent.getActivity(
            context,
            idFor(event),
            Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        return NotificationCompat.Builder(context, CHANNEL_SIGNALS)
            .setSmallIcon(R.drawable.ic_stat_signal)
            .setContentTitle(title)
            .setContentText(priceLine)
            .setStyle(NotificationCompat.BigTextStyle().bigText("$priceLine\n$levels\n$footer"))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openApp)
            .build()
    }

    /**
     * Publie un événement, uniquement si l'utilisateur a autorisé les notifications.
     * L'autorisation est vérifiée ici même ; l'échec éventuel reste sans effet.
     */
    @SuppressLint("MissingPermission")
    fun postTradeEvent(context: Context, event: TradeEvent): Boolean {
        // Lecture vocale parallèle : ajout seul, aucun contenu de notification modifié.
        com.goldsniper.pro.voice.GoldVoiceBridge.onTradeEvent(context, event)
        if (!notificationsAllowed(context)) {
            NotificationLog.recordPost(event, success = false, error = "permission POST_NOTIFICATIONS refusée")
            return false
        }
        val error = runCatching {
            NotificationManagerCompat.from(context).notify(idFor(event), tradeNotification(context, event))
        }.exceptionOrNull()
        NotificationLog.recordPost(event, success = error == null, error = error?.message)
        return error == null
    }

    /**
     * Notification de **test** BUY ou SELL, sur le même canal que les vraies alertes.
     *
     * Elle porte explicitement « TEST » et n'est jamais enregistrée comme signal : aucun
     * journal, aucun identifiant de signal, donc aucun risque de la confondre avec une alerte
     * réelle ni de polluer le suivi.
     */
    @SuppressLint("MissingPermission")
    fun postTest(context: Context, direction: SignalDirection): Boolean {
        if (!notificationsAllowed(context)) {
            NotificationLog.recordTest(direction, success = false, error = "permission POST_NOTIFICATIONS refusée")
            return false
        }
        val error = runCatching {
            NotificationManagerCompat.from(context)
                .notify(testNotificationId(direction), testNotification(context, direction))
        }.exceptionOrNull()
        NotificationLog.recordTest(direction, success = error == null, error = error?.message)
        return error == null
    }

    /**
     * Publie une alerte d'analyse.
     *
     * Un identifiant dérivé de `mode | état | direction | bougie` donne **une notification par
     * événement et par signal** : deux signaux distincts ne se remplacent pas, et le même
     * signal ne peut pas notifier deux fois.
     */
    @SuppressLint("MissingPermission")
    fun postAnalysis(context: Context, alert: AnalysisAlert): Boolean {
        // Lecture vocale parallèle : ajout seul, aucun contenu de notification modifié.
        com.goldsniper.pro.voice.GoldVoiceBridge.onAnalysisEvent(context, alert)
        if (!alert.notify) return false
        if (!notificationsAllowed(context)) return false
        val id = analysisNotificationId(alert)
        val openApp = PendingIntent.getActivity(
            context,
            id,
            Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(context, CHANNEL_ALERTS)
            .setSmallIcon(R.drawable.ic_stat_signal)
            .setContentTitle(alert.title)
            .setContentText(alert.body.lineSequence().firstOrNull().orEmpty())
            .setStyle(NotificationCompat.BigTextStyle().bigText(alert.body))
            // Priorité haute : nécessaire aux bannières flottantes sur Android 7 et antérieur ;
            // à partir d'Android 8 c'est l'importance du canal qui décide.
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setAutoCancel(true)
            .setContentIntent(openApp)
            .build()
        return runCatching {
            NotificationManagerCompat.from(context).notify(id, notification)
        }.isSuccess
    }

    /**
     * Identifiant stable et distinct par signal. Le mode est inclus : une alerte M5 et une
     * alerte M15 ne s'écrasent jamais l'une l'autre.
     */
    fun analysisNotificationId(alert: AnalysisAlert): Int =
        ANALYSIS_NOTIFICATION_BASE + (alert.signature.hashCode() and 0x7FFFFFFF) % 1_000

    private fun priorityFor(event: AnalysisEvent): Int = when (event) {
        // Un potentiel prévient, une confirmation interpelle : même canal, priorité différente.
        AnalysisEvent.BUY_CONFIRME, AnalysisEvent.SELL_CONFIRME,
        AnalysisEvent.RISQUE_REFUSE -> NotificationCompat.PRIORITY_HIGH
        else -> NotificationCompat.PRIORITY_DEFAULT
    }

    fun testNotificationId(direction: SignalDirection): Int =
        TEST_NOTIFICATION_BASE + if (direction == SignalDirection.BUY) 1 else 2

    fun testNotification(context: Context, direction: SignalDirection): Notification {
        val label = direction.name
        val openApp = PendingIntent.getActivity(
            context,
            10,
            Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(context, CHANNEL_SIGNALS)
            .setSmallIcon(R.drawable.ic_stat_signal)
            .setContentTitle("TEST $label — aucune alerte réelle")
            .setContentText("Ceci est un test du canal d'alertes $label.")
            .setStyle(
                NotificationCompat.BigTextStyle().bigText(
                    "TEST $label\n" +
                        "Cette notification vérifie que le canal « Signaux de trading » est autorisé " +
                        "et que le téléphone affiche bien les alertes.\n" +
                        "Elle ne correspond à aucun signal : rien n'est enregistré dans le journal, " +
                        "aucun niveau n'est à recopier sur MT5."
                )
            )
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setAutoCancel(true)
            .setContentIntent(openApp)
            .build()
    }

    @SuppressLint("MissingPermission")
    fun updateServiceNotification(context: Context, market: MarketState) {
        if (!notificationsAllowed(context)) return
        runCatching {
            NotificationManagerCompat.from(context)
                .notify(SERVICE_NOTIFICATION_ID, serviceNotification(context, market))
        }
    }

    private fun price(value: Double): String = String.format(Locale.FRANCE, "%.2f", value)

    private fun formatClock(epochSeconds: Long): String =
        java.time.Instant.ofEpochSecond(epochSeconds)
            .atZone(java.time.ZoneId.systemDefault())
            .format(java.time.format.DateTimeFormatter.ofPattern("HH:mm:ss", Locale.FRANCE))
}
