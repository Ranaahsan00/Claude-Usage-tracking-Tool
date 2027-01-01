package com.wixpa.claudeusage.admin

import androidx.compose.foundation.layout.heightIn

import androidx.compose.foundation.layout.PaddingValues

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

val muted @Composable get() = MaterialTheme.colorScheme.onSurfaceVariant

@Composable
fun Card(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Surface(modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant), shadowElevation = 1.dp) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
    }
}

@Composable
fun H2(text: String, sub: String? = null) {
    Column {
        Text(text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
        if (sub != null) Text(sub, color = muted, fontSize = 12.sp)
    }
}

@Composable
fun Small(text: String, color: Color = muted, bold: Boolean = false, maxLines: Int = Int.MAX_VALUE, modifier: Modifier = Modifier) =
    Text(text, modifier, color = color, fontSize = 12.sp, fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Normal, maxLines = maxLines, overflow = TextOverflow.Ellipsis)

@Composable
fun Pill(text: String, color: Color = muted, filled: Boolean = false) {
    Box(Modifier.background(if (filled) color else color.copy(alpha = 0.12f), RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 2.dp)) {
        Text(text, color = if (filled) Color.White else color, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

@Composable
fun ModelPill(model: String?, p: Palette) = Pill(Fmt.modelLabel(model), p.model(model).c())

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Pills(content: @Composable () -> Unit) =
    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) { content() }

@Composable
fun Swatch(color: Long, size: Int = 10) = Swatch(color.c(), size)

@Composable
fun Swatch(color: Color, size: Int = 10) = Box(Modifier.size(size.dp).background(color, CircleShape))

@Composable
fun StatusDot(state: String) {
    val c = when (state) { "on" -> Color(0xFF22A35A); "rev" -> Color(0xFFB0153A); else -> Color(0xFF9AA0A6) }
    Box(Modifier.size(8.dp).background(c, CircleShape))
}

@Composable
fun Notice(text: String, bad: Boolean = true) {
    val c = if (bad) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary
    Box(Modifier.fillMaxWidth().background(c.copy(alpha = 0.10f), RoundedCornerShape(12.dp)).padding(12.dp)) {
        Text(text, color = c, fontSize = 13.sp)
    }
}

@Composable
fun Empty(text: String) = Box(Modifier.fillMaxWidth().padding(vertical = 18.dp), contentAlignment = Alignment.Center) {
    Text(text, color = muted, fontSize = 13.sp)
}

@Composable
fun KV(k: String, v: String) {
    Row(Modifier.fillMaxWidth()) {
        Text(k, color = muted, fontSize = 13.sp, modifier = Modifier.width(120.dp))
        Text(v, fontSize = 13.sp, modifier = Modifier.weight(1f))
    }
}

/** a small choice button that opens a list */
@Composable
fun Picker(label: String, options: List<Pair<String, String>>, value: String, modifier: Modifier = Modifier, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        OutlinedButton(onClick = { open = true }, shape = RoundedCornerShape(10.dp), contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp), modifier = Modifier.heightIn(min = 36.dp)) {
            Text((options.find { it.first == value }?.second ?: label) + "  ▾", fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            for ((k, l) in options) DropdownMenuItem(text = { Text(l, fontWeight = if (k == value) FontWeight.Bold else FontWeight.Normal) }, onClick = { open = false; onPick(k) })
        }
    }
}

@Composable
fun Seg(options: List<Pair<String, String>>, value: String, onPick: (String) -> Unit) {
    Row(Modifier.background(MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(10.dp)).padding(3.dp)) {
        for ((k, l) in options) {
            val on = k == value
            Box(Modifier.background(if (on) MaterialTheme.colorScheme.surface else Color.Transparent, RoundedCornerShape(8.dp))
                .clickable { onPick(k) }.padding(horizontal = 10.dp, vertical = 5.dp)) {
                Text(l, fontSize = 13.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.Normal)
            }
        }
    }
}

fun copy(ctx: Context, text: String) {
    ctx.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("code", text))
}

@Composable
fun Confirm(text: String, ok: String, danger: Boolean = false, onDone: (Boolean) -> Unit) {
    AlertDialog(onDismissRequest = { onDone(false) }, text = { Text(text) },
        confirmButton = {
            Button(onClick = { onDone(true) }, colors = if (danger) ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error) else ButtonDefaults.buttonColors()) { Text(ok) }
        },
        dismissButton = { TextButton(onClick = { onDone(false) }) { Text("Cancel") } })
}

@Composable
fun Ask(title: String, value: String, ok: String = "Save", onDone: (String?) -> Unit) {
    var v by remember { mutableStateOf(value) }
    AlertDialog(onDismissRequest = { onDone(null) }, title = { Text(title) },
        text = { OutlinedTextField(v, { v = it }, singleLine = true, modifier = Modifier.fillMaxWidth()) },
        confirmButton = { Button(onClick = { onDone(v.trim().ifEmpty { null }) }) { Text(ok) } },
        dismissButton = { TextButton(onClick = { onDone(null) }) { Text("Cancel") } })
}

/** a code to copy (setup code, team code, message) */
@Composable
fun CodeDialog(title: String, text: String, code: String, copyLabel: String, ctx: Context, onCopied: () -> Unit, onClose: () -> Unit) {
    AlertDialog(onDismissRequest = onClose, title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(text, fontSize = 14.sp)
                SelectionContainer {
                    Text(code, fontFamily = FontFamily.Monospace, fontSize = 12.sp,
                        modifier = Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(8.dp)).padding(10.dp))
                }
            }
        },
        confirmButton = { Button(onClick = { copy(ctx, code); onCopied() }) { Text(copyLabel) } },
        dismissButton = { TextButton(onClick = onClose) { Text("Close") } })
}

enum class Glyph { Overview, Sessions, Prompts, Team, Settings }

/** simple line icons, drawn like the desktop's SVG icons */
@Composable
fun TabIcon(g: Glyph, color: Color) {
    Canvas(Modifier.size(24.dp)) {
        val u = size.width / 24f
        val st = Stroke(1.8f * u, cap = StrokeCap.Round)
        fun p(x: Float, y: Float) = Offset(x * u, y * u)
        when (g) {
            Glyph.Overview -> {
                drawArc(color, 180f, 180f, false, p(4f, 7f), androidx.compose.ui.geometry.Size(16 * u, 16 * u), style = st)
                drawLine(color, p(12f, 15f), p(16f, 10f), st.width, StrokeCap.Round)
                drawCircle(color, 1.6f * u, p(12f, 15f))
            }
            Glyph.Sessions -> {
                drawCircle(color, 8 * u, p(12f, 12f), style = st)
                drawLine(color, p(12f, 7.5f), p(12f, 12f), st.width, StrokeCap.Round)
                drawLine(color, p(12f, 12f), p(15f, 14f), st.width, StrokeCap.Round)
            }
            Glyph.Prompts -> {
                val path = androidx.compose.ui.graphics.Path().apply {
                    moveTo(4.5f * u, 6.5f * u); lineTo(19.5f * u, 6.5f * u); lineTo(19.5f * u, 15.5f * u); lineTo(11.5f * u, 15.5f * u)
                    lineTo(7.5f * u, 19f * u); lineTo(7.5f * u, 15.5f * u); lineTo(4.5f * u, 15.5f * u); close()
                }
                drawPath(path, color, style = st)
                drawLine(color, p(8f, 10f), p(16f, 10f), st.width, StrokeCap.Round)
                drawLine(color, p(8f, 12.8f), p(13f, 12.8f), st.width, StrokeCap.Round)
            }
            Glyph.Team -> {
                drawCircle(color, 3 * u, p(9f, 9f), style = st)
                drawArc(color, 200f, 140f, false, p(3.5f, 14.5f), androidx.compose.ui.geometry.Size(11 * u, 9 * u), style = st)
                drawCircle(color, 2.3f * u, p(17f, 8f), style = st)
                drawArc(color, 220f, 110f, false, p(14f, 13f), androidx.compose.ui.geometry.Size(8 * u, 7 * u), style = st)
            }
            Glyph.Settings -> {
                drawLine(color, p(5f, 7f), p(14f, 7f), st.width, StrokeCap.Round); drawLine(color, p(18f, 7f), p(19f, 7f), st.width, StrokeCap.Round)
                drawLine(color, p(5f, 12f), p(8f, 12f), st.width, StrokeCap.Round); drawLine(color, p(12f, 12f), p(19f, 12f), st.width, StrokeCap.Round)
                drawLine(color, p(5f, 17f), p(16f, 17f), st.width, StrokeCap.Round)
                drawCircle(color, 2 * u, p(16f, 7f), style = st); drawCircle(color, 2 * u, p(10f, 12f), style = st)
            }
        }
    }
}

@Composable
fun Gap(h: Int = 8) = Spacer(Modifier.size(h.dp))

@Composable
fun Btn(text: String, primary: Boolean = false, danger: Boolean = false, enabled: Boolean = true, modifier: Modifier = Modifier, onClick: () -> Unit) {
    if (primary) Button(onClick, modifier, enabled = enabled, shape = RoundedCornerShape(10.dp)) { Text(text, fontSize = 13.sp) }
    else OutlinedButton(onClick, modifier, enabled = enabled, shape = RoundedCornerShape(10.dp),
        colors = if (danger) ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error) else ButtonDefaults.outlinedButtonColors()) { Text(text, fontSize = 13.sp) }
}
