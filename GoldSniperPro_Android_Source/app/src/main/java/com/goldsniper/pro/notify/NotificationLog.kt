package com.goldsniper.pro.notify

import com.goldsniper.pro.engine.SignalDirection
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Trace des notifications réellement tentées, pour l'écran Diagnostic.
 *
 * Sans cette trace, une alerte non publiée (permission refusée, canal désactivé, exception
 * du gestionnaire) était **totalement invisible** : le service appelait `postTradeEvent`,
 * ignorait le booléen de retour, et rien ne distinguait « aucun signal » de
 * « signal émis mais notification bloquée ».
 */
data class NotificationSnapshot(
    val lastSignalLabel: String? = null,
    val lastEventLabel: String? = null,
    val lastBuyNotification: String? = null,
    val lastSellNotification: String? = null,
    val lastTestLabel: String? = null,
    val lastError: String? = null,
    val droppedCount: Int = 0,
    val lastDropReason: String? = null,
) {
    val hasSentSomething: Boolean get() = lastBuyNotification != null || lastSellNotification != null
}

object NotificationLog {

    private val _state = MutableStateFlow(NotificationSnapshot())
    val state: StateFlow<NotificationSnapshot> = _state.asStateFlow()

    fun snapshot(): NotificationSnapshot = _state.value

    /** Dernier signal calculé par le moteur (même s'il n'a produit aucune alerte). */
    @Synchronized
    fun recordSignal(label: String) {
        _state.value = _state.value.copy(lastSignalLabel = label)
    }

    /** Derniers événements décidés par [TradeEventPolicy] pour ce signal. */
    @Synchronized
    fun recordEvents(labels: List<String>) {
        if (labels.isEmpty()) return
        _state.value = _state.value.copy(lastEventLabel = labels.joinToString(", "))
    }

    /** Résultat d'une publication réelle (BUY ou SELL). */
    @Synchronized
    fun recordPost(event: TradeEvent, success: Boolean, error: String?) {
        val current = _state.value
        if (!success) {
            _state.value = current.copy(lastError = error ?: "notification refusée par Android")
            return
        }
        val label = "${clock()} · ${event.kind} ${if (event.isBuy) "BUY" else "SELL"} ${event.symbol}"
        _state.value = current.copy(
            lastBuyNotification = if (event.isBuy) label else current.lastBuyNotification,
            lastSellNotification = if (event.isBuy) current.lastSellNotification else label,
        )
    }

    /** Notification de test : tracée séparément, jamais comptée comme un signal. */
    @Synchronized
    fun recordTest(direction: SignalDirection, success: Boolean, error: String?) {
        val current = _state.value
        _state.value = current.copy(
            lastTestLabel = "${clock()} · TEST ${direction.name} " + if (success) "envoyé" else "échoué",
            lastError = if (success) current.lastError else (error ?: "test refusé par Android"),
        )
    }

    /** Événement non émis : données périmées, cotation absente, permission refusée… */
    @Synchronized
    fun recordDropped(reason: String) {
        val current = _state.value
        _state.value = current.copy(droppedCount = current.droppedCount + 1, lastDropReason = reason)
    }

    @Synchronized
    fun reset() {
        _state.value = NotificationSnapshot()
    }

    private fun clock(): String = java.time.LocalTime.now()
        .format(java.time.format.DateTimeFormatter.ofPattern("HH:mm:ss"))
}
