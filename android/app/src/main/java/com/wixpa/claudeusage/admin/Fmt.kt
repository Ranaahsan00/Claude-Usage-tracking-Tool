package com.wixpa.claudeusage.admin

import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.roundToLong

// Same wording and rounding as the desktop dashboard (src/renderer/app.js).
object Fmt {
    private val zone: ZoneId get() = ZoneId.systemDefault()

    /** Milliseconds for the timestamps Supabase sends ("2026-12-05T15:00:00.13+00:00", "2026-12-05"). */
    fun ts(s: String?): Long? {
        if (s.isNullOrBlank() || s == "null") return null
        return try {
            OffsetDateTime.parse(s).toInstant().toEpochMilli()
        } catch (_: Exception) {
            try {
                var x = s.trim().replace(' ', 'T')
                if (Regex("[+-]\\d\\d$").containsMatchIn(x)) x += ":00"
                OffsetDateTime.parse(x).toInstant().toEpochMilli()
            } catch (_: Exception) {
                try { Instant.parse(s).toEpochMilli() } catch (_: Exception) {
                    try { LocalDate.parse(s.take(10)).atStartOfDay(zone).toInstant().toEpochMilli() } catch (_: Exception) { null }
                }
            }
        }
    }

    fun tok(v: Double): String {
        val n = v
        return when {
            n >= 1e9 -> String.format(Locale.US, "%.2fB", n / 1e9)
            n >= 1e6 -> if (n >= 1e8) "${(n / 1e6).roundToLong()}M" else String.format(Locale.US, "%.1fM", n / 1e6)
            n >= 1e3 -> if (n >= 1e5) "${(n / 1e3).roundToLong()}K" else String.format(Locale.US, "%.1fK", n / 1e3)
            else -> n.roundToLong().toString()
        }
    }

    fun pct(p: Double): String =
        if (p >= 10 || p == 0.0) "${Math.round(p)}%" else String.format(Locale.US, "%.1f%%", p)

    fun small(x: Double): String = when {
        x == 0.0 -> "0%"
        x < 0.01 -> "<0.01%"
        x < 1 -> String.format(Locale.US, "%.2f%%", x)
        x < 10 -> String.format(Locale.US, "%.1f%%", x)
        else -> "${Math.round(x)}%"
    }

    fun num(n: Number): String = String.format(Locale.getDefault(), "%,d", n.toLong())

    fun ago(t: Long?): String {
        if (t == null) return "never"
        val s = ((System.currentTimeMillis() - t) / 1000).coerceAtLeast(0)
        return when {
            s < 60 -> "${s}s ago"
            s < 3600 -> "${Math.round(s / 60.0)}m ago"
            s < 86400 -> "${Math.round(s / 3600.0)}h ago"
            else -> "${Math.round(s / 86400.0)}d ago"
        }
    }

    fun inTime(t: Long?): String {
        if (t == null) return ""
        val s = (t - System.currentTimeMillis()) / 1000
        if (s <= 0) return "resets now"
        val d = s / 86400; val h = (s % 86400) / 3600; val m = (s % 3600) / 60
        return "resets in " + if (d > 0) "${d}d ${h}h" else if (h > 0) "${h}h ${m}m" else "${m}m"
    }

    private val dtF = DateTimeFormatter.ofPattern("MMM d, h:mm a", Locale.getDefault())
    private val timeF = DateTimeFormatter.ofPattern("h:mm a", Locale.getDefault())
    private val timeSF = DateTimeFormatter.ofPattern("h:mm:ss a", Locale.getDefault())
    private val dayF = DateTimeFormatter.ofPattern("EEE, MMM d, yyyy", Locale.getDefault())
    private val longDayF = DateTimeFormatter.ofPattern("EEEE, d MMMM yyyy", Locale.getDefault())
    private val shortF = DateTimeFormatter.ofPattern("MMM d", Locale.getDefault())
    private val isoF = DateTimeFormatter.ISO_LOCAL_DATE

    private fun zdt(t: Long) = Instant.ofEpochMilli(t).atZone(zone)
    fun dt(t: Long?): String = if (t == null) "—" else dtF.format(zdt(t))
    fun time(t: Long, sec: Boolean = false): String = (if (sec) timeSF else timeF).format(zdt(t))
    fun day(t: Long): String = dayF.format(zdt(t))
    fun longDay(t: Long): String = longDayF.format(zdt(t))
    fun short(d: LocalDate): String = shortF.format(d)
    fun iso(d: LocalDate): String = isoF.format(d)

    fun dur(ms: Long): String {
        val s = Math.round(ms / 1000.0)
        return when {
            s < 60 -> "${s}s"
            s < 3600 -> "${Math.round(s / 60.0)}m"
            else -> "${s / 3600}h ${Math.round((s % 3600) / 60.0)}m"
        }
    }

    fun hourLabel(h: Int): String = when {
        h == 0 -> "12a"; h < 12 -> "${h}a"; h == 12 -> "12p"; else -> "${h - 12}p"
    }

    private val modelRe = Regex("^claude-([a-z]+)-(\\d+)(?:-(\\d{1,2}))?(?:-|$)")
    fun modelLabel(m: String?): String {
        val mm = modelRe.find(m ?: "") ?: return if (m.isNullOrEmpty()) "unknown" else m
        val f = mm.groupValues[1]
        return f.replaceFirstChar { it.uppercase() } + " " + mm.groupValues[2] + (if (mm.groupValues[3].isNotEmpty()) "." + mm.groupValues[3] else "")
    }
    fun family(m: String?): String = Regex("claude-([a-z]+)").find(m ?: "")?.groupValues?.get(1) ?: "other"
    fun isFable(m: String?): Boolean = Regex("claude-(fable|mythos)").containsMatchIn(m ?: "")

    fun typeLabel(src: String?, kind: String?): String = when {
        kind == "cloud" -> "Desktop · Cloud"
        src == "desktop" -> "Desktop · Local"
        src == "cli" -> "Terminal (CLI)"
        src == "sdk" -> "SDK / script"
        src.isNullOrEmpty() -> "—"
        else -> src
    }

    fun tierLabel(t: String?): String = if (t.isNullOrEmpty()) "" else t.replace(Regex("^default_claude_"), "").replace('_', ' ')

    private val bucketNames = mapOf(
        "five_hour" to "Current 5-hour session", "seven_day" to "Weekly · all models", "seven_day_opus" to "Weekly · Opus",
        "seven_day_sonnet" to "Weekly · Sonnet", "seven_day_fable" to "Weekly · Fable", "seven_day_oauth_apps" to "Weekly · apps",
    )
    fun bucketName(k: String): String = bucketNames[k] ?: k.replace('_', ' ').replaceFirstChar { it.uppercase() }
    /** Anthropic also sends limits under internal names: they get no card. */
    fun knownLimit(k: String): Boolean = k in bucketNames || k.startsWith("five_hour") || k.startsWith("seven_day")

    fun initials(n: String?): String =
        (n ?: "?").trim().split(Regex("\\s+")).mapNotNull { it.firstOrNull()?.toString() }.joinToString("").take(2).uppercase().ifEmpty { "?" }

    fun platformLabel(p: String?): String = when {
        p.isNullOrEmpty() -> ""
        p.contains("darwin") -> "macOS"
        p.contains("win32") -> "Windows"
        p.contains("linux") -> "Linux"
        else -> p
    }

    fun brief(x: String): String {
        val t = x.replace(Regex("\\s+"), " ")
        return if (t.length > 180) t.take(180).trimEnd() + "…" else t
    }

}

/**
 * What the person typed, without the notes Claude's apps add around it
 * (same rules as src/shared/cleanprompt.js).
 */
object CleanPrompt {
    private const val ATTR = "(?:\\s[^>]*)?"
    private const val OWN = "(?:system-reminder|local-command-[a-z]+|ide_[a-z_]+|command-message|artifact-[a-z-]+|task-notification|side-sessions-event|ci-monitor-event|desktop-app-[a-z-]+|user-prompt-submit-hook|tools-used-before-summary|untrusted-document-[a-z0-9-]+)"
    private const val LIKE = "(?:[a-z]+[-_])+(?:context|reminder|event|notification)"
    private val own = Regex("<($OWN)$ATTR(?<!/)>[\\s\\S]*?</\\1>")
    private val single = Regex("<$OWN$ATTR/>")
    private val head = Regex("^\\s*<($LIKE)$ATTR(?<!/)>[\\s\\S]*?</\\1>")
    private val likeName = Regex("^$LIKE$")
    private val closeAtEnd = Regex("</([a-z][a-z_-]*)>\\s*$")
    private val cutOff = Regex("^\\s*<(?:$OWN|$LIKE)$ATTR>[\\s\\S]*…\\[\\d+ more characters]$")

    // the JS tail pattern, written out by hand: a regex with a repeated group can overflow
    // the stack on long prompts on Android
    private fun stripTail(t: String): String? {
        val m = closeAtEnd.find(t) ?: return null
        val name = m.groupValues[1]
        if (!likeName.matches(name)) return null
        val close = m.range.first
        var i = t.lastIndexOf("<$name", close - 1)
        while (i >= 0) {
            val c = t.getOrNull(i + name.length + 1)
            if (c == '>' || (c != null && c.isWhitespace())) break
            i = if (i == 0) -1 else t.lastIndexOf("<$name", i - 1)
        }
        if (i < 0) return null
        val gt = t.indexOf('>', i)
        if (gt < 0 || gt > close || t[gt - 1] == '/') return null
        return t.substring(0, i)
    }

    fun clean(text: String?): String {
        var t = own.replace(text ?: "", "")
        t = single.replace(t, "")
        while (true) { val n = head.replaceFirst(t, ""); if (n == t) break; t = n }
        while (true) { val n = stripTail(t) ?: break; t = n }
        t = cutOff.replace(t, "")
        t = t.replace(Regex("</?pasted_content[^>]*>"), "").replace(Regex("\\[Image: (?:source|original)[^\\]]*]"), "")
        return t.replace(Regex("[ \\t]+\\n"), "\n").replace(Regex("\\n{3,}"), "\n\n").trim()
    }

    fun typed(x: String?): String? = if (x.isNullOrEmpty()) x else clean(x).ifEmpty { "(no text typed)" }
}
