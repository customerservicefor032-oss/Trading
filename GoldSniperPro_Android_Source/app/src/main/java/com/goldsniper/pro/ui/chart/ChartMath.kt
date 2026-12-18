package com.goldsniper.pro.ui.chart

import com.goldsniper.pro.domain.Candle
import com.goldsniper.pro.engine.Indicators
import com.goldsniper.pro.engine.Signal
import kotlin.math.max
import kotlin.math.min

/**
 * Géométrie du graphique, sans aucune dépendance Compose : testable en JVM.
 *
 * Aucune bougie n'est créée ici. Les séries reçues sont celles du flux Deriv
 * (bougies clôturées uniquement) ; une absence de données produit une série vide,
 * jamais un trou comblé par une valeur inventée.
 */
object ChartMath {

    /** Historique maximal conservé à l'écran, comme demandé au lot 1.7. */
    const val HISTORY = 200

    const val MIN_VISIBLE = 15
    const val DEFAULT_VISIBLE = 60
    const val MAX_VISIBLE = 200

    data class CandleSeries(
        val candles: List<Candle>,
        val ema9: List<Double?>,
        val ema21: List<Double?>,
        val ema50: List<Double?>,
        val ema200: List<Double?>,
    ) {
        val isEmpty: Boolean get() = candles.isEmpty()
        val lastIndex: Int get() = candles.lastIndex
    }

    /**
     * Fenêtre d'affichage.
     *
     * [panFromLatest] se compte **depuis la dernière bougie** : quand une nouvelle bougie
     * arrive, la vue reste collée au direct sans être décalée. Un déplacement manuel
     * l'éloigne du direct, et le graphique ne saute pas à chaque tick.
     */
    data class Viewport(
        val visibleCount: Int = DEFAULT_VISIBLE,
        val panFromLatest: Int = 0,
        val verticalZoom: Float = 1f,
        val verticalShift: Float = 0f,
    )

    data class LevelLine(val price: Double, val label: String, val role: Role) {
        enum class Role { ENTRY, STOP, TP1, TP2, TP3 }
    }

    /**
     * Série prête à dessiner : les [history] dernières bougies réelles et leurs EMA.
     *
     * Les EMA sont calculées sur **toute** la série reçue, puis découpées : les calculer
     * sur les seules 200 bougies affichées réinitialiserait l'amorce et l'EMA200 affichée
     * ne serait pas celle qu'utilise le moteur.
     */
    fun series(candles: List<Candle>, history: Int = HISTORY): CandleSeries {
        if (candles.isEmpty()) {
            return CandleSeries(emptyList(), emptyList(), emptyList(), emptyList(), emptyList())
        }
        val closes = candles.map { it.close }
        val from = maxOf(0, candles.size - history)
        fun tail(values: List<Double?>): List<Double?> = values.subList(from, values.size)
        return CandleSeries(
            candles = candles.subList(from, candles.size),
            ema9 = tail(Indicators.ema(closes, 9)),
            ema21 = tail(Indicators.ema(closes, 21)),
            ema50 = tail(Indicators.ema(closes, 50)),
            ema200 = tail(Indicators.ema(closes, 200)),
        )
    }

    fun clampViewport(viewport: Viewport, size: Int): Viewport {
        if (size <= 0) return viewport.copy(visibleCount = DEFAULT_VISIBLE, panFromLatest = 0)
        val visible = viewport.visibleCount.coerceIn(min(MIN_VISIBLE, size), min(MAX_VISIBLE, size))
        val maxPan = max(0, size - visible)
        return viewport.copy(
            visibleCount = visible,
            panFromLatest = viewport.panFromLatest.coerceIn(0, maxPan),
            verticalZoom = viewport.verticalZoom.coerceIn(0.4f, 6f),
            verticalShift = viewport.verticalShift.coerceIn(-0.45f, 0.45f),
        )
    }

    /** Indices affichés, du plus ancien au plus récent. Vide si aucune bougie. */
    fun visibleRange(series: CandleSeries, viewport: Viewport): IntRange {
        if (series.isEmpty) return IntRange.EMPTY
        val v = clampViewport(viewport, series.candles.size)
        val last = series.lastIndex - v.panFromLatest
        val first = max(0, last - v.visibleCount + 1)
        return first..last
    }

    /**
     * Bornes de prix de la vue : extrêmes des bougies visibles, élargies aux niveaux du
     * signal pour qu'aucune ligne ne sorte du cadre. Le zoom vertical agit autour du
     * centre de ces bornes.
     */
    fun priceBounds(
        series: CandleSeries,
        range: IntRange,
        levels: List<LevelLine> = emptyList(),
        viewport: Viewport = Viewport(),
    ): ClosedFloatingPointRange<Double> {
        if (range.isEmpty() || series.isEmpty) return 0.0..0.0
        var low = Double.MAX_VALUE
        var high = -Double.MAX_VALUE
        for (i in range) {
            val candle = series.candles.getOrNull(i) ?: continue
            low = min(low, candle.low)
            high = max(high, candle.high)
        }
        for (level in levels) {
            low = min(low, level.price)
            high = max(high, level.price)
        }
        if (low > high) return 0.0..0.0
        if (high - low < 1e-6) {
            low -= 0.5
            high += 0.5
        }
        val center = (low + high) / 2
        val half = (high - low) / 2 / viewport.verticalZoom
        val shift = (high - low) * viewport.verticalShift
        return (center + shift - half)..(center + shift + half)
    }

    /** Abscisse du centre d'une bougie dans une zone de dessin de [width] pixels. */
    fun xFor(index: Int, range: IntRange, width: Float, leftPadding: Float = 0f, rightPadding: Float = 0f): Float {
        if (range.isEmpty() || width <= 0f) return 0f
        val count = range.last - range.first + 1
        val usable = max(1f, width - leftPadding - rightPadding)
        val step = usable / count
        return leftPadding + step * (index - range.first) + step / 2
    }

    /** Largeur d'un corps de bougie, en pixels. */
    fun candleWidth(range: IntRange, width: Float, leftPadding: Float = 0f, rightPadding: Float = 0f): Float {
        if (range.isEmpty() || width <= 0f) return 0f
        val count = range.last - range.first + 1
        val usable = max(1f, width - leftPadding - rightPadding)
        return (usable / count) * 0.62f
    }

    fun yFor(price: Double, bounds: ClosedFloatingPointRange<Double>, height: Float, topPadding: Float = 0f, bottomPadding: Float = 0f): Float {
        val span = bounds.endInclusive - bounds.start
        if (height <= 0f || span <= 0.0) return topPadding
        val usable = max(1f, height - topPadding - bottomPadding)
        val ratio = ((price - bounds.start) / span).toFloat()
        return topPadding + (1f - ratio) * usable
    }

    /** Niveaux à tracer : uniquement ceux d'un signal réellement émis. */
    fun levels(signal: Signal?): List<LevelLine> {
        if (signal == null) return emptyList()
        val levels = signal.levels
        return listOf(
            LevelLine(levels.entry, "Entrée", LevelLine.Role.ENTRY),
            LevelLine(levels.stopLoss, "SL", LevelLine.Role.STOP),
            LevelLine(levels.tp1, "TP1", LevelLine.Role.TP1),
            LevelLine(levels.tp2, "TP2", LevelLine.Role.TP2),
            LevelLine(levels.tp3, "TP3", LevelLine.Role.TP3),
        )
    }
}
