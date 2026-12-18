package com.goldsniper.pro.voice

import android.content.Context
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale

/**
 * Lecture vocale française des notifications GOLD.
 * Ne lit que ce que [VoiceAnnouncer] autorise : aucune notification CFD n'est transmise ici.
 */
class AndroidVoiceSpeaker(context: Context) {

    private val appContext = context.applicationContext

    private val prefs = context.getSharedPreferences("gold_voice", Context.MODE_PRIVATE)
    private val announcer = VoiceAnnouncer()
    private var tts: TextToSpeech? = null
    private var ready = false

    var enabled: Boolean
        get() = prefs.getBoolean(KEY_ENABLED, true)
        set(value) = prefs.edit().putBoolean(KEY_ENABLED, value).apply()

    var rate: Float
        get() = prefs.getFloat(KEY_RATE, 1.0f)
        set(value) {
            val clamped = value.coerceIn(0.5f, 1.5f)
            prefs.edit().putFloat(KEY_RATE, clamped).apply()
            tts?.setSpeechRate(clamped)
        }

    fun init() {
        if (tts != null) return
        tts = TextToSpeech(appContext) { status ->
            ready = status == TextToSpeech.SUCCESS
            if (ready) {
                tts?.language = Locale.FRENCH
                tts?.setSpeechRate(rate)
                tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) = Unit
                    override fun onDone(utteranceId: String?) = Unit
                    @Deprecated("Compat")
                    override fun onError(utteranceId: String?) = Unit
                })
            }
        }
    }

    /** Appelé lorsqu'une notification GOLD est produite. */
    fun onGoldNotification(
        kind: GoldVoiceKind?,
        timeframe: String,
        isTest: Boolean,
        nowMillis: Long = System.currentTimeMillis(),
    ): String? {
        val text = announcer.onSignal(kind, timeframe, isTest, nowMillis, enabled) ?: return null
        if (ready) tts?.speak(text, TextToSpeech.QUEUE_ADD, null, "gold-${nowMillis}")
        return text
    }

    /** Lecture directe, sans décision : le filtrage appartient à [GoldVoiceBridge]. */
    fun say(text: String, speechRate: Float = rate) {
        if (!enabled) return
        tts?.setSpeechRate(speechRate.coerceIn(0.5f, 1.5f))
        if (ready) tts?.speak(text, TextToSpeech.QUEUE_ADD, null, "gold-${System.nanoTime()}")
    }

    fun stop() { tts?.stop() }

    fun release() {
        tts?.stop()
        tts?.shutdown()
        tts = null
        ready = false
    }

    private companion object {
        const val KEY_ENABLED = "enabled"
        const val KEY_RATE = "rate"
    }
}
