package com.goldsniper.pro.voice

/**
 * Décide ce qui doit être prononcé. Aucune répétition pour un même signal, aucune annonce
 * d'absence de signal. Pur et testable : aucune dépendance Android.
 */
class VoiceAnnouncer(private val cooldownMillis: Long = DEFAULT_COOLDOWN) {

    private val lastSpokenAt = mutableMapOf<String, Long>()
    private var lastKey: String? = null

    /** Retourne la phrase à prononcer, ou null si rien ne doit être dit. */
    fun onSignal(
        kind: GoldVoiceKind?,
        timeframe: String,
        isTest: Boolean,
        nowMillis: Long,
        enabled: Boolean = true,
    ): String? {
        if (!enabled || kind == null) return null
        val key = "$kind|$timeframe|$isTest"
        val previous = lastSpokenAt[key]
        if (previous != null && nowMillis - previous < cooldownMillis) return null
        if (key == lastKey && previous != null && nowMillis - previous < cooldownMillis) return null
        lastSpokenAt[key] = nowMillis
        lastKey = key
        return GoldVoiceScript.sentence(kind, timeframe, isTest)
    }

    fun reset() {
        lastSpokenAt.clear()
        lastKey = null
    }

    companion object { const val DEFAULT_COOLDOWN = 90_000L }
}
