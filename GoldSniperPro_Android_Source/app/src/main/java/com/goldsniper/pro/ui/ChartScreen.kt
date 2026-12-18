package com.goldsniper.pro.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Card
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.goldsniper.pro.domain.DataHealth
import com.goldsniper.pro.domain.MarketState
import com.goldsniper.pro.domain.assess
import com.goldsniper.pro.domain.formatAge
import com.goldsniper.pro.engine.Indicators
import com.goldsniper.pro.engine.TrendAnalysis
import com.goldsniper.pro.engine.TrendSnapshot
import com.goldsniper.pro.ui.chart.ChartMath
import com.goldsniper.pro.ui.chart.ChartMath.LevelLine
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Onglet GRAPHIQUE : chandeliers japonais XAUUSD sur les bougies **clôturées** du flux Deriv.
 *
 * Le dessin ne contient que des données reçues. Sans bougie, aucun chandelier n'est
 * tracé : l'écran l'annonce au lieu de combler le vide.
 *
 * Les séries (EMA comprises) sont mémorisées sur la liste de bougies : un tick de prix
 * ne déclenche pas de recalcul des indicateurs, il ne fait que redessiner la ligne de prix.
 */
@Composable
fun ChartScreen(
    modifier: Modifier,
    market: MarketState,
    signalState: SignalUiState,
) {
    var timeframe by rememberSaveable { mutableStateOf(Timeframe.M5.name) }
    var viewport by rememberSaveable(stateSaver = ViewportSaver) { mutableStateOf(ChartMath.Viewport()) }
    val now = rememberNowSeconds()
    val report = market.assess(now)
    val selected = Timeframe.valueOf(timeframe)
    val source = if (selected == Timeframe.M5) market.m5 else market.m15

    // Recalculé uniquement quand les bougies changent, pas à chaque cotation.
    val series = remember(source) { ChartMath.series(source) }
    val trend = remember(source) { engineTrend(source) }
    val levels = remember(signalState.signal) { ChartMath.levels(signalState.signal) }
    val price = market.quote?.price

    Column(
        modifier.fillMaxSize().padding(12.dp).verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("GRAPHIQUE", color = Navy, fontSize = 17.sp, fontWeight = FontWeight.Bold)
            Box(Modifier.weight(1f))
            Timeframe.entries.forEach { tf ->
                FilterChip(
                    selected = selected == tf,
                    onClick = { timeframe = tf.name },
                    label = { Text(tf.label, fontSize = 11.sp) },
                    modifier = Modifier.padding(start = 6.dp),
                )
            }
        }

        if (report.health != DataHealth.LIVE) {
            ConnectionBanner(
                title = if (report.health == DataHealth.STALE) "DONNÉES PÉRIMÉES — GRAPHIQUE FIGÉ" else "AUCUNE DONNÉE",
                detail = report.reasons.joinToString(" ").ifBlank { "Aucune bougie reçue du flux." },
                tone = if (report.health == DataHealth.STALE) Amber else Red,
            )
        }

        Card(shape = RoundedCornerShape(14.dp)) {
            Column(Modifier.fillMaxWidth().padding(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("XAUUSD · ${selected.label}", color = Navy, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    Box(Modifier.weight(1f))
                    Text(
                        price?.let { formatPrice(it) } ?: "prix indisponible",
                        color = if (price != null) Navy else Muted,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    LegendDot("EMA 9", Color(0xFF1E88E5))
                    LegendDot("EMA 21", Color(0xFFF9A825))
                    LegendDot("EMA 50", Color(0xFF8E24AA))
                    LegendDot("EMA 200", EMA200_COLOR)
                }
                Box(
                    Modifier
                        .fillMaxWidth()
                        .height(330.dp)
                        .padding(top = 6.dp)
                        .pointerInput(Unit) {
                            detectTransformGestures { _, pan, zoom, _ ->
                                viewport = viewport.let { current ->
                                    // Pincer : nombre de bougies visibles. Glisser : déplacement.
                                    val nextVisible = (current.visibleCount / zoom).toInt()
                                    current.copy(
                                        visibleCount = nextVisible,
                                        panFromLatest = current.panFromLatest - (pan.x / 12f).toInt(),
                                        verticalZoom = current.verticalZoom * zoom,
                                        verticalShift = current.verticalShift - pan.y / size.height,
                                    )
                                }.let { ChartMath.clampViewport(it, series.candles.size) }
                            }
                        },
                ) {
                    if (series.isEmpty) {
                        Column(
                            Modifier.fillMaxSize(),
                            verticalArrangement = Arrangement.Center,
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            Text("Aucune bougie ${selected.label} clôturée reçue", color = Muted, fontSize = 13.sp)
                            Text("Le graphique n'invente aucune bougie.", color = Muted, fontSize = 11.sp)
                        }
                    } else {
                        CandleChart(series, viewport, levels, price)
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val last = series.candles.lastOrNull()
                    Text(
                        if (last == null) "Dernière clôture : aucune" else
                            "Dernière clôture ${selected.label} : ${formatClock(last.epochSeconds + selected.seconds)} " +
                                "(il y a ${formatAge(report.let { if (selected == Timeframe.M5) it.m5AgeSeconds else it.m15AgeSeconds } ?: 0)})",
                        color = Muted,
                        fontSize = 10.sp,
                    )
                    Box(Modifier.weight(1f))
                    TextButton(onClick = { viewport = ChartMath.Viewport() }) {
                        Text("Recentrer", fontSize = 11.sp)
                    }
                }
                Text(
                    "Bougies clôturées uniquement · pincer pour zoomer · glisser pour déplacer · " +
                        "${series.candles.size} bougies chargées (200 max affichées)",
                    color = Muted,
                    fontSize = 10.sp,
                )
            }
        }

        Card(shape = RoundedCornerShape(14.dp)) {
            Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    "VALEURS EXACTES UTILISÉES PAR LE MOTEUR (${selected.label})",
                    color = Muted,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold,
                )
                if (trend == null) {
                    Text("EMA indisponibles : aucune bougie clôturée.", color = Muted, fontSize = 11.sp)
                } else {
                    InfoRow("EMA 50", TrendAnalysis.fmt(trend.ema50))
                    InfoRow("EMA 200", TrendAnalysis.fmt(trend.ema200))
                    InfoRow("Clôture", TrendAnalysis.fmt(trend.close))
                    InfoRow(
                        "Écart EMA50 − EMA200",
                        trend.separationAtr?.let { "${TrendAnalysis.fmt(trend.ema50 - trend.ema200)} USD (${
                            TrendAnalysis.fmt(kotlin.math.abs(it))
                        } ATR)" } ?: "—",
                    )
                    Text(
                        trend.message,
                        color = if (trend.isActionable) Green else Amber,
                        fontSize = 11.sp,
                    )
                    if (selected == Timeframe.M15) {
                        Text(
                            "Le moteur décide sur le M5 ; la tendance M15 n'est affichée qu'à titre de contexte.",
                            color = Muted,
                            fontSize = 10.sp,
                        )
                    }
                }
            }
        }

        if (levels.isNotEmpty()) {
            Card(shape = RoundedCornerShape(14.dp)) {
                Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("NIVEAUX DU SIGNAL SUR LE GRAPHIQUE", color = Muted, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                    levels.forEach { level ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.width(18.dp).height(3.dp).background(levelColor(level.role)))
                            Text(
                                "  ${level.label}  ${formatPrice(level.price)}",
                                color = Ink,
                                fontSize = 12.sp,
                            )
                        }
                    }
                }
            }
        } else {
            Text(
                "Aucun signal en cours : aucun niveau n'est tracé sur le graphique.",
                color = Muted,
                fontSize = 11.sp,
            )
        }
    }
}

private enum class Timeframe(val label: String, val seconds: Long) {
    M5("M5", 300),
    M15("M15", 900),
}

private val EMA200_COLOR = Color(0xFF37474F)

/**
 * Tendance M5 telle que le moteur la calcule, à partir des bougies clôturées du dépôt.
 * Aucune valeur n'est arrondie avant le calcul : seuls les libellés le sont.
 */
private fun engineTrend(candles: List<com.goldsniper.pro.domain.Candle>): TrendSnapshot? {
    if (candles.isEmpty()) return null
    val closes = candles.map { it.close }
    val atr = Indicators.atr(candles, 14).lastOrNull()
    return TrendAnalysis.snapshot(
        ema50 = Indicators.ema(closes, 50).lastOrNull(),
        ema200 = Indicators.ema(closes, 200).lastOrNull(),
        close = closes.last(),
        atr = atr,
    )
}

@Composable
private fun InfoRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, color = Muted, fontSize = 11.sp)
        Text(value, color = Ink, fontSize = 11.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun LegendDot(label: String, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(18.dp).height(3.dp).background(color))
        Text("  $label", color = Muted, fontSize = 10.sp)
    }
}

private fun levelColor(role: LevelLine.Role): Color = when (role) {
    LevelLine.Role.ENTRY -> Color(0xFF1264C8)
    LevelLine.Role.STOP -> Color(0xFFC62828)
    LevelLine.Role.TP1, LevelLine.Role.TP2, LevelLine.Role.TP3 -> Color(0xFF2E7D32)
}

@Composable
private fun CandleChart(
    series: ChartMath.CandleSeries,
    viewport: ChartMath.Viewport,
    levels: List<LevelLine>,
    price: Double?,
) {
    Canvas(Modifier.fillMaxSize()) {
        val axisWidth = 54.dp.toPx()
        val timeHeight = 16.dp.toPx()
        val chartWidth = size.width - axisWidth
        val chartHeight = size.height - timeHeight
        val range = ChartMath.visibleRange(series, viewport)
        if (range.isEmpty()) return@Canvas
        val bounds = ChartMath.priceBounds(series, range, levels, viewport)
        val step = ChartMath.candleWidth(range, chartWidth) * 0.35f

        drawGrid(chartWidth, chartHeight)

        // Mèches et corps : vert si clôture ≥ ouverture, rouge sinon.
        for (i in range) {
            val candle = series.candles.getOrNull(i) ?: continue
            val x = ChartMath.xFor(i, range, chartWidth)
            val high = ChartMath.yFor(candle.high, bounds, chartHeight)
            val low = ChartMath.yFor(candle.low, bounds, chartHeight)
            val open = ChartMath.yFor(candle.open, bounds, chartHeight)
            val close = ChartMath.yFor(candle.close, bounds, chartHeight)
            val color = if (candle.close >= candle.open) Green else Red
            drawLine(color, Offset(x, high), Offset(x, low), strokeWidth = 1.2f)
            val top = minOf(open, close)
            val bottom = maxOf(open, close)
            drawRect(
                color = color,
                topLeft = Offset(x - step, top),
                size = androidx.compose.ui.geometry.Size(step * 2, maxOf(1f, bottom - top)),
            )
        }

        drawEma(series.ema9, range, bounds, chartWidth, chartHeight, Color(0xFF1E88E5))
        drawEma(series.ema21, range, bounds, chartWidth, chartHeight, Color(0xFFF9A825))
        drawEma(series.ema50, range, bounds, chartWidth, chartHeight, Color(0xFF8E24AA))
        drawEma(series.ema200, range, bounds, chartWidth, chartHeight, EMA200_COLOR)

        levels.forEach { level ->
            val y = ChartMath.yFor(level.price, bounds, chartHeight)
            drawLine(
                color = levelColor(level.role),
                start = Offset(0f, y),
                end = Offset(chartWidth, y),
                strokeWidth = 1f,
                pathEffect = androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(8f, 6f)),
            )
            drawLabel("${level.label} ${formatPrice(level.price)}", 2f, y - 3f, levelColor(level.role), 9f)
        }

        if (price != null) {
            val y = ChartMath.yFor(price, bounds, chartHeight)
            drawLine(Navy, Offset(0f, y), Offset(chartWidth, y), strokeWidth = 1.4f)
            drawRect(Navy, Offset(chartWidth, y - 7.dp.toPx()), androidx.compose.ui.geometry.Size(axisWidth, 14.dp.toPx()))
            drawLabel(formatPrice(price), chartWidth + 4f, y + 4f, Color.White, 10f)
        }

        // Axe des prix (4 graduations) et axe du temps (première / dernière bougie).
        val span = bounds.endInclusive - bounds.start
        for (k in 0..3) {
            val value = bounds.start + span * k / 3.0
            val y = ChartMath.yFor(value, bounds, chartHeight)
            drawLabel(String.format(Locale.FRANCE, "%.2f", value), chartWidth + 4f, y + 4f, Muted, 9f)
        }
        val first = series.candles.getOrNull(range.first)
        val last = series.candles.getOrNull(range.last)
        if (first != null && last != null) {
            drawLabel(clockLabel(first.epochSeconds), 2f, chartHeight + 12.dp.toPx(), Muted, 9f)
            drawLabel(clockLabel(last.epochSeconds), chartWidth - 34.dp.toPx(), chartHeight + 12.dp.toPx(), Muted, 9f)
        }
    }
}

private fun DrawScope.drawGrid(chartWidth: Float, chartHeight: Float) {
    val grid = Color(0xFFE3EAF4)
    for (k in 0..3) {
        val y = chartHeight * k / 3f
        drawLine(grid, Offset(0f, y), Offset(chartWidth, y), strokeWidth = 1f)
    }
    drawLine(grid, Offset(chartWidth, 0f), Offset(chartWidth, chartHeight), strokeWidth = 1f)
}

private fun DrawScope.drawEma(
    values: List<Double?>,
    range: IntRange,
    bounds: ClosedFloatingPointRange<Double>,
    chartWidth: Float,
    chartHeight: Float,
    color: Color,
) {
    val path = Path()
    var started = false
    for (i in range) {
        val value = values.getOrNull(i) ?: continue
        val x = ChartMath.xFor(i, range, chartWidth)
        val y = ChartMath.yFor(value, bounds, chartHeight)
        if (!started) {
            path.moveTo(x, y)
            started = true
        } else {
            path.lineTo(x, y)
        }
    }
    if (started) drawPath(path, color, style = Stroke(width = 1.6f))
}

private fun DrawScope.drawLabel(text: String, x: Float, y: Float, color: Color, sizeSp: Float) {
    val paint = android.graphics.Paint().apply {
        this.color = android.graphics.Color.argb(
            (color.alpha * 255).toInt(), (color.red * 255).toInt(),
            (color.green * 255).toInt(), (color.blue * 255).toInt(),
        )
        textSize = sizeSp * density
        isAntiAlias = true
    }
    drawContext.canvas.nativeCanvas.drawText(text, x, y, paint)
}

private fun clockLabel(epochSeconds: Long): String =
    SimpleDateFormat("HH:mm", Locale.FRANCE).format(Date(epochSeconds * 1000))

private val ViewportSaver = androidx.compose.runtime.saveable.Saver<ChartMath.Viewport, List<Any>>(
    save = { listOf(it.visibleCount, it.panFromLatest, it.verticalZoom, it.verticalShift) },
    restore = {
        ChartMath.Viewport(
            visibleCount = it[0] as Int,
            panFromLatest = it[1] as Int,
            verticalZoom = it[2] as Float,
            verticalShift = it[3] as Float,
        )
    },
)
