package com.goldsniper.pro.domain

/**
 * Qualité des données reçues, du point de vue de l'utilisateur.
 *
 * Source unique : l'accueil, l'écran Signaux, l'écran Diagnostic, le moteur et les
 * notifications passent tous par [assess]. Aucun d'eux ne doit recalculer ses propres
 * seuils, sous peine de voir un écran annoncer « frais » ce qu'un autre refuse.
 */
enum class DataHealth {
    /** Cotation et bougies fraîches : le signal peut être exploité. */
    LIVE,

    /** Données présentes mais trop anciennes : rien ne doit être présenté comme exploitable. */
    STALE,

    /** Aucune donnée réelle : ni cotation, ni bougies, ou pas de connexion. */
    UNAVAILABLE,
}

/** Au-delà de cet âge, une cotation est périmée. */
const val MAX_QUOTE_AGE_SECONDS: Long = 90

/**
 * Au-delà de cet âge, la dernière bougie **clôturée** est périmée.
 *
 * L'âge se mesure depuis la clôture (`ouverture + durée`), jamais depuis l'ouverture :
 * une bougie M15 ouverte il y a 27 minutes a clôturé il y a 12 minutes et reste valable.
 * Mesurer depuis l'ouverture rendait toute série M15 perpétuellement « périmée ».
 */
const val MAX_CANDLE_AGE_SECONDS: Long = 900

const val CANDLE_M5_SECONDS: Long = 300
const val CANDLE_M15_SECONDS: Long = 900

/** Verdict et mesures qui l'ont produit, pour que les textes ne puissent pas diverger. */
data class HealthReport(
    val health: DataHealth,
    val quoteAgeSeconds: Long?,
    val m5AgeSeconds: Long?,
    val m15AgeSeconds: Long?,
    val reasons: List<String>,
)

/**
 * Verdict complet sur la fraîcheur des données.
 *
 * - cotation : âge mesuré depuis la **réception locale**, donc insensible au décalage
 *   entre l'horloge du téléphone et celle du serveur ;
 * - bougies : âge mesuré depuis la **clôture**, pour M5 comme pour M15.
 */
fun MarketState.assess(
    nowEpochSeconds: Long,
    maxQuoteAgeSeconds: Long = MAX_QUOTE_AGE_SECONDS,
    maxCandleAgeSeconds: Long = MAX_CANDLE_AGE_SECONDS,
): HealthReport {
    val currentQuote = quote
    val quoteAge = currentQuote?.ageSeconds(nowEpochSeconds)
    val m5Age = m5AgeSeconds(nowEpochSeconds)
    val m15Age = m15AgeSeconds(nowEpochSeconds)
    val connected = connection is ConnectionState.Connected

    val reasons = buildList {
        if (!connected) add("Flux Deriv non connecté.")
        if (currentQuote == null) {
            add("Aucune cotation reçue.")
        } else if (quoteAge != null && quoteAge > maxQuoteAgeSeconds) {
            add("Cotation reçue il y a $quoteAge s (seuil $maxQuoteAgeSeconds s).")
        }
        if (m5.isEmpty()) {
            add("Aucune bougie M5 clôturée.")
        } else if (m5Age != null && m5Age > maxCandleAgeSeconds) {
            add("Bougies M5 : dernière clôture il y a ${formatAge(m5Age)} (seuil ${formatAge(maxCandleAgeSeconds)}).")
        }
        if (m15.isEmpty()) {
            add("Aucune bougie M15 clôturée.")
        } else if (m15Age != null && m15Age > maxCandleAgeSeconds) {
            add("Bougies M15 : dernière clôture il y a ${formatAge(m15Age)} (seuil ${formatAge(maxCandleAgeSeconds)}).")
        }
    }

    val health = when {
        !connected || currentQuote == null || m5.isEmpty() || m15.isEmpty() -> DataHealth.UNAVAILABLE
        reasons.isNotEmpty() -> DataHealth.STALE
        else -> DataHealth.LIVE
    }
    return HealthReport(health, quoteAge, m5Age, m15Age, reasons)
}

fun MarketState.health(
    nowEpochSeconds: Long,
    maxQuoteAgeSeconds: Long = MAX_QUOTE_AGE_SECONDS,
    maxCandleAgeSeconds: Long = MAX_CANDLE_AGE_SECONDS,
): DataHealth = assess(nowEpochSeconds, maxQuoteAgeSeconds, maxCandleAgeSeconds).health

/** Âge de la dernière cotation, null si aucune cotation n'a jamais été reçue. */
fun MarketState.quoteAgeSeconds(nowEpochSeconds: Long): Long? =
    quote?.ageSeconds(nowEpochSeconds)

/** Âge de la dernière bougie M5 clôturée (depuis sa clôture), null si aucune bougie. */
fun MarketState.m5AgeSeconds(nowEpochSeconds: Long): Long? =
    m5.lastOrNull()?.ageSeconds(nowEpochSeconds, CANDLE_M5_SECONDS)

/** Âge de la dernière bougie M15 clôturée (depuis sa clôture), null si aucune bougie. */
fun MarketState.m15AgeSeconds(nowEpochSeconds: Long): Long? =
    m15.lastOrNull()?.ageSeconds(nowEpochSeconds, CANDLE_M15_SECONDS)

/** Secondes écoulées depuis la clôture d'une bougie, jamais négatives. */
fun Candle.ageSeconds(nowEpochSeconds: Long, granularitySeconds: Long): Long =
    (nowEpochSeconds - (epochSeconds + granularitySeconds)).coerceAtLeast(0)

/** Durée lisible : secondes sous la minute, minutes au-delà. */
fun formatAge(seconds: Long): String =
    if (seconds < 60) "$seconds s" else "${seconds / 60} min"
