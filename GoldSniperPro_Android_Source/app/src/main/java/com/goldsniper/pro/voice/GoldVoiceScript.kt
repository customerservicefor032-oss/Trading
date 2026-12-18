package com.goldsniper.pro.voice

enum class GoldVoiceKind { POTENTIAL_BUY, POTENTIAL_SELL, CONFIRMED_BUY, CONFIRMED_SELL }

/**
 * Textes vocaux des notifications GOLD. Aucune règle de signal ici : ce module ne fait que
 * traduire une notification déjà produite en une phrase française.
 */
object GoldVoiceScript {

    fun sentence(kind: GoldVoiceKind, timeframe: String? = null, isTest: Boolean = false): String {
        val on = if (timeframe.isNullOrBlank()) "GOLD" else "GOLD $timeframe"
        val prefix = if (isTest) "Alerte de test. " else ""
        return prefix + when (kind) {
            GoldVoiceKind.POTENTIAL_BUY ->
                "Attention ! BUY potentiel non confirmé sur $on. Attendez la confirmation."
            GoldVoiceKind.POTENTIAL_SELL ->
                "Attention ! SELL potentiel non confirmé sur $on. Attendez la confirmation."
            GoldVoiceKind.CONFIRMED_BUY ->
                "BUY confirmé sur $on. Vérifiez les conditions de risque avant toute entrée."
            GoldVoiceKind.CONFIRMED_SELL ->
                "SELL confirmé sur $on. Vérifiez les conditions de risque avant toute entrée."
        }
    }
}
