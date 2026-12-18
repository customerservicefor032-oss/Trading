package com.goldsniper.pro.voice

enum class VoiceCategory { POTENTIAL, CONFIRMED, RISK, TECHNICAL }

/** Réglages vocaux. N'agit que sur la voix : jamais sur les notifications visuelles. */
data class VoiceSettings(
    val enabled: Boolean = true,
    val potential: Boolean = true,
    val confirmed: Boolean = true,
    val risk: Boolean = true,
    val technical: Boolean = true,
    val rate: Float = 1.0f,
) {
    fun allows(category: VoiceCategory): Boolean = enabled && when (category) {
        VoiceCategory.POTENTIAL -> potential
        VoiceCategory.CONFIRMED -> confirmed
        VoiceCategory.RISK -> risk
        VoiceCategory.TECHNICAL -> technical
    }

    fun withRate(value: Float): VoiceSettings = copy(rate = value.coerceIn(0.5f, 1.5f))
}

interface VoiceSettingsStore {
    fun load(): VoiceSettings
    fun save(settings: VoiceSettings)
}

class InMemoryVoiceSettingsStore(initial: VoiceSettings = VoiceSettings()) : VoiceSettingsStore {
    private var settings = initial
    override fun load() = settings
    override fun save(settings: VoiceSettings) { this.settings = settings }
}

/** Point d'accès unique, indépendant de tout état GOLD. */
object VoiceSettingsHolder {
    @Volatile
    var store: VoiceSettingsStore = InMemoryVoiceSettingsStore()

    fun settings(): VoiceSettings = store.load()

    fun update(transform: (VoiceSettings) -> VoiceSettings): VoiceSettings =
        transform(store.load()).also { store.save(it) }
}
