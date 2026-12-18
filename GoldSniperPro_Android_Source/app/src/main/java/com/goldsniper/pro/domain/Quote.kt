package com.goldsniper.pro.domain

/** Dernière cotation reçue du flux. Aucune valeur n'est inventée si le flux est muet. */
data class Quote(
    val symbol: String,
    val price: Double,
    val bid: Double? = null,
    val ask: Double? = null,
    val epochSeconds: Long,
    /**
     * Heure locale de réception. L'âge se mesure à partir d'elle, jamais à partir de
     * l'horodatage serveur : un décalage de quelques secondes entre l'horloge du
     * téléphone et celle de Deriv produisait un âge négatif (-1 s constaté).
     */
    val receivedAtEpochSeconds: Long? = null,
) {
    /** Spread en unités de prix, uniquement si bid et ask sont fournis par la source. */
    val spread: Double?
        get() = if (bid != null && ask != null && ask >= bid) ask - bid else null

    /**
     * Secondes écoulées depuis la réception, jamais négatives.
     * Sans horodatage local (fixtures, rejeu), on retombe sur l'heure serveur.
     */
    fun ageSeconds(nowEpochSeconds: Long): Long =
        (nowEpochSeconds - (receivedAtEpochSeconds ?: epochSeconds)).coerceAtLeast(0)

    /** Écart entre l'horloge du serveur et celle du téléphone, positif si le téléphone retarde. */
    val clockOffsetSeconds: Long?
        get() = receivedAtEpochSeconds?.let { epochSeconds - it }
}
