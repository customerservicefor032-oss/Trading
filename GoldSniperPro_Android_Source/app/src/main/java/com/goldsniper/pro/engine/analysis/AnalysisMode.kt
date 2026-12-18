package com.goldsniper.pro.engine.analysis

/**
 * Les deux modes sont indépendants : chacun a ses bougies d'entrée, de confirmation et de
 * contexte, son analyseur et ses notifications. Aucun signal ne passe d'un mode à l'autre.
 */
enum class AnalysisMode(
    val label: String,
    val entryLabel: String,
    val confirmLabel: String,
    val contextLabel: String,
    val entrySeconds: Long,
    val stopsAtr: Double,
) {
    M5_SCALPING("SCALPING M5", "M5", "M15", "H1", 300L, 1.2),
    M15_SCALPING("SCALPING M15", "M15", "H1", "H4", 900L, 1.5);

    /** Durée d'une bougie du timeframe de confirmation. */
    val confirmSeconds: Long get() = if (this == M5_SCALPING) 900L else 3600L

    /** Durée d'une bougie du timeframe de contexte. */
    val contextSeconds: Long get() = if (this == M5_SCALPING) 3600L else 14400L
}
