package com.goldsniper.pro.domain.cfd

/** Barre d'un indice CFD. Aucune dépendance au moteur GOLD. */
data class CfdBar(
    val epochSeconds: Long,
    val open: Double,
    val high: Double,
    val low: Double,
    val close: Double,
)

/**
 * Familles d'indices. Elles n'ont pas le même comportement statistique, donc pas les mêmes
 * paramètres : Volatility = volatilité constante, Boom/Crash = spikes asymétriques,
 * Step = paliers. La séparation est structurelle, pas documentaire.
 */
enum class CfdFamily { VOLATILITY, BOOM_CRASH, STEP }

enum class StructureBias { UP, DOWN, RANGE }

val CfdFamily.isBoomFamily: Boolean get() = this == CfdFamily.BOOM_CRASH
