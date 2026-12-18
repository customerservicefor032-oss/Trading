package com.goldsniper.pro.data.spread

import com.goldsniper.pro.domain.spread.SpreadSample

/**
 * Décide ce qui mérite d'être enregistré. Aucune écriture n'a lieu sans passer par ici.
 *
 * Règles, toutes vérifiables :
 *  - une cotation sans bid ou ask, ou avec ask < bid, est invalide ;
 *  - une cotation plus vieille que [maxQuoteAgeSeconds] est périmée : elle n'est **jamais**
 *    enregistrée comme une cotation actuelle ;
 *  - deux cotations identiques (même horodatage, même bid, même ask) sont un doublon ;
 *  - au plus un tick par seconde est conservé, sinon la base grossit sans apporter d'information ;
 *  - après une reconnexion, le premier tick est accepté sans attendre (l'ancre de cadence
 *    est remise à zéro), sinon on perdrait le redémarrage du flux.
 */
class SpreadRecorder(
    private val minIntervalSeconds: Long = 1,
    private val maxQuoteAgeSeconds: Long = 30,
    private val maxFutureSkewSeconds: Long = 5,
) {

    data class Counters(
        val accepted: Int = 0,
        val invalid: Int = 0,
        val stale: Int = 0,
        val duplicate: Int = 0,
        val tooSoon: Int = 0,
    ) {
        val rejected: Int get() = invalid + stale + duplicate + tooSoon
    }

    private var accepted = 0
    private var invalid = 0
    private var stale = 0
    private var duplicate = 0
    private var tooSoon = 0

    private var lastAcceptedKey: String? = null
    private var throttleAnchorSeconds: Long? = null

    fun counters(): Counters = Counters(accepted, invalid, stale, duplicate, tooSoon)

    /** Une déconnexion remet la cadence à zéro : le premier tick reconnecté est gardé. */
    fun onConnectionState(connected: Boolean) {
        if (!connected) throttleAnchorSeconds = null
    }

    fun reset() {
        accepted = 0
        invalid = 0
        stale = 0
        duplicate = 0
        tooSoon = 0
        lastAcceptedKey = null
        throttleAnchorSeconds = null
    }

    /** @return true si l'échantillon doit être persisté. */
    fun accept(sample: SpreadSample): Boolean {
        if (!sample.isValid) {
            invalid++
            return false
        }
        if (sample.quoteAgeSeconds > maxQuoteAgeSeconds) {
            stale++
            return false
        }
        if (sample.quoteAgeSeconds < -maxFutureSkewSeconds) {
            // Horloge incohérente : la cotation est datée dans le futur, on l'écarte.
            stale++
            return false
        }
        if (lastAcceptedKey == sample.key) {
            duplicate++
            return false
        }
        val anchor = throttleAnchorSeconds
        if (anchor != null && sample.epochSeconds <= anchor + minIntervalSeconds - 1) {
            tooSoon++
            return false
        }
        accepted++
        lastAcceptedKey = sample.key
        throttleAnchorSeconds = sample.epochSeconds
        return true
    }
}
