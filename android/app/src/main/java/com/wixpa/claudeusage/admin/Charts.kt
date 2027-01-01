package com.wixpa.claudeusage.admin

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

// Plain, still charts: no animation.

/** instrument dial: 270° arc with ticks (gaugeSvg in app.js) */
@Composable
fun Gauge(pct: Double, color: Color, idle: Boolean, size: Dp = 84.dp) {
    val track = MaterialTheme.colorScheme.outlineVariant
    val tick = MaterialTheme.colorScheme.outline
    Canvas(Modifier.size(size)) {
        val s = this.size.minDimension
        val sw = s * 0.085f
        val r = s * 0.36f
        val c = Offset(s / 2, s / 2)
        val v = pct.coerceIn(0.0, 100.0).toFloat()
        val tl = Offset(c.x - r, c.y - r)
        drawArc(track, 135f, 270f, false, tl, Size(2 * r, 2 * r), style = Stroke(sw, cap = StrokeCap.Round))
        if (!idle && v > 0) drawArc(color, 135f, 270f * v / 100f, false, tl, Size(2 * r, 2 * r), style = Stroke(sw, cap = StrokeCap.Round))
        for (i in 0..20) {
            val a = Math.toRadians(135.0 + 13.5 * i)
            val r1 = s * 0.48f; val r2 = if (i % 5 == 0) s * 0.42f else s * 0.45f
            drawLine(tick, Offset(c.x + r1 * cos(a).toFloat(), c.y + r1 * sin(a).toFloat()), Offset(c.x + r2 * cos(a).toFloat(), c.y + r2 * sin(a).toFloat()), strokeWidth = if (i % 5 == 0) 2.2f else 1.2f)
        }
        if (!idle) {
            val na = Math.toRadians(135.0 + 2.7 * v)
            drawCircle(color, s * 0.05f, Offset(c.x + r * cos(na).toFloat(), c.y + r * sin(na).toFloat()))
            drawCircle(Color.White, s * 0.025f, Offset(c.x + r * cos(na).toFloat(), c.y + r * sin(na).toFloat()))
        }
    }
}

data class Part(val v: Double, val color: Color, val hatched: Boolean = false)

private fun DrawScope.hatch(x: Float, y: Float, w: Float, h: Float, color: Color) {
    drawRect(color.copy(alpha = 0.35f), Offset(x, y), Size(w, h))
    clipRect(x, y, x + w, y + h) {
        var i = -h
        while (i < w) { drawLine(color, Offset(x + i, y + h), Offset(x + i + h, y), strokeWidth = 2f); i += 7f }
    }
}

/** donut: each person's part of the weekly limit, the rest of 100% empty */
@Composable
fun PlanRing(parts: List<Part>, size: Dp = 132.dp) {
    val track = MaterialTheme.colorScheme.outlineVariant
    Canvas(Modifier.size(size)) {
        val s = this.size.minDimension
        val sw = s * 0.17f
        val r = s / 2 - sw / 2
        val tl = Offset(s / 2 - r, s / 2 - r)
        drawCircle(track, r, Offset(s / 2, s / 2), style = Stroke(sw))
        var start = -90f
        for (p in parts) {
            if (p.v <= 0) continue
            val sweep = min(360f - (start + 90f), (360 * p.v / 100).toFloat())
            if (sweep <= 0) break
            drawArc(if (p.hatched) p.color.copy(alpha = 0.55f) else p.color, start, max(0.5f, sweep - 1f), false, tl, Size(2 * r, 2 * r), style = Stroke(sw))
            start += sweep
        }
    }
}

/** a horizontal bar made of parts (% of 100) */
@Composable
fun StackBar(parts: List<Part>, height: Dp = 14.dp, modifier: Modifier = Modifier) {
    val track = MaterialTheme.colorScheme.outlineVariant
    Canvas(modifier.fillMaxWidth().height(height)) {
        val w = size.width; val h = size.height
        val clip = Path().apply { addRoundRect(androidx.compose.ui.geometry.RoundRect(0f, 0f, w, h, CornerRadius(h / 2))) }
        clipPath(clip) {
        drawRect(track)
        var x = 0f
        for (p in parts) {
            if (p.v <= 0) continue
            val pw = min(w - x, (w * p.v / 100).toFloat())
            if (pw <= 0) break
            if (p.hatched) hatch(x, 0f, pw, h, p.color) else drawRect(p.color, Offset(x, 0f), Size(pw, h))
            x += pw
        }
        }
    }
}

@Composable
fun Meter(fraction: Double, color: Color, height: Dp = 8.dp, modifier: Modifier = Modifier) =
    StackBar(listOf(Part(fraction * 100, color)), height, modifier)

/** per-day bars stacked by person, with a line for everyone */
@Composable
fun DailyChart(labels: List<String>, series: List<Pair<Color, List<Double>>>, lineColor: Color, fmt: (Double) -> String) {
    val tm = rememberTextMeasurer()
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val grid = MaterialTheme.colorScheme.outlineVariant
    Canvas(Modifier.fillMaxWidth().height(220.dp)) {
        val n = labels.size
        if (n == 0) return@Canvas
        val totals = (0 until n).map { i -> series.sumOf { it.second.getOrElse(i) { 0.0 } } }
        val top = max(1e-9, totals.maxOrNull() ?: 0.0)
        val left = 0f; val bottom = size.height - 22f; val chartH = bottom - 18f
        val colW = size.width / n
        for (g in 0..3) {
            val y = bottom - chartH * g / 3
            drawLine(grid, Offset(left, y), Offset(size.width, y), 1f)
        }
        drawText(tm, fmt(top), Offset(2f, 0f), TextStyle(fontSize = 10.sp, color = muted))
        for (i in 0 until n) {
            var y = bottom
            val bw = min(colW * 0.7f, 34.dp.toPx())
            val x = i * colW + (colW - bw) / 2
            for ((c, v) in series) {
                val hh = (chartH * (v.getOrElse(i) { 0.0 } / top)).toFloat()
                if (hh <= 0) continue
                drawRect(c, Offset(x, y - hh), Size(bw, hh))
                y -= hh
            }
        }
        val p = Path()
        for (i in 0 until n) {
            val x = i * colW + colW / 2; val y = bottom - (chartH * (totals[i] / top)).toFloat()
            if (i == 0) p.moveTo(x, y) else p.lineTo(x, y)
        }
        if (n > 1) drawPath(p, lineColor, style = Stroke(5f, cap = StrokeCap.Round))
        val every = max(1, (n + 6) / 7)
        for (i in 0 until n step every) {
            val r = tm.measure(labels[i], TextStyle(fontSize = 10.sp, color = muted))
            drawText(r, topLeft = Offset((i * colW + colW / 2 - r.size.width / 2).coerceIn(0f, size.width - r.size.width), bottom + 4f))
        }
    }
}

/** model mix donut with the biggest model in the middle */
@Composable
fun Donut(values: List<Pair<Color, Double>>, center: String, centerSub: String, size: Dp = 150.dp) {
    val tm = rememberTextMeasurer()
    val ink = MaterialTheme.colorScheme.onSurface
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val gap = MaterialTheme.colorScheme.surface
    Canvas(Modifier.size(size)) {
        val s = this.size.minDimension
        val tot = values.sumOf { it.second }
        if (tot <= 0) return@Canvas
        val sw = s * 0.18f; val r = s / 2 - sw / 2
        val tl = Offset(s / 2 - r, s / 2 - r)
        var a = -90f
        for ((c, v) in values) {
            val sweep = (360 * v / tot).toFloat()
            drawArc(c, a, sweep, false, tl, Size(2 * r, 2 * r), style = Stroke(sw))
            drawArc(gap, a + sweep - 0.6f, 1.2f, false, tl, Size(2 * r, 2 * r), style = Stroke(sw))
            a += sweep
        }
        val t1 = tm.measure(centerSub, TextStyle(fontSize = 11.sp, color = muted))
        val t2 = tm.measure(center, TextStyle(fontSize = 22.sp, color = ink, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold))
        drawText(t1, topLeft = Offset(s / 2 - t1.size.width / 2, s / 2 - t2.size.height / 2 - t1.size.height + 4))
        drawText(t2, topLeft = Offset(s / 2 - t2.size.width / 2, s / 2 - t2.size.height / 2 + 6))
    }
}

/** person × hour of day; office hours unshaded */
@Composable
fun HourHeat(rows: List<Pair<Color, DoubleArray>>, off: (Int) -> Boolean) {
    val tm = rememberTextMeasurer()
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val shadeC = MaterialTheme.colorScheme.outlineVariant
    val rowH = 18.dp
    Box(Modifier.fillMaxWidth().height(rowH * rows.size + 18.dp)) {
        Canvas(Modifier.fillMaxWidth().height(rowH * rows.size + 18.dp)) {
            val cw = size.width / 24
            val rh = rowH.toPx()
            val max = max(1e-9, rows.maxOfOrNull { it.second.maxOrNull() ?: 0.0 } ?: 0.0)
            for (h in 0 until 24) if (off(h)) drawRect(shadeC, Offset(h * cw, 0f), Size(cw, rh * rows.size))
            rows.forEachIndexed { r, (c, v) ->
                for (h in 0 until 24) {
                    if (v[h] <= 0) continue
                    val a = (0.15 + 0.85 * sqrt(v[h] / max)).toFloat()
                    drawRoundRect(c.copy(alpha = a), Offset(h * cw + 1.5f, r * rh + 2f), Size(cw - 3f, rh - 4f), CornerRadius(3f))
                }
            }
            for (h in 0 until 24 step 3) {
                val t = tm.measure(Fmt.hourLabel(h), TextStyle(fontSize = 9.sp, color = muted))
                drawText(t, topLeft = Offset(h * cw, rh * rows.size + 3f))
            }
        }
    }
}

/** the 24-hour strip of a session */
@Composable
fun HourStrip(hours: Set<Int>, off: (Int) -> Boolean, on: Color, offColor: Color) {
    val empty = MaterialTheme.colorScheme.outlineVariant
    Canvas(Modifier.fillMaxWidth().height(8.dp)) {
        val cw = size.width / 24
        for (h in 0 until 24) drawRect(if (h in hours) (if (off(h)) offColor else on) else empty, Offset(h * cw + 0.6f, 0f), Size(cw - 1.2f, size.height))
    }
}

/** the little charts at the bottom of the overview tiles */
@Composable
fun Spark(vals: List<Double>, color: Color, bars: Boolean, modifier: Modifier = Modifier) {
    Canvas(modifier.fillMaxWidth().height(30.dp)) {
        val v = if (vals.size < 2) listOf(0.0) + vals + listOf(0.0) else vals
        val mx = max(1e-9, v.maxOrNull() ?: 0.0)
        if (bars) {
            val w = size.width / v.size
            v.forEachIndexed { i, x ->
                val hh = max(2f, (size.height * 0.9f * (x / mx)).toFloat())
                drawRoundRect(color.copy(alpha = 0.75f), Offset(i * w + w * 0.18f, size.height - hh), Size(w * 0.64f, hh), CornerRadius(2f))
            }
        } else {
            val p = Path(); val fill = Path()
            v.forEachIndexed { i, x ->
                val px = size.width * i / (v.size - 1); val py = size.height - 3f - ((size.height - 6f) * (x / mx)).toFloat()
                if (i == 0) { p.moveTo(px, py); fill.moveTo(px, size.height); fill.lineTo(px, py) } else { p.lineTo(px, py); fill.lineTo(px, py) }
            }
            fill.lineTo(size.width, size.height); fill.close()
            drawPath(fill, color.copy(alpha = 0.16f))
            drawPath(p, color, style = Stroke(3.5f, cap = StrokeCap.Round))
        }
    }
}

@Composable
fun MiniRing(pct: Double, color: Color) {
    val track = MaterialTheme.colorScheme.outlineVariant
    Canvas(Modifier.size(34.dp)) {
        val sw = 6f; val r = size.minDimension / 2 - sw
        drawCircle(track, r, style = Stroke(sw))
        drawArc(color, -90f, (360 * pct.coerceIn(0.0, 100.0) / 100).toFloat(), false, Offset(center.x - r, center.y - r), Size(2 * r, 2 * r), style = Stroke(sw, cap = StrokeCap.Round))
    }
}
