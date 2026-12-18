package com.goldsniper.pro.engine

/** Comptage des motifs de refus, par barrière, depuis le démarrage de la surveillance. */
data class RefusalSnapshot(
    val total: Int = 0,
    val signals: Int = 0,
    val counts: List<Pair<RefusalCode, Int>> = emptyList(),
    val lastCode: RefusalCode? = null,
    val lastMessage: String? = null,
    val lastDetail: RefusalDetail? = null,
) {
    /** Part du total, en pourcentage, pour une barrière donnée. */
    fun share(code: RefusalCode): Double =
        if (total == 0) 0.0 else 100.0 * (counts.firstOrNull { it.first == code }?.second ?: 0) / total

    val isEmpty: Boolean get() = total == 0
}

/**
 * Compteur des refus du moteur.
 *
 * Une seule évaluation est comptée par bougie M5 clôturée : l'appelant ne transmet que les
 * passes où le moteur a réellement recalculé, sinon un simple rafraîchissement de cotation
 * gonflerait les chiffres et ferait croire à un refus supplémentaire.
 */
class RefusalStats {

    private val counts = LinkedHashMap<RefusalCode, Int>()
    private var total = 0
    private var signals = 0
    private var lastCode: RefusalCode? = null
    private var lastMessage: String? = null
    private var lastDetail: RefusalDetail? = null

    @Synchronized
    fun record(code: RefusalCode, message: String?, detail: RefusalDetail?) {
        if (code == RefusalCode.AUCUN) {
            signals += 1
        } else {
            counts[code] = (counts[code] ?: 0) + 1
        }
        total += 1
        lastCode = code
        lastMessage = message
        lastDetail = detail
    }

    @Synchronized
    fun snapshot(): RefusalSnapshot = RefusalSnapshot(
        total = total,
        signals = signals,
        counts = counts.entries.sortedByDescending { it.value }.map { it.key to it.value },
        lastCode = lastCode,
        lastMessage = lastMessage,
        lastDetail = lastDetail,
    )

    @Synchronized
    fun reset() {
        counts.clear()
        total = 0
        signals = 0
        lastCode = null
        lastMessage = null
        lastDetail = null
    }
}
