package com.goldsniper.pro.marketdata

import com.goldsniper.pro.domain.instrument.DataSource

/**
 * Import CSV contrôlé (barres ou ticks). Aucune correction silencieuse : une ligne douteuse est
 * rejetée et comptée dans le rapport de qualité.
 *
 * Format barres attendu : `epoch,open,high,low,close[,volume]` (séparateur , ou ;).
 * Format ticks attendu  : `epoch,bid,ask`.
 */
object HistoryCsvImporter {

    data class Report(
        val key: SeriesKey,
        val accepted: Int = 0,
        val duplicates: Int = 0,
        val invalid: Int = 0,
        val unaligned: Int = 0,
        val gaps: Int = 0,
        val firstEpoch: Long? = null,
        val lastEpoch: Long? = null,
        val errors: List<String> = emptyList(),
    ) {
        val quality: String
            get() = when {
                accepted == 0 -> "INUTILISABLE"
                invalid > 0 || unaligned > 0 -> "DOUTEUSE"
                gaps > 0 -> "ACCEPTABLE (trous)"
                else -> "BONNE"
            }

        val usable: Boolean get() = accepted >= 2 && invalid == 0 && unaligned == 0
    }

    data class Result<T>(val data: List<T>, val report: Report)

    fun importBars(csv: String, key: SeriesKey): Result<Bar> {
        var duplicates = 0; var invalid = 0; var unaligned = 0
        val errors = mutableListOf<String>()
        val byTs = LinkedHashMap<Long, Bar>()
        var lineNo = 0

        for (raw in csv.lineSequence()) {
            lineNo++
            val line = raw.trim()
            if (line.isEmpty() || line.startsWith("#")) continue
            val f = split(line)
            if (isHeader(f)) continue
            if (f.size < 5) { invalid++; if (errors.size < 5) errors += "ligne $lineNo : colonnes insuffisantes"; continue }
            val ts = epoch(f[0]) ?: run { invalid++; if (errors.size < 5) errors += "ligne $lineNo : horodatage illisible"; null } ?: continue
            val o = f[1].toDoubleOrNull(); val h = f[2].toDoubleOrNull()
            val l = f[3].toDoubleOrNull(); val c = f[4].toDoubleOrNull()
            if (o == null || h == null || l == null || c == null || o <= 0 || h <= 0 || l <= 0 || c <= 0) {
                invalid++; if (errors.size < 5) errors += "ligne $lineNo : prix invalide"; continue
            }
            if (h < maxOf(o, c, l) || l > minOf(o, c, h)) {
                invalid++; if (errors.size < 5) errors += "ligne $lineNo : OHLC incohérent"; continue
            }
            if (ts % key.timeframe.seconds != 0L) {
                unaligned++; if (errors.size < 5) errors += "ligne $lineNo : horodatage non aligné sur ${key.timeframe}"
                continue
            }
            if (byTs.containsKey(ts)) { duplicates++; continue }
            byTs[ts] = Bar(ts, o, h, l, c, f.getOrNull(5)?.toDoubleOrNull())
        }

        val bars = byTs.values.toList()
        return Result(bars, report(key, bars.firstOrNull()?.epochSeconds, bars.lastOrNull()?.epochSeconds,
            bars.size, duplicates, invalid, unaligned, errors))
    }

    fun importTicks(csv: String, key: SeriesKey): Result<Tick> {
        var duplicates = 0; var invalid = 0
        val errors = mutableListOf<String>()
        val byTs = LinkedHashMap<Long, Tick>()
        var lineNo = 0

        for (raw in csv.lineSequence()) {
            lineNo++
            val line = raw.trim()
            if (line.isEmpty() || line.startsWith("#")) continue
            val f = split(line)
            if (isHeader(f)) continue
            if (f.size < 3) { invalid++; continue }
            val ts = epoch(f[0]) ?: run { invalid++; null } ?: continue
            val bid = f[1].toDoubleOrNull(); val ask = f[2].toDoubleOrNull()
            if (bid == null || ask == null || bid <= 0 || ask <= 0 || ask < bid) {
                invalid++; if (errors.size < 5) errors += "ligne $lineNo : bid/ask invalide"; continue
            }
            if (byTs.containsKey(ts)) { duplicates++; continue }
            byTs[ts] = Tick(ts, bid, ask)
        }

        val ticks = byTs.values.toList()
        return Result(ticks, report(key, ticks.firstOrNull()?.epochSeconds, ticks.lastOrNull()?.epochSeconds,
            ticks.size, duplicates, invalid, 0, errors))
    }

    private fun report(
        key: SeriesKey, first: Long?, last: Long?, accepted: Int,
        duplicates: Int, invalid: Int, unaligned: Int, errors: List<String>,
    ): Report {
        val expected = if (first != null && last != null && last > first)
            (last - first) / key.timeframe.seconds + 1 else 0
        val gaps = (expected - accepted).toInt().coerceAtLeast(0)
        return Report(key, accepted, duplicates, invalid, unaligned, gaps, first, last, errors)
    }

    private fun split(line: String): List<String> {
        val sep = if (line.count { it == ';' } > line.count { it == ',' }) ';' else ','
        return line.split(sep).map { it.trim().trim('"') }
    }

    private fun isHeader(f: List<String>): Boolean = f.firstOrNull()?.toDoubleOrNull() == null &&
        f.firstOrNull()?.let { epoch(it) } == null

    /** Accepte les secondes et les millisecondes (certains exports MT5 sont en ms). */
    private fun epoch(raw: String): Long? {
        val v = raw.toLongOrNull() ?: return null
        if (v <= 0L) return null
        return if (v > 100_000_000_000L) v / 1000L else v
    }
}
