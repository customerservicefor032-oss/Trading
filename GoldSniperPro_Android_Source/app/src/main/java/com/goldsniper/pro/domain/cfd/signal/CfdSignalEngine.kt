package com.goldsniper.pro.domain.cfd.signal

import com.goldsniper.pro.domain.cfd.CfdBar
import com.goldsniper.pro.domain.cfd.CfdIndicators
import com.goldsniper.pro.domain.cfd.CfdProfile
import com.goldsniper.pro.domain.cfd.StructureBias
import com.goldsniper.pro.domain.instrument.InstrumentSpec
import com.goldsniper.pro.marketdata.Timeframe

/**
 * Moteur CFD **totalement indépendant** du moteur GOLD : aucun import de `engine/`, `risk/`,
 * `notify/` ou `data/db/`. Il ne notifie rien, ne calcule aucun ordre, ne touche à aucun compte.
 *
 * Toute exception est capturée : une erreur CFD ne peut jamais remonter ni perturber GOLD.
 */
class CfdSignalEngine(
    /**
     * Verrou de version : même avec un profil calibré et des spécifications MT5 vérifiées,
     * `AUTHORIZED` reste inaccessible tant que la validation statistique n'est pas faite.
     */
    private val allowAuthorization: Boolean = false,
) {

    fun evaluate(
        symbol: String,
        timeframe: Timeframe,
        bars: List<CfdBar>,
        profile: CfdProfile,
        spec: InstrumentSpec? = null,
    ): CfdSignal = try {
        analyse(symbol, timeframe, bars, profile, spec)
    } catch (e: Exception) {
        wait(symbol, timeframe, "erreur interne CFD : ${e.message ?: e::class.simpleName}")
    }

    private fun analyse(
        symbol: String,
        timeframe: Timeframe,
        bars: List<CfdBar>,
        profile: CfdProfile,
        spec: InstrumentSpec?,
    ): CfdSignal {
        val problems = CfdIndicators.validate(bars, MIN_BARS)
        if (problems.isNotEmpty()) return wait(symbol, timeframe, problems.first())

        // Profil non calibré : aucun seuil n'est supposé, donc aucune analyse directionnelle.
        if (!profile.enabled) {
            return wait(symbol, timeframe, profile.blockers().firstOrNull() ?: "profil non calibré")
        }

        val closes = bars.map { it.close }
        val rsi = CfdIndicators.rsi(closes, profile.rsiPeriod!!).lastOrNull()
            ?: return wait(symbol, timeframe, "RSI indéfini sur cette série")
        val adx = CfdIndicators.adx(bars, profile.rsiPeriod!!).adx.lastOrNull()
            ?: return wait(symbol, timeframe, "ADX indéfini sur cette série")
        val structure = CfdIndicators.structure(bars, profile.structureLookback!!)
        val macd = CfdIndicators.macd(closes)
        val histogram = macd.histogram.lastOrNull()

        val reasons = mutableListOf<String>()
        var score = 0

        if (structure.bias != StructureBias.RANGE) {
            score++
            reasons += "structure ${structure.bias}"
        }
        if (adx >= profile.adxTrendThreshold!!) {
            score++
            reasons += "ADX %.1f >= %.1f".format(adx, profile.adxTrendThreshold)
        }

        val direction = when {
            structure.bias == StructureBias.UP && rsi > 50.0 -> CfdDirection.BUY
            structure.bias == StructureBias.DOWN && rsi < 50.0 -> CfdDirection.SELL
            else -> CfdDirection.NONE
        }
        if (direction != CfdDirection.NONE) {
            score++
            reasons += "RSI %.1f orienté ${if (direction == CfdDirection.BUY) "haussier" else "baissier"}".format(rsi)
        }
        if (histogram != null &&
            ((direction == CfdDirection.BUY && histogram > 0) || (direction == CfdDirection.SELL && histogram < 0))
        ) {
            score++
            reasons += "MACD aligné"
        }

        if (direction == CfdDirection.NONE || score < 2) {
            return wait(symbol, timeframe, "aucun alignement suffisant (score $score)")
        }
        if (score < 3) {
            return CfdSignal(symbol, timeframe, CfdSignalState.POTENTIAL, direction, score, reasons,
                listOf("confirmations insuffisantes ($score/3)"), false)
        }

        // CONFIRMÉ : analyse aboutie, mais jamais exécutable.
        val blockers = mutableListOf("AUTORISÉ verrouillé : validation statistique non effectuée")
        if (!allowAuthorization) blockers += "activation désactivée dans cette version"
        val specBlockers = spec?.blockingReasons().orEmpty()
        if (spec == null) blockers += "spécifications MT5_REAL absentes"
        else if (specBlockers.isNotEmpty()) blockers += specBlockers

        return CfdSignal(symbol, timeframe, CfdSignalState.CONFIRMED, direction, score, reasons, blockers, false)
    }

    private fun wait(symbol: String, timeframe: Timeframe, reason: String) =
        CfdSignal(symbol, timeframe, CfdSignalState.WAIT, CfdDirection.NONE, 0, emptyList(), listOf(reason), false)

    companion object {
        const val MIN_BARS = 200
    }
}
