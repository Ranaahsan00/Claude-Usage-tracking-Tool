package com.wixpa.claudeusage.admin

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.time.LocalDate
import java.time.ZoneId

enum class Tab(val title: String) { Overview("Overview"), Sessions("Sessions"), Prompts("Prompts"), Team("Team & devices"), Settings("Settings") }

data class Range(val from: Long, val to: Long, val label: String, val plan: Boolean = false)

/** Everything the screens show; loaded the same way as the desktop dashboard. */
class AppState(ctx: Context) {
    val store = Store(ctx)
    val api = Api(store)
    private val io = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    var signedIn by mutableStateOf(api.signedIn)
    var tab by mutableStateOf(Tab.Overview)
    var palette by mutableStateOf(palette(store.get("palette", "sunset")))
    var dark by mutableStateOf(store.get("dark", "system"))
    var work by mutableStateOf(Work(store.get("workStart", "9").toInt(), store.get("workEnd", "18").toInt(),
        store.get("offDays", "0").split(",").filter { it.isNotEmpty() }.map { it.toInt() }.toSet()))
    var range by mutableStateOf(store.get("range", "today"))
    var customFrom by mutableStateOf(store.get("from", "").ifEmpty { null }?.let { LocalDate.parse(it) })
    var customTo by mutableStateOf(store.get("to", "").ifEmpty { null }?.let { LocalDate.parse(it) })
    var metric by mutableStateOf(store.get("metric", "cost"))
    var account by mutableStateOf(store.get("account", ""))

    var data by mutableStateOf<Overview?>(null)
    var requests by mutableStateOf<JSONObject?>(null)
    var lastOk by mutableStateOf<Long?>(null)
    var lastErr by mutableStateOf<String?>(null)
    var loading by mutableStateOf(false)
    var latest by mutableStateOf<Pair<String, Long?>?>(null)
    var toast by mutableStateOf<String?>(null)
    @Volatile var resumed = true

    // prompts tab
    var prompts by mutableStateOf<List<JSONObject>>(emptyList())
    var promptsMore by mutableStateOf(false)
    var promptsErr by mutableStateOf<String?>(null)
    var promptsLoading by mutableStateOf(false)
    var pDevice by mutableStateOf("")
    var pQuery by mutableStateOf("")
    private var pSeq = 0

    val email get() = api.session?.email
    val serverUrl get() = api.session?.url ?: BuildConfigLike.serverUrl
    val publicKey get() = api.session?.key ?: BuildConfigLike.publicKey
    val pending get() = requests?.optJSONArray("requests").objs().count { it.optString("status") == "pending" }

    fun say(msg: String) { toast = msg }

    // ---- range ----
    fun bounds(): Range {
        val z = ZoneId.systemDefault()
        val today = LocalDate.now(z)
        fun ms(d: LocalDate) = d.atStartOfDay(z).toInstant().toEpochMilli()
        val now = System.currentTimeMillis()
        return when (range) {
            "yesterday" -> Range(ms(today.minusDays(1)), ms(today), "Yesterday")
            "7d" -> Range(ms(today.minusDays(6)), ms(today.plusDays(1)), "Last 7 days")
            "30d" -> Range(ms(today.minusDays(29)), ms(today.plusDays(1)), "Last 30 days")
            "custom" -> Range(ms(customFrom ?: today.minusDays(6)), ms((customTo ?: today).plusDays(1)), "Custom range")
            "planweek" -> {
                val own = (data?.plans ?: emptyList()).filter { account.isEmpty() || account in it.accounts }
                val one = own.singleOrNull()
                Range(now - 7 * 864e5.toLong(), now + 60000, if (one != null && one.resetKnown) "Plan week: ${Fmt.dt(one.weekStart)} → ${Fmt.dt(one.resetsAt)}" else "Plan week: every Claude account counted from its own last reset", true)
            }
            else -> Range(ms(today), ms(today.plusDays(1)), "Today")
        }
    }

    fun pickRange(r: String) { range = r; store.set("range", r); refresh(true) }
    fun setCustom(from: LocalDate, to: LocalDate) {
        customFrom = minOf(from, to); customTo = maxOf(from, to)
        store.set("from", Fmt.iso(customFrom!!)); store.set("to", Fmt.iso(customTo!!))
        pickRange("custom")
    }
    fun setMetricTo(m: String) { metric = m; store.set("metric", m) }
    fun setAccountTo(a: String) { account = a; store.set("account", a); refresh(true); if (tab == Tab.Prompts) loadPrompts(true) }
    fun setPaletteTo(id: String) { palette = palette(id); store.set("palette", id); data = data?.let { Overview(it.j, palette) } }
    fun setDarkTo(v: String) { dark = v; store.set("dark", v) }
    fun setWorkTo(w: Work) {
        work = w
        store.set("workStart", w.start.toString()); store.set("workEnd", w.end.toString()); store.set("offDays", w.offDays.joinToString(","))
    }

    // ---- loading ----
    private suspend fun <T> bg(f: () -> T): T = withContext(Dispatchers.IO) { f() }

    private fun authLost(e: Exception): Boolean {
        if (!api.signedIn || Regex("sign-in required|not signed in|refresh token|invalid.*grant", RegexOption.IGNORE_CASE).containsMatchIn(e.message ?: "")) {
            api.signOutLocal(); signedIn = false; data = null; return true
        }
        return false
    }

    fun refresh(force: Boolean = false) {
        if (!signedIn || (loading && !force)) return
        loading = true
        io.launch {
            val b = bounds()
            try {
                val q = JSONObject().put("p_from", java.time.Instant.ofEpochMilli(b.from).toString()).put("p_to", java.time.Instant.ofEpochMilli(b.to).toString())
                    .put("p_account", if (account.isEmpty()) JSONObject.NULL else account).put("p_tz", ZoneId.systemDefault().id)
                val j = bg {
                    try { api.obj("admin_overview", JSONObject(q.toString()).put("p_plan_week", b.plan)) } catch (e: ApiError) {
                        if (!Regex("admin_overview|p_plan_week").containsMatchIn(e.message ?: "")) throw e
                        api.obj("admin_overview", q).put("old_database", true)   // the new schema.sql was not run yet
                    }
                }
                data = Overview(j, palette)
                lastOk = System.currentTimeMillis(); lastErr = null
                loadRequests()
                if (tab == Tab.Prompts && !promptsLoading && prompts.size <= 100) loadPrompts(false)   // reading older pages: do not jump back
            } catch (e: Exception) {
                if (!authLost(e)) lastErr = e.message ?: "error"
            } finally { loading = false }
        }
    }

    fun loadRequests() {
        io.launch {
            try { requests = bg { api.obj("admin_requests") }; Notify.seen(store, requests!!) } catch (e: Exception) { if (!authLost(e)) requests = null }
        }
    }

    fun loadLatest() { io.launch { latest = bg { api.latestVersion() } } }

    fun loadPrompts(reset: Boolean, older: Boolean = false) {
        val seq = ++pSeq
        if (reset) { prompts = emptyList(); promptsMore = false }
        promptsLoading = true; promptsErr = null
        val b = bounds()
        io.launch {
            try {
                val before = if (older && prompts.isNotEmpty()) prompts.last().optString("t") else null
                val r = bg {
                    api.obj("admin_prompts", JSONObject()
                        .put("p_from", java.time.Instant.ofEpochMilli(b.from).toString()).put("p_to", java.time.Instant.ofEpochMilli(b.to).toString())
                        .put("p_device", pDevice.ifEmpty { null } ?: JSONObject.NULL).put("p_account", account.ifEmpty { null } ?: JSONObject.NULL)
                        .put("p_q", pQuery.trim().ifEmpty { null } ?: JSONObject.NULL).put("p_before", before ?: JSONObject.NULL).put("p_limit", 100))
                }
                if (seq != pSeq) return@launch
                val rows = r.arr("prompts")
                prompts = if (older) prompts + rows else rows
                promptsMore = rows.size == 100
            } catch (e: Exception) {
                if (seq == pSeq && !authLost(e)) promptsErr = if (Regex("admin_prompts|function", RegexOption.IGNORE_CASE).containsMatchIn(e.message ?: ""))
                    "Update the database first: run the new supabase/schema.sql in Supabase → SQL Editor." else e.message
            } finally { if (seq == pSeq) promptsLoading = false }
        }
    }

    /** runs one admin action, then refreshes; errors become a message */
    fun act(done: String?, then: (() -> Unit)? = null, f: () -> Unit) {
        io.launch {
            try { bg(f); if (done != null) say(done); then?.invoke(); refresh(true) } catch (e: Exception) { if (!authLost(e)) say(e.message ?: "error") }
        }
    }

    fun <T> fetch(f: () -> T, ok: (T) -> Unit, err: (String) -> Unit) {
        io.launch {
            try { ok(bg(f)) } catch (e: Exception) { if (!authLost(e)) err(e.message ?: "error") }
        }
    }

    fun signIn(url: String, key: String, email: String, pass: String, done: (String?) -> Unit) {
        io.launch {
            try {
                bg { api.signIn(url, key, email, pass) }
                signedIn = true; done(null); refresh(true); loadLatest()
            } catch (e: Exception) {
                done(if (Regex("not authorized", RegexOption.IGNORE_CASE).containsMatchIn(e.message ?: ""))
                    "Signed in, but this user is not an admin yet. Run the \"insert into public.admins\" line from schema.sql in Supabase."
                else e.message ?: "Could not sign in")
            }
        }
    }

    fun signOut() {
        io.launch { bg { api.signOut() }; signedIn = false; data = null; requests = null; prompts = emptyList() }
    }

    /** Laptops used to wait 24 hours for a new version: on the owner's side that old default becomes "right away". */
    fun noMoreWaiting() {
        val pol = data?.settings?.optJSONObject("update_policy") ?: return
        if (pol.bool("hold_set") || pol.num("hold_hours") != 24.0 || store.getBool("holdFixed", false)) return
        store.setBool("holdFixed", true)
        act(null) { api.rpc("admin_set_setting", JSONObject().put("p_key", "update_policy").put("p_value", JSONObject(pol.toString()).put("hold_hours", 0).put("hold_set", true))) }
    }
}

/** the team's server, written into the app when it is built (build/team.json) */
object BuildConfigLike {
    val serverUrl: String get() = BuildConfig.SERVER_URL
    val publicKey: String get() = BuildConfig.PUBLIC_KEY
}
