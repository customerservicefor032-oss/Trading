package com.goldsniper.pro.domain.instrument

/**
 * Origine d'une donnée.
 * - TEST : données fabriquées, jamais exécutables ;
 * - DERIV_API_PUBLIC : cotations réelles de l'API publique Deriv — réelles mais SANS
 *   spécifications contractuelles, donc non exécutables tant qu'elles ne sont pas fournies ;
 * - MT5_REAL : cotations et spécifications issues du terminal MT5 — seule source activable.
 */
enum class DataSource { TEST, DERIV_API_PUBLIC, MT5_REAL }

enum class InstrumentKind { BOOM, CRASH, VOLATILITY, STEP, GOLD, UNKNOWN }

/**
 * Spécifications contractuelles. Tous les champs sont nullables **exprès** : un champ absent
 * reste absent, il n'est jamais remplacé par une valeur plausible.
 */
data class ContractSpec(
    val contractSize: Double? = null,
    val volumeMin: Double? = null,
    val volumeStep: Double? = null,
    val volumeMax: Double? = null,
    val tickSize: Double? = null,
    val tickValue: Double? = null,
    val commissionPerLotUsd: Double? = null,
    val currency: String? = null,
    val leverage: Int? = null,
) {
    val missingFields: List<String>
        get() = buildList {
            if (contractSize == null) add("contractSize")
            if (volumeMin == null) add("volumeMin")
            if (volumeStep == null) add("volumeStep")
            if (tickSize == null) add("tickSize")
            if (tickValue == null) add("tickValue")
            if (commissionPerLotUsd == null) add("commission")
            if (currency == null) add("currency")
        }

    val contradictions: List<String>
        get() = buildList {
            if (contractSize != null && contractSize <= 0.0) add("contractSize <= 0")
            if (volumeMin != null && volumeMin <= 0.0) add("volumeMin <= 0")
            if (volumeStep != null && volumeStep <= 0.0) add("volumeStep <= 0")
            if (tickSize != null && tickSize <= 0.0) add("tickSize <= 0")
            if (tickValue != null && tickValue <= 0.0) add("tickValue <= 0")
            if (commissionPerLotUsd != null && commissionPerLotUsd < 0.0) add("commission < 0")
            if (volumeMin != null && volumeStep != null && volumeStep > volumeMin * 10)
                add("volumeStep incohérent avec volumeMin")
        }

    val complete: Boolean get() = missingFields.isEmpty() && contradictions.isEmpty()
}

/**
 * Un instrument du registre. `tradable` est **calculé**, jamais déclaré : il exige des
 * spécifications complètes, une source réelle et une vérification datée.
 */
data class InstrumentSpec(
    val displayName: String,
    val technicalSymbol: String,
    val kind: InstrumentKind,
    val source: DataSource,
    val contract: ContractSpec? = null,
    val verifiedAtEpochSeconds: Long? = null,
) {
    /** Le nom technique reste provisoire tant qu'il n'a pas été lu dans MT5. */
    val symbolProvisional: Boolean get() = verifiedAtEpochSeconds == null

    fun blockingReasons(): List<String> = buildList {
        if (source != DataSource.MT5_REAL)
            add("source $source : aucun signal exécutable")
        val c = contract
        if (c == null) add("spécifications contractuelles absentes") else {
            c.missingFields.forEach { add("champ manquant : $it") }
            c.contradictions.forEach { add("valeur invalide : $it") }
        }
        if (verifiedAtEpochSeconds == null)
            add("symbole et spécifications non vérifiés dans MT5")
        else if (verifiedAtEpochSeconds <= 0) add("horodatage de vérification invalide")
    }

    val tradable: Boolean get() = blockingReasons().isEmpty()
}
