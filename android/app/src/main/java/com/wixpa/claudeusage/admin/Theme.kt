package com.wixpa.claudeusage.admin

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.ui.graphics.Color

/** The six colour themes of the desktop dashboard (app.js, styles.css, theme3d.css). */
data class Palette(
    val id: String, val name: String, val swatch: List<Long>,
    val accent: Long, val accent2: Long, val good: Long, val warn: Long, val bad: Long,
    val ink: Long, val muted: Long, val card2: Long, val untracked: Long, val lineAccent: Long,
    val people: List<Long>, val models: Map<String, Long>,
) {
    fun model(m: String?): Long {
        val f = Fmt.family(m)
        return models[if (f == "mythos") "mythos" else f] ?: 0xFF7F8C8D
    }
}

private fun hx(vararg s: String) = s.map { (0xFF000000 or it.removePrefix("#").toLong(16)) }
private fun h(s: String) = 0xFF000000 or s.removePrefix("#").toLong(16)

val PALETTES = listOf(
    Palette("teal", "Teal & green", hx("#4cbf6f", "#179283", "#0b4466"), h("#0e9384"), h("#2f6fd6"), h("#18a06f"), h("#f0a030"), h("#e0582c"),
        h("#1b2c33"), h("#6f8288"), h("#f1f6f7"), h("#93a6ab"), h("#f07c2a"),
        hx("#14a38b", "#f07c2a", "#2f6fd6", "#6cc77f", "#e0b03a", "#8a5cf6", "#0b6e7a", "#e0582c", "#4598e6", "#3c9d5d", "#c75a12", "#1c5aa8"),
        mapOf("fable" to h("#f07c2a"), "mythos" to h("#c75a12"), "opus" to h("#1f9e8f"), "sonnet" to h("#2f6fd6"), "haiku" to h("#5bb36b"))),
    Palette("ocean", "Ocean blue", hx("#38bdf8", "#1d6fd1", "#141f55"), h("#1f7fe0"), h("#0d8fa0"), h("#13a3b3"), h("#f4a62a"), h("#e5484d"),
        h("#17223f"), h("#6c7896"), h("#eff3fb"), h("#98a3bd"), h("#f4a62a"),
        hx("#1f7fe0", "#f4a62a", "#13a3b3", "#7b8cff", "#e5484d", "#34c38f", "#0d4fa0", "#f07c2a", "#5cc8ff", "#8a5cf6", "#12927a", "#b0782a"),
        mapOf("fable" to h("#f4a62a"), "mythos" to h("#d9822b"), "opus" to h("#1f7fe0"), "sonnet" to h("#13a3b3"), "haiku" to h("#7b8cff"))),
    Palette("sunset", "Sunset", hx("#ffb347", "#ff6a5c", "#c2358f", "#5b2a86"), h("#e2533a"), h("#a8237a"), h("#f08a24"), h("#d9365f"), h("#8f1d6a"),
        h("#2e1a2c"), h("#8a6d80"), h("#fbf1f3"), h("#b39aa8"), h("#7b2ea5"),
        hx("#ed6b2f", "#7b2ea5", "#d9365f", "#f6b04a", "#5b3cc4", "#e85d9a", "#b8481e", "#9d7bff", "#c2358f", "#f08a24", "#4b2a86", "#ff7a8a"),
        mapOf("fable" to h("#7b2ea5"), "mythos" to h("#5b2a86"), "opus" to h("#ed6b2f"), "sonnet" to h("#d9365f"), "haiku" to h("#f6b04a"))),
    Palette("royal", "Royal purple & gold", hx("#f6c453", "#8b5cf6", "#2f1d74"), h("#6a3fe0"), h("#c98a12"), h("#7c4dff"), h("#e0a32a"), h("#d6336c"),
        h("#221a3f"), h("#7a7196"), h("#f3f0fb"), h("#a9a1c2"), h("#e0a32a"),
        hx("#6a3fe0", "#e0a32a", "#a21caf", "#3f8fe0", "#d0761a", "#7e4ae0", "#1fa38b", "#d6336c", "#c4a1ff", "#9a6a0c", "#3f3fbf", "#e879f9"),
        mapOf("fable" to h("#e0a32a"), "mythos" to h("#c98a12"), "opus" to h("#6a3fe0"), "sonnet" to h("#a21caf"), "haiku" to h("#3f8fe0"))),
    Palette("crimson", "Crimson, olive & white", hx("#b0233f", "#6e0c24", "#4b5a16"), h("#b0153a"), h("#66771f"), h("#66771f"), h("#d08a10"), h("#b0153a"),
        h("#2a1a1d"), h("#85767a"), h("#f7f2f3"), h("#a39497"), h("#66771f"),
        hx("#b0153a", "#66771f", "#2f5d7c", "#c98a12", "#7b3f6e", "#3e7f6b", "#e0607e", "#9aae45", "#5a6270", "#a0522d", "#45520f", "#7a0c26"),
        mapOf("fable" to h("#b0153a"), "mythos" to h("#7a0c26"), "opus" to h("#66771f"), "sonnet" to h("#2f5d7c"), "haiku" to h("#c98a12"))),
    Palette("graphite", "Graphite & lime", hx("#c6f36b", "#4b5563", "#0e0f11"), h("#79b31f"), h("#2b86c5"), h("#79b31f"), h("#e3a325"), h("#e5484d"),
        h("#1d2126"), h("#737b85"), h("#f0f2f4"), h("#a3aab2"), h("#79b31f"),
        hx("#79b31f", "#2b86c5", "#e3a325", "#e5484d", "#8a96a6", "#5f9a17", "#7dd3fc", "#c75a12", "#4a5360", "#b5e86b", "#1c5aa8", "#a3aab2"),
        mapOf("fable" to h("#e5484d"), "mythos" to h("#b5303b"), "opus" to h("#79b31f"), "sonnet" to h("#2b86c5"), "haiku" to h("#e3a325"))),
)

fun palette(id: String) = PALETTES.find { it.id == id } ?: PALETTES.first { it.id == "sunset" }

fun Long.c() = Color(this)

/** lighter shades for more models of the same family (shade() in app.js) */
fun shade(c: Long, i: Int): Long {
    if (i == 0) return c
    val f = min(0.65, 0.22 * i)
    fun ch(s: Int): Long { val v = (c shr s) and 255; return Math.round(v + (255 - v) * f) }
    return 0xFF000000 or (ch(16) shl 16) or (ch(8) shl 8) or ch(0)
}
private fun min(a: Double, b: Double) = if (a < b) a else b

fun scheme(p: Palette, dark: Boolean): ColorScheme =
    if (dark) darkColorScheme(
        primary = Color(p.accent), secondary = Color(p.accent2), error = Color(p.bad),
        background = Color(0xFF15131A), surface = Color(0xFF1E1B24), surfaceVariant = Color(0xFF2A2631),
        onBackground = Color(0xFFEDE8F0), onSurface = Color(0xFFEDE8F0), onSurfaceVariant = Color(0xFFB7AEBD),
        outline = Color(0xFF4A4452), outlineVariant = Color(0xFF3A3441),
        primaryContainer = Color(p.accent).copy(alpha = 0.22f), onPrimaryContainer = Color(0xFFEDE8F0),
        secondaryContainer = Color(p.accent).copy(alpha = 0.22f), onSecondaryContainer = Color(0xFFEDE8F0),
        surfaceContainer = Color(0xFF1E1B24), surfaceContainerLow = Color(0xFF1E1B24), surfaceContainerHigh = Color(0xFF26222D), surfaceContainerHighest = Color(0xFF2A2631),
    ) else lightColorScheme(
        primary = Color(p.accent), secondary = Color(p.accent2), error = Color(p.bad),
        background = Color(p.card2), surface = Color.White, surfaceVariant = Color(p.card2),
        onBackground = Color(p.ink), onSurface = Color(p.ink), onSurfaceVariant = Color(p.muted),
        outline = Color(p.ink).copy(alpha = 0.18f), outlineVariant = Color(p.ink).copy(alpha = 0.09f),
        primaryContainer = Color(p.accent).copy(alpha = 0.14f), onPrimaryContainer = Color(p.ink),
        secondaryContainer = Color(p.accent).copy(alpha = 0.16f), onSecondaryContainer = Color(p.ink),
        surfaceContainer = Color.White, surfaceContainerLow = Color.White, surfaceContainerHigh = Color.White, surfaceContainerHighest = Color(p.card2),
    )
