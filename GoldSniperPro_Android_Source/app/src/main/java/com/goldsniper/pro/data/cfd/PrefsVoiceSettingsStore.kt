package com.goldsniper.pro.data.cfd

import android.content.Context
import com.goldsniper.pro.voice.VoiceSettings
import com.goldsniper.pro.voice.VoiceSettingsStore

/** Reglages vocaux persistants, independants de toute base GOLD. */
class PrefsVoiceSettingsStore(context: Context) : VoiceSettingsStore {

    private val prefs = context.getSharedPreferences("gold_voice_settings", Context.MODE_PRIVATE)

    override fun load(): VoiceSettings = VoiceSettings(
        enabled = prefs.getBoolean("enabled", true),
        potential = prefs.getBoolean("potential", true),
        confirmed = prefs.getBoolean("confirmed", true),
        risk = prefs.getBoolean("risk", true),
        technical = prefs.getBoolean("technical", true),
        rate = prefs.getFloat("rate", 1.0f),
    )

    override fun save(settings: VoiceSettings) {
        prefs.edit()
            .putBoolean("enabled", settings.enabled)
            .putBoolean("potential", settings.potential)
            .putBoolean("confirmed", settings.confirmed)
            .putBoolean("risk", settings.risk)
            .putBoolean("technical", settings.technical)
            .putFloat("rate", settings.rate)
            .apply()
    }
}
