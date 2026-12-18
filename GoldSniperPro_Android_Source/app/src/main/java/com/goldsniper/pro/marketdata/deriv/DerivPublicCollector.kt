package com.goldsniper.pro.marketdata.deriv

import com.goldsniper.pro.domain.instrument.DataSource
import com.goldsniper.pro.marketdata.Bar
import com.goldsniper.pro.marketdata.HistoryStore
import com.goldsniper.pro.marketdata.SeriesKey
import com.goldsniper.pro.marketdata.Timeframe
import java.io.File

/** Bougie telle que renvoyée par l'API publique Deriv. */
data class DerivCandle(
    val epochSeconds: Long,
    val open: Double,
    val high: Double,
    val low: Double,
    val close: Double,
)

/** Source de données injectable : le moteur de pagination ne connaît ni OkHttp ni Android. */
fun interface DerivCandleFetcher {
    suspend fun fetch(symbol: String, granularitySeconds: Int, endEpoch: Long?, count: Int): List<DerivCandle>
}

/**
 * Collecteur de l'API publique Deriv, estampillé [DataSource.DERIV_API_PUBLIC].
 *
 * Aucune donnée n'est inventée : une bougie invalide est rejetée et comptée, jamais corrigée.
 * Le collecteur ne peut pas produire de signal — il ne connaît ni moteur, ni RiskGate.
 */
class DerivPublicCollector(
    private val fetcher: DerivCandleFetcher,
    private val store: HistoryStore,
    private val maxPages: Int = 500,
    private val pageCount: Int = PAGE_LIMIT,
) {

    /** Intervalle manquant, borné par deux bougies existantes. */
    data class Gap(val afterEpoch: Long, val beforeEpoch: Long, val missingBars: Int)

    data class Report(
        val key: SeriesKey,
        val pages: Int,
        val received: Int,
        val stored: Int,
        val duplicates: Int,
        val invalid: Int,
        val gaps: Int,
        val firstEpoch: Long?,
        val lastEpoch: Long?,
        val stopReason: String,
        val error: String? = null,
        val gapsList: List<Gap> = emptyList(),
        val filledByRepair: Int = 0,
    ) {
        /** Part des bougies réellement présentes entre la première et la dernière. */
        val completenessPct: Double
            get() {
                val first = firstEpoch ?: return 0.0
                val last = lastEpoch ?: return 0.0
                if (last <= first) return 100.0
                val expected = (last - first) / key.timeframe.seconds + 1
                return stored.toDouble() / expected * 100.0
            }

        val depthDays: Double
            get() = if (firstEpoch != null && lastEpoch != null && lastEpoch > firstEpoch)
                (lastEpoch - firstEpoch) / 86_400.0 else 0.0

        val complete: Boolean get() = error == null && stored > 0

        val verdict: String
            get() = when {
                stored == 0 -> "INUTILISABLE"
                error != null || invalid > 0 -> "PARTIELLE"
                gaps == 0 -> "BONNE"
                // Le trou reste nommé, chiffré et daté : il n'est jamais effacé du rapport.
                else -> java.lang.String.format(
                    java.util.Locale.ROOT,
                    "ACCEPTABLE (%d barre(s) manquante(s), %.3f %% de complétude)",
                    gaps, completenessPct,
                )
            }

        fun summary(): String = buildString {
            append("${key.symbol} ${key.timeframe} [${key.source}] : $stored bougies")
            append(", ${"%.1f".format(depthDays)} j de profondeur")
            append(", $pages page(s), doublons=$duplicates, invalides=$invalid, trous=$gaps")
            append(" — arrêt : $stopReason — $verdict")
        }
    }

    suspend fun collect(symbol: String, timeframe: Timeframe, targetBars: Int = 20_000): Report {
        val key = SeriesKey(symbol, timeframe, DataSource.DERIV_API_PUBLIC)
        val granularity = timeframe.seconds.toInt()
        val bars = sortedMapOf<Long, DerivCandle>()
        store.bars(key).forEach { bars[it.epochSeconds] = it.toCandle() }

        var received = 0
        var duplicates = 0
        var invalid = 0
        var pages = 0
        var stopReason = "limite de pages atteinte ($maxPages)"
        var error: String? = null
        var lastOldest: Long? = bars.keys.firstOrNull()
        var end: Long? = bars.keys.firstOrNull()?.minus(granularity)

        while (pages < maxPages) {
            // Objectif atteint : le motif doit le dire, pas annoncer une limite de pages jamais touchée.
            if (bars.size >= targetBars) {
                stopReason = "objectif atteint ($targetBars bougies)"
                break
            }
            val page = try {
                fetcher.fetch(symbol, granularity, end, pageCount)
            } catch (e: Exception) {
                // Une erreur d'exécuteur n'est pas une panne réseau : on ne la déguise plus.
                val typed = DerivFetchException.classify(e)
                error = "${typed.label} : ${typed.message}"
                stopReason = when (typed.kind) {
                    DerivFetchException.Kind.EXECUTOR -> "erreur d'exécuteur (bug applicatif)"
                    DerivFetchException.Kind.TIMEOUT -> "délai dépassé"
                    DerivFetchException.Kind.API -> "refus de l'API"
                    else -> "interruption réseau"
                }
                break
            }
            pages++
            if (page.isEmpty()) {
                stopReason = "plus de données disponibles"
                break
            }
            received += page.size

            var added = 0
            var oldest = Long.MAX_VALUE
            for (candle in page) {
                oldest = minOf(oldest, candle.epochSeconds)
                if (!candle.isValid(granularity)) { invalid++; continue }
                if (bars.containsKey(candle.epochSeconds)) { duplicates++; continue }
                bars[candle.epochSeconds] = candle
                added++
            }

            // Anti-boucle 1 : une page qui n'apporte rien est une répétition.
            if (added == 0) {
                stopReason = "page répétée (anti-boucle)"
                break
            }
            // Anti-boucle 2 : la date la plus ancienne doit reculer à chaque page.
            if (lastOldest != null && oldest >= lastOldest) {
                stopReason = "la date la plus ancienne ne recule plus (anti-boucle)"
                break
            }
            lastOldest = oldest
            end = oldest - granularity
        }

        val stored = bars.values.toList()
        store.putBars(key, stored.map { it.toBar() })
        return Report(
            key = key,
            pages = pages,
            received = received,
            stored = stored.size,
            duplicates = duplicates,
            invalid = invalid,
            gaps = gaps(stored, timeframe),
            gapsList = gapList(stored, timeframe),
            firstEpoch = stored.firstOrNull()?.epochSeconds,
            lastEpoch = stored.lastOrNull()?.epochSeconds,
            stopReason = stopReason,
            error = error,
        )
    }

    /** Écriture atomique : .tmp puis renommage, comme le script MT5. */
    fun writeCsv(report: Report, directory: File): File {
        directory.mkdirs()
        val file = File(directory, "${report.key.symbol}_${report.key.timeframe}.csv")
        val tmp = File(directory, "${file.name}.tmp")
        val bars = store.bars(report.key)
        tmp.bufferedWriter(Charsets.UTF_8).use { out ->
            out.write("# source=${report.key.source} symbol=${report.key.symbol} timeframe=${report.key.timeframe}\n")
            out.write("epoch,open,high,low,close\n")
            bars.forEach { out.write("${it.epochSeconds},${it.open},${it.high},${it.low},${it.close}\n") }
        }
        if (file.exists()) file.delete()
        tmp.renameTo(file)
        return file
    }

    private fun gapList(bars: List<DerivCandle>, timeframe: Timeframe): List<Gap> =
        bars.zipWithNext()
            .filter { (a, b) -> b.epochSeconds - a.epochSeconds != timeframe.seconds }
            .map { (a, b) ->
                Gap(a.epochSeconds, b.epochSeconds, ((b.epochSeconds - a.epochSeconds) / timeframe.seconds - 1).toInt())
            }

    /**
     * Re-demande **uniquement** les intervalles manquants. Une bougie n'est ajoutée que si l'API
     * la renvoie réellement : aucune interpolation, aucune fabrication. Les trous non récupérables
     * restent dans le rapport.
     */
    suspend fun fillGaps(report: Report): Report {
        val key = report.key
        if (report.gapsList.isEmpty()) return report
        val granularity = key.timeframe.seconds.toInt()
        val bars = sortedMapOf<Long, DerivCandle>()
        store.bars(key).forEach { bars[it.epochSeconds] = it.toCandle() }
        var filled = 0
        var confirmedMissing = 0

        for (gap in report.gapsList) {
            val page = try {
                fetcher.fetch(key.symbol, granularity, gap.beforeEpoch - granularity, gap.missingBars + 1)
            } catch (e: Exception) {
                confirmedMissing++
                continue
            }
            var addedHere = 0
            for (candle in page) {
                val inside = candle.epochSeconds > gap.afterEpoch && candle.epochSeconds < gap.beforeEpoch
                if (!inside) continue
                if (!candle.isValid(granularity)) continue
                if (bars.containsKey(candle.epochSeconds)) continue
                bars[candle.epochSeconds] = candle
                addedHere++
            }
            filled += addedHere
            if (addedHere == 0) confirmedMissing++
        }

        val stored = bars.values.toList()
        store.putBars(key, stored.map { it.toBar() })
        val gapsNow = gapList(stored, key.timeframe)
        return report.copy(
            stored = stored.size,
            gaps = gaps(stored, key.timeframe),
            gapsList = gapsNow,
            filledByRepair = filled,
            firstEpoch = stored.firstOrNull()?.epochSeconds,
            lastEpoch = stored.lastOrNull()?.epochSeconds,
            stopReason = if (gapsNow.isEmpty())
                "trous comblés ($filled bougies récupérées)"
            else
                "trous confirmés côté API ($confirmedMissing intervalle(s) non récupérable(s))",
        )
    }

    private fun gaps(bars: List<DerivCandle>, timeframe: Timeframe): Int {
        if (bars.size < 2) return 0
        val expected = (bars.last().epochSeconds - bars.first().epochSeconds) / timeframe.seconds + 1
        return (expected - bars.size).toInt().coerceAtLeast(0)
    }

    private fun DerivCandle.isValid(granularity: Int): Boolean {
        if (epochSeconds <= 0) return false
        if (epochSeconds % granularity != 0L) return false
        if (open <= 0.0 || high <= 0.0 || low <= 0.0 || close <= 0.0) return false
        if (open.isNaN() || high.isNaN() || low.isNaN() || close.isNaN()) return false
        if (high < maxOf(open, close, low)) return false
        if (low > minOf(open, close, high)) return false
        return true
    }

    private fun Bar.toCandle() = DerivCandle(epochSeconds, open, high, low, close)
    private fun DerivCandle.toBar() = Bar(epochSeconds, open, high, low, close)

    companion object {
        /** Limite réelle mesurée de l'API : 2 000 bougies par requête. */
        const val PAGE_LIMIT = 2_000

        /** Les 9 instruments prioritaires, symboles confirmés par test réel de l'API. */
        val PRIORITY_SYMBOLS = listOf(
            "R_10", "R_25", "R_50", "R_75", "R_100",
            "BOOM500", "BOOM1000", "CRASH500", "CRASH1000",
        )

        val PRIORITY_TIMEFRAMES = listOf(Timeframe.M1, Timeframe.M5, Timeframe.M15, Timeframe.H1)
    }
}
