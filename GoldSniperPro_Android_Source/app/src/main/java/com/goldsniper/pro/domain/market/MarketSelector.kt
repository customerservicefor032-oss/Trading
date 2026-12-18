package com.goldsniper.pro.domain.market

import java.time.DayOfWeek
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime

/** Instrument retenu par la sélection automatique. */
enum class MarketKind { GOLD, VOLATILITY, NONE }

/**
 * État d'un instrument tel que fourni par la couche réseau. Aucune de ces valeurs n'est devinée :
 * elles viennent de `exchange_is_open`, du dernier tick reçu et de son horodatage.
 */
data class InstrumentState(
    val symbol: String,
    val label: String,
    val exchangeOpen: Boolean,
    val lastTickEpochSeconds: Long?,
    val connected: Boolean,
)

/** Résultat de la sélection, toujours explicable : `reason` est affiché à l'utilisateur. */
data class MarketSelection(
    val kind: MarketKind,
    val symbol: String?,
    val label: String,
    val reason: String,
    val localTime: String,
) {
    val unavailable: Boolean get() = kind == MarketKind.NONE
}

/**
 * Sélection automatique GOLD en semaine / Volatility le week-end.
 *
 * Règles, dans l'ordre :
 *  1. heure locale **Africa/Antananarivo (UTC+3)**, jamais l'heure du téléphone ;
 *  2. lundi→vendredi : GOLD si ouvert, connecté et cotation fraîche ;
 *  3. samedi/dimanche : Volatility si — et seulement si — un symbole est **vérifié**
 *     (cotation, historique et spécifications connus). Aucun nom n'est inventé ;
 *  4. dimanche : si GOLD est encore ouvert (fin de séance), il reste prioritaire ;
 *  5. sinon `MARCHÉ INDISPONIBLE`.
 *
 * `verifiedVolatility` est vide tant qu'aucun indice n'a été vérifié : la sélection ne peut donc
 * pas basculer sur un instrument dont les caractéristiques sont inconnues.
 */
object MarketSelector {

    /**
     * Traduit l'état réel du dépôt en état d'instrument. Aucune valeur n'est inventée :
     * `isOpen` vient de `exchange_is_open`, `tickEpoch` du dernier tick reçu.
     */
    fun fromState(
        symbol: String?,
        isOpen: Boolean,
        tickEpochSeconds: Long?,
        connected: Boolean,
        now: Instant,
        verifiedVolatility: List<InstrumentState> = emptyList(),
        staleAfterSeconds: Long = STALE_AFTER_SECONDS,
    ): MarketSelection = select(
        now = now,
        gold = InstrumentState(
            symbol = symbol ?: GOLD_SYMBOL,
            label = GOLD_LABEL,
            exchangeOpen = isOpen,
            lastTickEpochSeconds = tickEpochSeconds,
            connected = connected,
        ),
        verifiedVolatility = verifiedVolatility,
        staleAfterSeconds = staleAfterSeconds,
    )

    /**
     * Heure locale de Madagascar. L'identifiant IANA exact est `Indian/Antananarivo`
     * (« Africa/Antananarivo » n'existe pas) ; repli sur un décalage fixe UTC+3 si la
     * base de fuseaux de l'appareil est incomplète.
     */
    val ZONE: ZoneId = runCatching { ZoneId.of("Indian/Antananarivo") }
        .getOrElse { java.time.ZoneOffset.ofHours(3) }
    const val GOLD_SYMBOL = "frxXAUUSD"
    const val GOLD_LABEL = "GOLD (XAUUSD)"
    const val STALE_AFTER_SECONDS = 120L

    fun select(
        now: Instant,
        gold: InstrumentState,
        verifiedVolatility: List<InstrumentState> = emptyList(),
        staleAfterSeconds: Long = STALE_AFTER_SECONDS,
    ): MarketSelection {
        val local = ZonedDateTime.ofInstant(now, ZONE)
        val time = "%02d:%02d".format(local.hour, local.minute) + " (Antananarivo)"
        val weekend = local.dayOfWeek == DayOfWeek.SATURDAY || local.dayOfWeek == DayOfWeek.SUNDAY

        fun usable(s: InstrumentState): String? = when {
            !s.connected -> "connexion interrompue"
            !s.exchangeOpen -> "marché fermé"
            s.lastTickEpochSeconds == null -> "aucune cotation reçue"
            now.epochSecond - s.lastTickEpochSeconds > staleAfterSeconds -> "cotations périmées"
            else -> null
        }

        if (!weekend) {
            val problem = usable(gold)
            return if (problem == null) {
                MarketSelection(MarketKind.GOLD, gold.symbol, GOLD_LABEL, "jour de semaine : GOLD prioritaire", time)
            } else {
                fallback(verifiedVolatility, now, staleAfterSeconds, ::usable, time, "GOLD indisponible ($problem)")
            }
        }

        // Week-end : GOLD garde la priorité s'il est encore ouvert (dimanche soir).
        if (usable(gold) == null) {
            return MarketSelection(
                MarketKind.GOLD, gold.symbol, GOLD_LABEL,
                "week-end mais GOLD encore ouvert : priorité conservée", time,
            )
        }
        return fallback(verifiedVolatility, now, staleAfterSeconds, ::usable, time, "week-end : GOLD fermé")
    }

    private fun fallback(
        candidates: List<InstrumentState>,
        now: Instant,
        staleAfterSeconds: Long,
        usable: (InstrumentState) -> String?,
        time: String,
        cause: String,
    ): MarketSelection {
        if (candidates.isEmpty()) {
            return MarketSelection(
                MarketKind.NONE, null, "MARCHÉ INDISPONIBLE",
                "$cause · aucun indice Volatility vérifié : cotations, historique et " +
                    "spécifications de contrat non confirmés", time,
            )
        }
        val ok = candidates.firstOrNull { usable(it) == null }
        return if (ok == null) {
            MarketSelection(MarketKind.NONE, null, "MARCHÉ INDISPONIBLE", "$cause · tous les indices vérifiés sont indisponibles", time)
        } else {
            MarketSelection(MarketKind.VOLATILITY, ok.symbol, ok.label, "$cause · bascule sur ${ok.label}", time)
        }
    }
}
