package com.goldsniper.pro.domain.instrument

/**
 * Budget de risque d'UN instrument. Deux instruments ne partagent jamais ce budget.
 * Le volume minimum n'est jamais forcé : s'il dépasse le budget, la position est refusée.
 */
object InstrumentRiskBudget {

    const val CAPITAL_USD = 50.0
    const val MAX_RISK_USD = 0.50

    data class Verdict(
        val allowed: Boolean,
        val volumeLots: Double?,
        val riskUsd: Double?,
        val reason: String,
    )

    /** Risque en USD d'un volume donné, commission incluse. `null` si les specs manquent. */
    fun riskUsd(contract: ContractSpec, volumeLots: Double, slDistancePrice: Double): Double? {
        val tickSize = contract.tickSize ?: return null
        val tickValue = contract.tickValue ?: return null
        if (tickSize <= 0.0 || slDistancePrice <= 0.0 || volumeLots <= 0.0) return null
        val ticks = slDistancePrice / tickSize
        val commission = (contract.commissionPerLotUsd ?: 0.0) * volumeLots
        return ticks * tickValue * volumeLots + commission
    }

    /** Volume maximal tenant dans le budget, aligné sur le pas de volume (jamais sous le minimum). */
    fun maxVolume(contract: ContractSpec, slDistancePrice: Double): Double? {
        val step = contract.volumeStep ?: return null
        val min = contract.volumeMin ?: return null
        val unitRisk = riskUsd(contract, step, slDistancePrice) ?: return null
        if (unitRisk <= 0.0) return null
        val steps = Math.floor(MAX_RISK_USD / unitRisk).toLong()
        if (steps <= 0) return null
        val volume = steps * step
        return if (volume < min) null else volume
    }

    fun evaluate(spec: InstrumentSpec, slDistancePrice: Double, volumeLots: Double): Verdict {
        val blockers = spec.blockingReasons()
        if (blockers.isNotEmpty())
            return Verdict(false, null, null, "instrument non activable : ${blockers.first()}")
        val contract = spec.contract!!
        if (slDistancePrice <= 0.0)
            return Verdict(false, null, null, "distance de stop invalide")
        val risk = riskUsd(contract, volumeLots, slDistancePrice)
            ?: return Verdict(false, null, null, "risque incalculable : specs incomplètes")
        return if (risk > MAX_RISK_USD)
            Verdict(false, null, risk, "risque %.2f USD > budget %.2f USD".format(risk, MAX_RISK_USD))
        else Verdict(true, volumeLots, risk, "risque %.2f USD dans le budget".format(risk))
    }
}
