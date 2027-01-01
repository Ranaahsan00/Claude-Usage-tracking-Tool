package com.wixpa.claudeusage.admin

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONObject

private const val TEAM_MSG = "Hi team, from today the Claude Usage Tracker also records the prompts we type in Claude Code on company computers, and when a cloud session is open. Claude's answers, files and other websites are not recorded. Please do not paste passwords into prompts."

@Composable
fun SettingsScreen(st: AppState) {
    val ctx = LocalContext.current
    val d = st.data
    var confirm by remember { mutableStateOf<Pair<String, () -> Unit>?>(null) }
    var askPrompt by remember { mutableStateOf(false) }
    var notify by remember { mutableStateOf(st.store.getBool("notify", true)) }
    val pol = d?.settings?.optJSONObject("update_policy") ?: JSONObject()
    fun savePolicy(p: JSONObject, msg: String) = st.act(msg) { st.api.rpc("admin_set_setting", JSONObject().put("p_key", "update_policy").put("p_value", p)) }
    fun polCopy() = JSONObject(pol.toString())

    LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Card {
                H2("Account")
                KV("Server", st.serverUrl.removePrefix("https://"))
                KV("Signed in as", st.email ?: "")
                Btn("Sign out") { confirm = "Sign out of this phone? You can sign in again any time." to { st.signOut() } }
            }
        }
        item {
            Card {
                H2("Colours")
                for (row in PALETTES.chunked(2)) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (x in row) {
                        val on = st.palette.id == x.id
                        Row(Modifier.weight(1f).border(if (on) BorderStroke(2.dp, MaterialTheme.colorScheme.primary) else BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant), RoundedCornerShape(10.dp))
                            .clickable { st.setPaletteTo(x.id) }.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(22.dp).background(Brush.linearGradient(x.swatch.map { it.c() }), RoundedCornerShape(6.dp)))
                            Gap(8); Text(x.name, fontSize = 12.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.Normal, maxLines = 2)
                        }
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Small("Appearance", modifier = Modifier.weight(1f))
                    Seg(listOf("system" to "Phone", "light" to "Light", "dark" to "Dark"), st.dark) { st.setDarkTo(it) }
                }
            }
        }
        item {
            Card {
                H2("Office hours", "Prompts outside these hours are flagged “off-hours”.")
                val w = st.work
                val hours = (0 until 24).map { it.toString() to Fmt.hourLabel(it) }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Picker("", hours, w.start.toString()) { st.setWorkTo(w.copy(start = it.toInt())); st.say("Office hours saved") }
                    Small("to")
                    Picker("", hours, w.end.toString()) { st.setWorkTo(w.copy(end = it.toInt())); st.say("Office hours saved") }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Small("Days off:")
                    for ((n, l) in listOf(6 to "Sat", 0 to "Sun")) {
                        Checkbox(n in w.offDays, { on -> st.setWorkTo(w.copy(offDays = if (on) w.offDays + n else w.offDays - n)); st.say("Office hours saved") })
                        Small(l)
                    }
                }
                Small("Saved on this phone; the desktop dashboard keeps its own.")
            }
        }
        item {
            Card {
                H2("Prompt text")
                val on = d?.settings?.optBoolean("prompt_text") == true
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Save what people type in Claude Code", modifier = Modifier.weight(1f), fontSize = 14.sp)
                    Switch(on, { want ->
                        if (want) askPrompt = true
                        else st.act("Prompt text is no longer saved") { st.api.rpc("admin_set_setting", JSONObject().put("p_key", "prompt_text").put("p_value", false)) }
                    }, enabled = d != null)
                }
                Small("Prompts are saved from the moment you turn this on. It is written in each employee's panel; nothing pops up on their screen.")
            }
        }
        item {
            Card {
                H2("Automatic updates")
                val latest = st.latest
                val devs = (d?.devices ?: emptyList()).filter { !it.revoked }
                val have = devs.count { it.agent == latest?.first }
                Text(if (latest == null) "Not checked yet" else "Newest version ${latest.first} · on $have of ${devs.size} laptops", fontSize = 14.sp)
                if (latest != null && pol.str("blocked") == latest.first) Small("This version was taken back: laptops stay on their installed version.", MaterialTheme.colorScheme.error)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Btn("Check now") { st.loadLatest() }
                    val fresh = latest != null && have < devs.size && pol.str("approved") != latest.first && pol.str("blocked") != latest.first
                    if (fresh) Btn("Send to everyone now", primary = true) {
                        confirm = "Send version ${latest!!.first} to every laptop now, without the waiting time?" to { savePolicy(polCopy().put("approved", latest.first).put("paused", false), "Laptops update within half an hour") }
                    }
                }
                if (latest != null && pol.str("blocked") != latest.first) Btn("Take this version back", danger = true) {
                    confirm = "Take version ${latest.first} back? Every laptop returns to its installed version." to { savePolicy(polCopy().put("blocked", latest.first).put("approved", JSONObject.NULL), "Laptops go back within a few minutes") }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(pol.bool("paused"), { on -> savePolicy(polCopy().put("paused", on), if (on) "Updates are paused for employees" else "Updates are on") }, enabled = d != null)
                    Small("pause for employees")
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Small("Employees get a new version ")
                    Picker("", listOf("0" to "right away", "1" to "1 hour later", "24" to "24 hours later"), pol.num("hold_hours").toInt().toString()) {
                        savePolicy(polCopy().put("hold_hours", it.toInt()).put("hold_set", true), "Saved")
                    }
                }
                Small("Installed as soon as Claude is not in use on their laptop. Laptops look every 5 minutes.")
            }
        }
        item {
            Card {
                H2("This phone")
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Notify me about join requests", modifier = Modifier.weight(1f), fontSize = 14.sp)
                    Switch(notify, { notify = it; st.store.setBool("notify", it) })
                }
                Small("Checked about every 15 minutes, also when the app is closed. Opening the app shows new requests at once.")
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                KV("App version", BuildConfig.VERSION_NAME)
            }
        }
        item { Box(Modifier.height(10.dp)) }
    }

    confirm?.let { (text, run) -> Confirm(text, "OK") { yes -> confirm = null; if (yes) run() } }
    if (askPrompt) AlertDialog(onDismissRequest = { askPrompt = false }, title = { Text("Tell your team first") }, text = {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Until now the app told them that prompts are never collected. You can send them this:", fontSize = 14.sp)
            Text(TEAM_MSG, fontFamily = FontFamily.Default, fontSize = 13.sp,
                modifier = Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(8.dp)).padding(10.dp))
            TextButton(onClick = { copy(ctx, TEAM_MSG); st.say("Message copied") }) { Text("Copy message") }
        }
    }, confirmButton = {
        Button(onClick = { askPrompt = false; st.act("Prompt text is saved") { st.api.rpc("admin_set_setting", JSONObject().put("p_key", "prompt_text").put("p_value", true)) } }) { Text("My team knows, turn on") }
    }, dismissButton = { TextButton(onClick = { askPrompt = false }) { Text("Cancel") } })
}
