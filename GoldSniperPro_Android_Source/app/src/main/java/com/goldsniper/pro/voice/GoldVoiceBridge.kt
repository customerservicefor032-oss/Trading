package com.goldsniper.pro.voice

import android.content.Context
import com.goldsniper.pro.notify.AnalysisAlert
import com.goldsniper.pro.notify.AnalysisEvent
import com.goldsniper.pro.notify.TradeEvent
import com.goldsniper.pro.notify.TradeEventKind

/**
 * Branchement vocal des notifications GOLD. Lecture seule : n'altère ni le contenu, ni le canal,
 * ni la vibration, ni la priorité des notifications existantes. Toute erreur est avalée : si le
 * TTS échoue, la notification visuelle a déjà été affichée et continue de fonctionner.
 *
 * Aucune notification CFD n'est transmise ici : ce pont n'est appelé que par `notify/`.
 */
object GoldVoiceBridge {

    private var speaker: AndroidVoiceSpeaker? = null

    @Synchronized
    fun speaker(context: Context): AndroidVoiceSpeaker =
        speaker ?: AndroidVoiceSpeaker(context.applicationContext).also {
            it.init()
            speaker = it
        }

    fun kindFor(event: AnalysisEvent): GoldVoiceKind? = when (event) {
        AnalysisEvent.BUY_POTENTIEL -> GoldVoiceKind.POTENTIAL_BUY
        AnalysisEvent.SELL_POTENTIEL -> GoldVoiceKind.POTENTIAL_SELL
        AnalysisEvent.BUY_CONFIRME, AnalysisEvent.BUY_AUTORISE -> GoldVoiceKind.CONFIRMED_BUY
        AnalysisEvent.SELL_CONFIRME, AnalysisEvent.SELL_AUTORISE -> GoldVoiceKind.CONFIRMED_SELL
        else -> null
    }

    /** Phrase pour une alerte d'analyse (potentiel, confirmé, risque refusé, invalidation). */
    fun phraseFor(alert: AnalysisAlert): String? = when (alert.event) {
        AnalysisEvent.RISQUE_REFUSE -> "Attention ! Risque refusé par le système de protection."
        AnalysisEvent.INVALIDATION -> "Signal GOLD invalidé. N'entrez pas."
        AnalysisEvent.AUCUN -> null
        else -> kindFor(alert.event)?.let { GoldVoiceScript.sentence(it) }
    }

    /** Phrase pour un événement de trade (jalons SL/TP, expiration, activation). */
    fun categoryFor(event: AnalysisEvent): VoiceCategory = when (event) {
        AnalysisEvent.BUY_POTENTIEL, AnalysisEvent.SELL_POTENTIEL -> VoiceCategory.POTENTIAL
        AnalysisEvent.BUY_CONFIRME, AnalysisEvent.SELL_CONFIRME,
        AnalysisEvent.BUY_AUTORISE, AnalysisEvent.SELL_AUTORISE -> VoiceCategory.CONFIRMED
        AnalysisEvent.RISQUE_REFUSE -> VoiceCategory.RISK
        AnalysisEvent.INVALIDATION, AnalysisEvent.AUCUN -> VoiceCategory.TECHNICAL
    }

    fun categoryFor(kind: TradeEventKind): VoiceCategory = when (kind) {
        TradeEventKind.NEW_SIGNAL, TradeEventKind.ACTIVATED -> VoiceCategory.CONFIRMED
        TradeEventKind.SL, TradeEventKind.EXPIRED, TradeEventKind.INVALIDATED -> VoiceCategory.RISK
        TradeEventKind.TP1, TradeEventKind.TP2, TradeEventKind.TP3 -> VoiceCategory.TECHNICAL
    }

    fun phraseFor(kind: TradeEventKind): String? = when (kind) {
        TradeEventKind.NEW_SIGNAL -> "Nouveau signal GOLD. Vérifiez les conditions de risque."
        TradeEventKind.ACTIVATED -> "Signal GOLD activé."
        TradeEventKind.TP1 -> "Premier objectif atteint sur GOLD."
        TradeEventKind.TP2 -> "Deuxième objectif atteint sur GOLD."
        TradeEventKind.TP3 -> "Troisième objectif atteint sur GOLD."
        TradeEventKind.SL -> "Stop loss atteint sur GOLD."
        TradeEventKind.EXPIRED -> "Signal GOLD expiré."
        TradeEventKind.INVALIDATED -> "Signal GOLD invalidé."
    }

    fun onAnalysisEvent(context: Context, alert: AnalysisAlert) {
        runCatching {
            val text = phraseFor(alert) ?: return
            speak(context, text, alert.signature, categoryFor(alert.event))
        }
    }

    fun onTradeEvent(context: Context, event: TradeEvent) {
        runCatching {
            val text = phraseFor(event.kind) ?: return
            speak(context, text, "trade|${event.kind}", categoryFor(event.kind))
        }
    }

    /** Test vocal déclenché par l'utilisateur. */
    fun testVoice(context: Context) {
        runCatching {
            speaker(context).enabled = true
            speak(context, "Test de la voix GOLD SNIPER PRO. Ceci n'est pas un signal de trading.",
                "test-${System.currentTimeMillis()}", VoiceCategory.TECHNICAL, bypassSettings = true)
        }
    }

    private fun speak(
        context: Context,
        text: String,
        id: String,
        category: VoiceCategory,
        bypassSettings: Boolean = false,
    ) {
        val settings = VoiceSettingsHolder.settings()
        if (!bypassSettings && !settings.allows(category)) return
        val sp = speaker(context)
        if (!bypassSettings && !sp.enabled) return
        val now = System.currentTimeMillis()
        if (!AntiRepeat.shouldSpeak(id, now)) return
        sp.say(text, settings.rate)
    }

    /** Anti-répétition vocale uniquement : les notifications visuelles ne sont jamais filtrées. */
    object AntiRepeat {
        private const val WINDOW_MS = 90_000L
        private val last = mutableMapOf<String, Long>()

        @Synchronized
        fun shouldSpeak(id: String, now: Long): Boolean {
            val previous = last[id]
            if (previous != null && now - previous < WINDOW_MS) return false
            last[id] = now
            return true
        }

        @Synchronized
        fun reset() = last.clear()
    }
}
