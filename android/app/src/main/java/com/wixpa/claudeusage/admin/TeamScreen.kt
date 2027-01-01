package com.wixpa.claudeusage.admin

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.json.JSONObject

private sealed class TeamDialog {
    data class Code(val title: String, val name: String, val code: String) : TeamDialog()
    data class Team(val code: String) : TeamDialog()
    data class Ok(val text: String, val ok: String, val danger: Boolean, val run: () -> Unit) : TeamDialog()
    data class Rename(val id: String, val name: String) : TeamDialog()
}

@Composable
fun TeamScreen(st: AppState) {
    val ctx = LocalContext.current
    val d = st.data
    val p = st.palette
    var dlg by remember { mutableStateOf<TeamDialog?>(null) }
    var newName by remember { mutableStateOf("") }
    val names = remember { mutableStateMapOf<String, String>() }
    val req = st.requests
    fun rpc(fn: String, args: JSONObject = JSONObject()) = st.api.rpc(fn, args)

    LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // ---- join requests ----
        item {
            Card {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    H2("Join requests")
                    Box(Modifier.weight(1f))
                    if (req != null) {
                        Small("open"); Gap(4)
                        Switch(req.optBoolean("join_open", true), { on ->
                            st.act(if (on) "Join requests are open" else "Join requests are closed", { st.loadRequests() }) { rpc("admin_set_join_open", JSONObject().put("p_open", on)) }
                        })
                    }
                }
                if (req == null) { Small("Run the latest supabase/schema.sql to turn on join requests."); return@Card }
                val all = req.optJSONArray("requests").objs()
                val pend = all.filter { it.optString("status") == "pending" }
                if (pend.isEmpty()) Empty("No requests waiting. Employees open the app, type their name and press “Request access”.")
                for (r in pend) {
                    val id = r.optString("id")
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(38.dp).background(MaterialTheme.colorScheme.primary.copy(alpha = 0.15f), CircleShape), contentAlignment = Alignment.Center) {
                            Text(Fmt.initials(r.str("name")), fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
                        }
                        Gap(10)
                        Column(Modifier.weight(1f)) {
                            OutlinedTextField(names[id] ?: r.optString("name"), { names[id] = it }, singleLine = true, label = { Text("Name (you can change it)") }, modifier = Modifier.fillMaxWidth())
                            Small(listOfNotNull(r.str("hostname") ?: "unknown computer", r.str("os_user"), Fmt.platformLabel(r.str("platform")).ifEmpty { null }, "asked " + Fmt.ago(r.time("created_at"))).joinToString(" · "))
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        val name = (names[id] ?: r.optString("name")).trim()
                        Btn("Approve", primary = true) {
                            st.act("$name approved — their laptop connects within a few seconds", { st.loadRequests() }) {
                                rpc("admin_decide_request", JSONObject().put("p_id", id).put("p_approve", true).put("p_name", name.ifEmpty { JSONObject.NULL }))
                            }
                        }
                        Btn("Reject", danger = true) {
                            dlg = TeamDialog.Ok("Reject the request from $name?", "Reject", true) {
                                st.act("Request rejected", { st.loadRequests() }) { rpc("admin_decide_request", JSONObject().put("p_id", id).put("p_approve", false).put("p_name", name.ifEmpty { JSONObject.NULL })) }
                            }
                        }
                    }
                }
                val done = all.filter { it.optString("status") != "pending" }.take(6)
                if (done.isNotEmpty()) Pills {
                    for (r in done) Pill("${r.optString("name")} · ${r.optString("status")} ${Fmt.ago(r.time("decided_at"))}", if (r.optString("status") == "approved") p.good.c() else p.bad.c())
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Small("Installed the app without the team installer?", modifier = Modifier.weight(1f))
                    Btn("Team code") { dlg = TeamDialog.Team(Api.teamCode(st.serverUrl, st.publicKey)) }
                }
            }
        }
        // ---- add a laptop with a setup code ----
        item {
            Card {
                H2("Add a laptop with a code", "Only needed if the employee cannot send a join request.")
                Row(verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(newName, { newName = it }, singleLine = true, placeholder = { Text("Employee name") }, modifier = Modifier.weight(1f))
                    Gap(8)
                    Btn("Add", primary = true, enabled = newName.isNotBlank()) {
                        val n = newName.trim()
                        st.fetch({ rpc("admin_create_device", JSONObject().put("p_name", n)) as JSONObject }, { r ->
                            newName = ""
                            dlg = TeamDialog.Code("New laptop added", r.optString("name", n), Api.setupCode(st.serverUrl, st.publicKey, r.optString("token"), r.optString("name", n)))
                            st.refresh(true)
                        }, { st.say(it) })
                    }
                }
            }
        }
        // ---- laptops ----
        item {
            Card {
                H2("Laptops", d?.let { "${it.devices.count { x -> x.online && !x.revoked }} of ${it.devices.count { x -> !x.revoked }} online" })
                val devs = d?.devices ?: emptyList()
                if (devs.isEmpty()) Empty("No laptops yet. Type a name above and tap “Add”.")
                for (x in devs) {
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    val stt = if (x.revoked) "rev" else if (x.online) "on" else "off"
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Swatch(x.color); Gap(6)
                        Text(x.name, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        StatusDot(stt); Gap(4)
                        Small(when { x.revoked -> "revoked"; x.online -> "online"; x.lastSeen != null -> "offline · " + Fmt.ago(x.lastSeen); else -> "waiting for first sync" })
                    }
                    val acc = x.account?.let { d?.acc?.get(it) }
                    Small(listOfNotNull((x.hostname ?: "—") + (x.osUser?.let { " · $it" } ?: ""), acc?.let { it.email ?: it.uuid } ?: x.account,
                        (x.agent?.let { "v$it" } ?: "—") + (x.status.optInt("pending", 0).takeIf { it > 0 }?.let { " · $it pending" } ?: ""), "added " + Fmt.dt(x.created)).joinToString(" · "))
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        GuardBadge(x.status.optJSONObject("guard"), p)
                        LiveBadge(x.status, p)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Btn("New code") {
                            dlg = TeamDialog.Ok("Create a new setup code for ${x.name}? The old code stops working immediately.", "Create new code", false) {
                                st.fetch({ rpc("admin_rotate_device", JSONObject().put("p_id", x.id)) as JSONObject }, { r ->
                                    dlg = TeamDialog.Code("New setup code", r.optString("name", x.name), Api.setupCode(st.serverUrl, st.publicKey, r.optString("token"), r.optString("name", x.name)))
                                }, { st.say(it) })
                            }
                        }
                        Btn("Rename") { dlg = TeamDialog.Rename(x.id, x.name) }
                        if (x.revoked) Btn("Restore") { st.act("Restored") { rpc("admin_update_device", JSONObject().put("p_id", x.id).put("p_name", JSONObject.NULL).put("p_revoked", false)) } }
                        else Btn("Revoke") {
                            dlg = TeamDialog.Ok("Stop accepting data from ${x.name}? Existing history is kept.", "Revoke", true) {
                                st.act("Revoked") { rpc("admin_update_device", JSONObject().put("p_id", x.id).put("p_name", JSONObject.NULL).put("p_revoked", true)) }
                            }
                        }
                    }
                    Btn("Delete", danger = true) {
                        dlg = TeamDialog.Ok("Delete ${x.name} and ALL of its usage history? This cannot be undone.", "Delete forever", true) {
                            st.act("Deleted") { rpc("admin_delete_device", JSONObject().put("p_id", x.id)) }
                        }
                    }
                }
            }
        }
        // ---- Claude accounts ----
        item {
            Card {
                H2("Claude accounts")
                val accs = d?.accounts ?: emptyList()
                if (accs.isEmpty()) Empty("No Claude account reported yet.")
                for (a in accs) {
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    val using = (d?.devices ?: emptyList()).filter { it.account == a.uuid && !it.revoked }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(a.email ?: "—", fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Small(listOfNotNull(a.display, a.orgName ?: a.org, Fmt.tierLabel(a.tier).ifEmpty { null }, "${using.size} laptop(s) now",
                                "first seen " + Fmt.dt(a.first), "last seen " + Fmt.ago(a.last)).joinToString(" · "))
                        }
                        Btn("Remove", danger = true) {
                            dlg = TeamDialog.Ok("Remove ${a.email ?: a.uuid}?\n\nThis deletes its saved limit readings and all usage, sessions and prompt times recorded on this account. It cannot be undone." +
                                (if (using.isNotEmpty()) "\n\nNote: ${using.joinToString(", ") { it.name }} still ${if (using.size > 1) "use" else "uses"} this account, so it will show up again with new usage on their next sync." else ""),
                                "Remove account", true) {
                                st.act("Account removed", { if (st.account == a.uuid) st.setAccountTo("") }) { rpc("admin_delete_account", JSONObject().put("p_account", a.uuid)) }
                            }
                        }
                    }
                }
            }
        }
        item { Gap(10) }
    }

    when (val x = dlg) {
        is TeamDialog.Code -> CodeDialog("${x.title}: ${x.name}", "Install Claude Usage Tracker on ${x.name}'s laptop, open it, and paste this setup code. It is shown only once — it contains this laptop's secret key.",
            x.code, "Copy code", ctx, { st.say("Setup code copied") }) { dlg = null }
        is TeamDialog.Team -> CodeDialog("Team code", "Only needed for an app that was not installed from your team installer. Employees paste it once, type their name and send a request — you still approve every laptop. It contains no secret.",
            x.code, "Copy", ctx, { st.say("Team code copied") }) { dlg = null }
        is TeamDialog.Ok -> Confirm(x.text, x.ok, x.danger) { yes -> dlg = null; if (yes) x.run() }
        is TeamDialog.Rename -> Ask("Rename laptop", x.name) { n -> dlg = null; if (n != null) st.act("Renamed") { rpc("admin_update_device", JSONObject().put("p_id", x.id).put("p_name", n).put("p_revoked", JSONObject.NULL)) } }
        null -> {}
    }
}

@Composable
fun GuardBadge(g: JSONObject?, p: Palette) {
    if (g == null || g.str("checked_at") == null) { Pill("protection unknown"); return }
    val wd = g.optString("watchdog"); val auto = g.opt("autostart")
    when {
        wd == "machine" && auto == true -> Pill("protected", p.good.c())
        (wd == "user" || wd == "machine") && auto != false -> Pill("user-level", p.warn.c())
        else -> Pill("weak", p.bad.c())
    }
}

@Composable
fun LiveBadge(s: JSONObject, p: Palette) = when (s.str("oauth")) {
    "ok" -> Pill("live limit %", p.good.c())
    "no-login" -> Pill("terminal not signed in")
    "expired" -> Pill("sign-in expired", p.bad.c())
    "off" -> Pill("live % off")
    "keychain" -> Pill("Mac: estimate")
    "error" -> Pill("live % error", p.bad.c())
    else -> if (s.str("oauth_error") != null) Pill("live % error", p.bad.c()) else Pill("live % —", Color.Gray)
}

