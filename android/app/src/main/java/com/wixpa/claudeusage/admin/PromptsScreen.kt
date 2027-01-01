package com.wixpa.claudeusage.admin

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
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
import kotlinx.coroutines.delay

@Composable
fun PromptsScreen(st: AppState) {
    val d = st.data
    val p = st.palette
    var opened by remember { mutableStateOf(setOf<String>()) }
    var q by remember { mutableStateOf(st.pQuery) }
    LaunchedEffect(q) { if (q != st.pQuery) { delay(350); st.pQuery = q; st.loadPrompts(true) } }
    LaunchedEffect(Unit) { if (st.prompts.isEmpty()) st.loadPrompts(true) }
    val textOn = d?.settings?.optBoolean("prompt_text") == true
    LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        item {
            Card {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Picker("Everyone", listOf("" to "Everyone") + (d?.devices ?: emptyList()).map { it.id to it.name }, st.pDevice) { st.pDevice = it; st.loadPrompts(true) }
                }
                OutlinedTextField(q, { q = it }, placeholder = { Text("Search prompt text") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Small("${if (st.range == "planweek") "Last 7 days" else st.bounds().label}. Newest first. " +
                    if (textOn) "Cloud sessions and the Chat tab have no text." else "Prompt text is off: turn it on in Settings → Prompt text.")
            }
        }
        if (st.promptsErr != null) item { Empty(st.promptsErr!!) }
        else if (st.prompts.isEmpty()) item { Empty(if (st.promptsLoading) "Loading…" else "No prompts in this range.") }
        var day = ""
        for (x in st.prompts) {
            val t = Fmt.ts(x.optString("t")) ?: continue
            val dk = Fmt.day(t)
            if (dk != day) { day = dk; item(key = "d" + x.optString("id")) { Text(dk, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 6.dp)) } }
            item(key = x.optString("id")) {
                val id = x.optString("id")
                val isOpen = id in opened
                val pl = d?.plans?.find { x.optString("a") in it.accounts }
                val txt = CleanPrompt.typed(x.str("x"))
                Card(Modifier.clickable { opened = if (isOpen) opened - id else opened + id }) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(Fmt.time(t, true), fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                        Gap(8); Swatch(d?.color(x.str("d")) ?: 0xFF999999); Gap(5)
                        Text(d?.name(x.str("d")) ?: "", fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                        if (st.work.offTime(t)) { Pill("off-hours", MaterialTheme.colorScheme.error); Gap(4) }
                        Text(d?.limit(x.num("cost"), pl?.rate) ?: "", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                    }
                    Small("${x.str("project") ?: ""} · ${Fmt.typeLabel(x.str("src"), x.str("kind"))}", maxLines = 1)
                    if (txt == null) Small("text not recorded")
                    else if (isOpen) SelectionContainer { Text(txt, fontSize = 14.sp) }
                    else Text(Fmt.brief(txt), fontSize = 14.sp, maxLines = 4, overflow = TextOverflow.Ellipsis)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.weight(1f)) { Pills { for (m in x.optJSONArray("models").strs()) ModelPill(m, p) } }
                        Small("${x.optInt("n", 0)} responses · ${Fmt.tok(x.num("tok"))}")
                    }
                }
            }
        }
        if (st.promptsMore) item { Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { Btn(if (st.promptsLoading) "Loading…" else "Load older prompts", enabled = !st.promptsLoading) { st.loadPrompts(false, older = true) } } }
        item { Gap(10) }
    }
}
