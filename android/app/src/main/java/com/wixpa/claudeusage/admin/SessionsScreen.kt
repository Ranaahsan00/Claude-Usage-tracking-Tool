package com.wixpa.claudeusage.admin

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId

private fun AppState.sessionOff(s: JSONObject): Boolean {
    if (s.optJSONArray("hours").strs().any { work.offHour(it.toDoubleOrNull()?.toInt() ?: -1) }) return true
    val z = ZoneId.systemDefault()
    return work.offDays.isNotEmpty() && listOf(s.time("first_ts"), s.time("last_ts")).any { t -> t != null && (Instant.ofEpochMilli(t).atZone(z).dayOfWeek.value % 7) in work.offDays }
}

@Composable
fun SessionsScreen(st: AppState, open: (JSONObject) -> Unit) {
    val d = st.data
    if (d == null) { Empty("Loading…"); return }
    val p = st.palette
    var dev by remember { mutableStateOf("") }
    var model by remember { mutableStateOf("") }
    var kind by remember { mutableStateOf("") }
    var q by remember { mutableStateOf("") }
    var offOnly by remember { mutableStateOf(false) }
    val models = (d.j.arr("by_model").map { it.optString("model") } + d.sessions.flatMap { it.optJSONObject("models")?.keys()?.asSequence()?.toList() ?: emptyList() }).distinct()
    val rows = d.sessions.filter { s ->
        val ms = s.optJSONObject("models")?.keys()?.asSequence()?.toList() ?: emptyList()
        (dev.isEmpty() || s.optString("device_id") == dev) &&
            (model != "__fable" || ms.any { Fmt.isFable(it) }) && (model.isEmpty() || model == "__fable" || model in ms) &&
            (kind.isEmpty() || "${s.optString("source")}/${s.str("kind") ?: "local"}" == kind || (kind == "desktop/cloud" && s.optString("kind") == "cloud")) &&
            (q.isBlank() || (s.str("project") ?: "").lowercase().contains(q.trim().lowercase())) &&
            (!offOnly || st.sessionOff(s))
    }
    LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        item {
            Card {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Picker("Everyone", listOf("" to "Everyone") + d.devices.map { it.id to it.name }, dev, Modifier.weight(1f)) { dev = it }
                    Picker("All models", listOf("" to "All models", "__fable" to "Any Fable / Mythos") + models.map { it to Fmt.modelLabel(it) }, model, Modifier.weight(1f)) { model = it }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Picker("All types", listOf("" to "All types", "cli/local" to "Terminal (CLI)", "desktop/local" to "Desktop · Local", "desktop/cloud" to "Desktop · Cloud", "sdk/local" to "SDK / script"), kind) { kind = it }
                    Checkbox(offOnly, { offOnly = it }); Small("off-hours only")
                }
                OutlinedTextField(q, { q = it }, placeholder = { Text("Search project") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Small("${rows.size} session(s). Tap one to see every prompt and response.")
            }
        }
        if (rows.isEmpty()) item { Empty("No sessions match.") }
        items(rows, key = { it.optString("session_id") + it.optString("device_id") }) { s ->
            val cloud = s.optString("kind") == "cloud"
            Card(Modifier.clickable { open(s) }) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Swatch(d.color(s.str("device_id"))); Gap(6)
                    Text(d.name(s.str("device_id")), fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(if (cloud) d.cloudPct(s.optString("session_id")).let { if (it > 0) "≈ " + Fmt.small(it) else "n/a" } else d.limit(s.num("cost")), fontWeight = FontWeight.Bold)
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(s.str("project") ?: "—", fontSize = 14.sp, modifier = Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis)
                    if (st.sessionOff(s)) Pill("off-hours", MaterialTheme.colorScheme.error)
                }
                Small("${Fmt.typeLabel(s.str("source"), s.str("kind"))} · ${Fmt.dt(s.time("first_ts"))} → ${Fmt.dt(s.time("last_ts"))}")
                Small("${if (s.num("prompts") > 0) Fmt.num(s.num("prompts")) else "—"} prompts · ${Fmt.num(s.num("n"))} responses · " +
                    (if (cloud && s.num("tok") == 0.0) "tokens n/a" else Fmt.tok(s.num("tok")) + " tokens"))
                HourStrip(s.optJSONArray("hours").strs().mapNotNull { it.toDoubleOrNull()?.toInt() }.toSet(), { st.work.offHour(it) }, MaterialTheme.colorScheme.primary, MaterialTheme.colorScheme.error)
                val ms = s.optJSONObject("models")?.keys()?.asSequence()?.toList() ?: emptyList()
                if (ms.isNotEmpty()) Pills { for (m in ms) ModelPill(m, p) }
            }
        }
        item { Gap(10) }
    }
}

private data class Turn(val t: Long, val calls: List<JSONObject>, val prompt: Boolean, val x: String?) {
    val cost get() = calls.sumOf { it.num("cost") }
    val tok get() = calls.sumOf { it.num("i") + it.num("o") + it.num("cw") + it.num("cr") }
    val end get() = calls.lastOrNull()?.let { Fmt.ts(it.optString("t")) } ?: t
    val models get() = calls.map { it.optString("m") }.distinct()
}

/** Session timeline: every prompt and the model responses that followed it. */
@Composable
fun SessionDetail(st: AppState, s: JSONObject, close: () -> Unit) {
    val d = st.data ?: return close()
    val p = st.palette
    var det by remember { mutableStateOf<JSONObject?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    var openTurn by remember { mutableStateOf(-1) }
    LaunchedEffect(s) {
        st.fetch({ st.api.obj("admin_session_detail", JSONObject().put("p_session_id", s.optString("session_id")).put("p_tz", ZoneId.systemDefault().id)) },
            { det = it }, { err = if (Regex("admin_session_detail|function", RegexOption.IGNORE_CASE).containsMatchIn(it)) "Update the database first: run the new supabase/schema.sql in Supabase → SQL Editor." else it })
    }
    val heading = "${s.str("project") ?: "Session"} · ${d.name(s.str("device_id"))}"
    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(heading, fontWeight = FontWeight.Bold, fontSize = 17.sp, modifier = Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis)
            TextButton(onClick = close) { Text("Close") }
        }
        val j = det
        if (j == null) { Empty(err ?: "Loading timeline…"); return@Column }
        val calls = j.arr("calls").filter { Fmt.ts(it.optString("t")) != null }.sortedBy { Fmt.ts(it.optString("t")) }
        val plist = j.arr("prompts").mapNotNull { x -> Fmt.ts(x.optString("t"))?.let { it to CleanPrompt.typed(x.str("x")) } }.sortedBy { it.first }
        val turns = ArrayList<Turn>()
        if (plist.isNotEmpty()) {
            var k = 0
            val pre = ArrayList<JSONObject>()
            while (k < calls.size && Fmt.ts(calls[k].optString("t"))!! < plist[0].first) pre.add(calls[k++])
            if (pre.isNotEmpty()) turns.add(Turn(Fmt.ts(pre[0].optString("t"))!!, pre, false, null))
            plist.forEachIndexed { i, (t, x) ->
                val end = if (i + 1 < plist.size) plist[i + 1].first else Long.MAX_VALUE
                val cs = ArrayList<JSONObject>()
                while (k < calls.size && Fmt.ts(calls[k].optString("t"))!! < end) cs.add(calls[k++])
                turns.add(Turn(t, cs, true, x))
            }
        } else {
            // no prompt times (older tracker / cloud): group bursts of activity
            var cur: MutableList<JSONObject>? = null; var start = 0L; var last = 0L
            for (c in calls) {
                val t = Fmt.ts(c.optString("t"))!!
                if (cur != null && t - last < 5 * 60 * 1000) cur.add(c) else { cur?.let { turns.add(Turn(start, it, false, null)) }; cur = arrayListOf(c); start = t }
                last = t
            }
            cur?.let { turns.add(Turn(start, it, false, null)) }
        }
        val totCost = calls.sumOf { it.num("cost") }
        val totTok = calls.sumOf { it.num("i") + it.num("o") + it.num("cw") + it.num("cr") }
        val offTurns = turns.count { st.work.offTime(it.t) }
        val first = listOfNotNull(plist.firstOrNull()?.first, calls.firstOrNull()?.let { Fmt.ts(it.optString("t")) }).minOrNull()
        val last = listOfNotNull(plist.lastOrNull()?.first, calls.lastOrNull()?.let { Fmt.ts(it.optString("t")) }).maxOrNull()
        LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            item {
                Card {
                    KV("Employee", d.name(s.str("device_id")))
                    KV("Project · type", "${s.str("project") ?: "—"} · ${Fmt.typeLabel(s.str("source"), s.str("kind"))}")
                    KV("First → last", if (first != null && last != null) "${Fmt.day(first)} ${Fmt.time(first)} → ${Fmt.day(last)} ${Fmt.time(last)}" else "—")
                    KV("Prompts", if (plist.isNotEmpty()) Fmt.num(plist.size) + (if (offTurns > 0) " · $offTurns outside office hours" else "") else "not available: a cloud session keeps its prompts on the servers of Anthropic")
                    KV("Model responses", "${Fmt.num(calls.size)} · ${Fmt.tok(totTok)} tokens · ≈ ${d.limit(totCost)} of a weekly limit")
                    Small("Times are your local time (${ZoneId.systemDefault().id}). Tap an entry to see the whole prompt and each model response. Prompts sent before you turned prompt text on have no text.")
                }
            }
            if (turns.isEmpty()) item { Empty("Nothing recorded for this session in the database.") }
            var day = ""
            turns.take(3000).forEachIndexed { i, t ->
                val dk = Fmt.day(t.t)
                if (dk != day) {
                    day = dk
                    val dayTurns = turns.filter { Fmt.day(it.t) == dk }
                    item(key = "day$i") {
                        Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(dk, fontWeight = FontWeight.Bold)
                            Gap(6); Small("· ${dayTurns.count { it.prompt }} prompt(s) · ${d.limit(dayTurns.sumOf { it.cost })} of the limit")
                        }
                    }
                }
                item(key = "t$i") {
                    val off = st.work.offTime(t.t)
                    Card(Modifier.clickable { openTurn = if (openTurn == i) -1 else i }) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(Fmt.time(t.t, true), fontFamily = FontFamily.Monospace, fontSize = 12.sp, modifier = Modifier.width(92.dp))
                            if (off) Pill("off-hours", MaterialTheme.colorScheme.error)
                            Box(Modifier.weight(1f))
                            Text(d.limit(t.cost), fontWeight = FontWeight.Bold, fontSize = 13.sp)
                        }
                        if (t.prompt) {
                            if (t.x != null) { if (openTurn == i) SelectionContainer { Text(t.x, fontSize = 14.sp) } else Text(Fmt.brief(t.x), fontSize = 14.sp) } else Small("Prompt (text not recorded)")
                        } else Small(if (plist.isNotEmpty()) "Before first recorded prompt" else "Activity")
                        Small("${t.calls.size} responses · took ${if (t.calls.isNotEmpty()) Fmt.dur(t.end - t.t) else "—"} · ${Fmt.tok(t.tok)} tokens")
                        if (t.models.isNotEmpty()) Pills { for (m in t.models) ModelPill(m, p) } else Small("no response")
                        if (openTurn == i) {
                            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                            if (t.calls.isEmpty()) Small("No model response after this prompt.")
                            for (c in t.calls.take(500)) Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(Fmt.time(Fmt.ts(c.optString("t"))!!, true), fontFamily = FontFamily.Monospace, fontSize = 11.sp, modifier = Modifier.width(84.dp))
                                ModelPill(c.optString("m"), p)
                                if (c.bool("sc")) { Gap(3); Pill("subagent") }
                                Gap(6)
                                Small("${Fmt.tok(c.num("i") + c.num("cw"))} in · ${Fmt.tok(c.num("o"))} out · ${Fmt.tok(c.num("cr"))} cached · ${d.limit(c.num("cost"))}", modifier = Modifier.weight(1f))
                            }
                            if (t.calls.size > 500) Small("First 500 shown.")
                        }
                    }
                }
            }
            if (turns.size > 3000) item { Small("Showing the first 3,000 entries.") }
            item { Gap(12) }
        }
    }
}
