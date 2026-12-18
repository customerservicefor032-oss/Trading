package com.goldsniper.pro.domain.journal

/**
 * Cycle de vie d'un signal enregistré.
 *
 * TP1 et TP2 ne sont pas des fins de vie : le signal continue jusqu'à TP3, SL,
 * expiration ou invalidation.
 */
enum class SignalStatus {
    PENDING,
    ACTIVE,
    TP1,
    TP2,
    TP3,
    SL,
    EXPIRED,
    INVALIDATED,
    ;

    val isOpen: Boolean
        get() = this == PENDING || this == ACTIVE || this == TP1 || this == TP2

    val isClosed: Boolean get() = !isOpen

    /** Libellé français affiché dans le journal. */
    val label: String
        get() = when (this) {
            PENDING -> "En attente"
            ACTIVE -> "En cours"
            TP1 -> "TP1 atteint"
            TP2 -> "TP2 atteint"
            TP3 -> "TP3 atteint"
            SL -> "Stop touché"
            EXPIRED -> "Expiré"
            INVALIDATED -> "Invalidé"
        }

    companion object {
        fun fromStorage(value: String): SignalStatus =
            entries.firstOrNull { it.name == value } ?: PENDING
    }
}
