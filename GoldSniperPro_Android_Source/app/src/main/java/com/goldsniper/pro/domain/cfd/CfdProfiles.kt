package com.goldsniper.pro.domain.cfd

/**
 * Profil d'analyse d'une famille d'indices. **Tous les paramètres sont nullables et vides par
 * défaut** : un profil non calibré ne peut pas être activé. Aucun seuil GOLD n'est repris.
 */
data class CfdProfile(
    val family: CfdFamily,
    val rsiPeriod: Int? = null,
    val rsiOverbought: Double? = null,
    val rsiOversold: Double? = null,
    val adxTrendThreshold: Double? = null,
    val atrStopMultiplier: Double? = null,
    val riskRewardRatio: Double? = null,
    val structureLookback: Int? = null,
    val calibratedAtEpochSeconds: Long? = null,
    val calibrationSampleSize: Int? = null,
) {
    fun missingParameters(): List<String> = buildList {
        if (rsiPeriod == null) add("rsiPeriod")
        if (rsiOverbought == null) add("rsiOverbought")
        if (rsiOversold == null) add("rsiOversold")
        if (adxTrendThreshold == null) add("adxTrendThreshold")
        if (atrStopMultiplier == null) add("atrStopMultiplier")
        if (riskRewardRatio == null) add("riskRewardRatio")
        if (structureLookback == null) add("structureLookback")
    }

    fun blockers(): List<String> = buildList {
        missingParameters().forEach { add("paramètre non calibré : $it") }
        if (calibratedAtEpochSeconds == null) add("profil non calibré sur données réelles")
        if ((calibrationSampleSize ?: 0) < MIN_CALIBRATION_BARS)
            add("échantillon de calibration insuffisant (< $MIN_CALIBRATION_BARS barres)")
    }

    /** Un profil ne s'active jamais par déclaration : il doit être complet et calibré. */
    val enabled: Boolean get() = blockers().isEmpty()

    companion object {
        const val MIN_CALIBRATION_BARS = 2_000
    }
}

object CfdProfileDefaults {
    val families: List<CfdFamily> = CfdFamily.values().toList()

    /** Profil vide pour chaque famille : aucun chiffre importé de GOLD, aucune activation. */
    fun forFamily(family: CfdFamily): CfdProfile = CfdProfile(family = family)

    fun all(): List<CfdProfile> = families.map { forFamily(it) }
}
