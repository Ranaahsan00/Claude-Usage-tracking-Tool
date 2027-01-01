package com.wixpa.claudeusage.admin

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

// ---- small JSON helpers ----
fun JSONObject.num(k: String): Double {
    if (!has(k) || isNull(k)) return 0.0
    val v = optDouble(k)
    return if (v.isNaN()) 0.0 else v
}
fun JSONObject.numOrNull(k: String): Double? {
    if (!has(k) || isNull(k)) return null
    val v = optDouble(k)
    return if (v.isNaN()) null else v
}
fun JSONObject.str(k: String): String? = if (!has(k) || isNull(k)) null else optString(k).ifEmpty { null }
fun JSONObject.bool(k: String): Boolean = has(k) && !isNull(k) && optBoolean(k)
fun JSONObject.time(k: String): Long? = Fmt.ts(str(k))
fun JSONArray?.objs(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }
fun JSONArray?.strs(): List<String> = if (this == null) emptyList() else (0 until length()).mapNotNull { if (isNull(it)) null else optString(it) }
fun JSONObject.arr(k: String): List<JSONObject> = optJSONArray(k).objs()

data class Device(
    val id: String, val name: String, val online: Boolean, val revoked: Boolean, val lastSeen: Long?,
    val hostname: String?, val osUser: String?, val account: String?, val agent: String?, val status: JSONObject,
    val created: Long?, val color: Long,
)

data class Account(
    val uuid: String, val email: String?, val display: String?, val org: String?, val orgName: String?,
    val tier: String?, val first: Long?, val last: Long?,
) { val label get() = email ?: display ?: uuid.take(8) }

data class LimitReading(val org: String, val k: String, val pct: Double, val resetsAt: Long?, val t: Long, val source: String?)

data class Cloud(var pct: Double = 0.0, var secs: Double = 0.0, var web: Double = 0.0, var n: Int = 0)

data class PlanDev(
    val deviceId: String, val cost: Double, val fable: Double, val requests: Double, val tokens: Double,
    val lastTs: Long?, val local: Double, val cl: Cloud?, var ofLimit: Double?,
)

data class Plan(
    val org: String, val accounts: List<String>, val pct: Double?, val capturedAt: Long?, val source: String?,
    val inWeek: Boolean, val wTot: Double, val rate: Double?, val now: Double?, val est: Boolean,
    val devs: List<PlanDev>, val untracked: Double, val resetKnown: Boolean, val resetsAt: Long?, val weekStart: Long?,
    val tier: String?, val server: Boolean, val cloud: List<JSONObject>,
)

/** One answer of admin_overview, with the same derived numbers as the desktop dashboard. */
class Overview(val j: JSONObject, palette: Palette) {
    val devices: List<Device> = j.arr("devices").mapIndexed { i, d ->
        Device(d.optString("id"), d.optString("name"), d.bool("online"), d.str("revoked_at") != null, d.time("last_seen_at"),
            d.str("hostname"), d.str("os_user"), d.str("account_uuid"), d.str("agent_version"), d.optJSONObject("status") ?: JSONObject(),
            d.time("created_at"), palette.people[i % palette.people.size])
    }
    val dev: Map<String, Device> = devices.associateBy { it.id }
    val accounts: List<Account> = j.arr("accounts").map { a ->
        Account(a.optString("account_uuid"), a.str("email"), a.str("display_name"), a.str("org_uuid"), a.str("org_name"),
            a.str("plan_tier"), a.time("first_seen_at"), a.time("last_seen_at"))
    }
    val acc: Map<String, Account> = accounts.associateBy { it.uuid }
    val totals: JSONObject = j.optJSONObject("totals") ?: JSONObject()
    val settings: JSONObject = j.optJSONObject("settings") ?: JSONObject()
    val oldDatabase = j.bool("old_database")
    val sessions: List<JSONObject> = j.arr("sessions")
    val plans: List<Plan> = planModel()
    val limitRate: Double? = plans.filter { it.rate != null }.sortedByDescending { it.wTot }.let { r ->
        if (r.isEmpty()) null else r.filter { it.tier == r[0].tier }.maxOf { it.rate!! }
    }
    val metricTotal: Double = totals.num("cost")

    fun name(id: String?): String = dev[id]?.name ?: "Unknown laptop"
    fun color(id: String?): Long = dev[id]?.color ?: 0xFF999999

    fun accountLabel(uuids: List<String>?): String {
        for (u in uuids ?: emptyList()) acc[u]?.let { a -> (a.email ?: a.display)?.let { return it } }
        return uuids?.firstOrNull()?.let { "Account " + it.take(8) } ?: "Unknown account"
    }

    /** ≈ % of one weekly limit for a usage weight. */
    fun limit(w: Double, rate: Double? = null): String {
        val r = rate ?: limitRate
        if (r == null) return if (metricTotal > 0) Fmt.pct(w / metricTotal * 100) + " of period" else "—"
        return Fmt.small(w * r)
    }

    /** the freshest reading per Claude account + limit */
    fun latestLimits(): List<LimitReading> {
        val best = HashMap<String, LimitReading>()
        for (l in j.arr("limits")) {
            val org = l.optString("org_uuid")
            val t = l.time("captured_at") ?: continue
            val b = l.optJSONObject("buckets") ?: continue
            for (k in b.keys()) {
                if (!Fmt.knownLimit(k)) continue
                val v = b.optJSONObject(k) ?: continue
                val key = "$org|$k"
                if (best[key] == null || t > best[key]!!.t) best[key] = LimitReading(org, k, v.num("pct"), v.time("resets_at"), t, l.str("source"))
            }
        }
        return best.values.sortedBy { it.org + it.k }
    }

    fun planFor(org: String) = plans.find { it.org == org }
    fun orgLabel(org: String): String = accounts.find { it.org == org }?.let { it.email ?: it.orgName } ?: ""

    fun cloudPct(sessionId: String): Double =
        plans.sumOf { p -> p.cloud.filter { it.optString("session_id") == sessionId }.sumOf { it.num("pct") } }

    // Weekly limit per Claude account (see planModel() in src/renderer/app.js)
    private fun planModel(): List<Plan> {
        val plan = j.arr("plan")
        if (plan.isNotEmpty() && plan[0].has("by_device") && plan[0].has("untracked")) return plan.map { p ->
            val cloud = LinkedHashMap<String, Cloud>()
            for (c in p.arr("cloud")) {
                val x = cloud.getOrPut(c.optString("device_id")) { Cloud() }
                x.pct += c.num("pct")
                if (c.optString("kind") == "web") x.web += c.num("secs") else { x.secs += c.num("secs"); x.n += 1 }
            }
            val devs = p.arr("by_device").map { d ->
                PlanDev(d.optString("device_id"), d.num("cost"), d.num("fable_cost"), d.num("requests"), d.num("tokens"),
                    d.time("last_ts"), d.num("of_limit"), cloud[d.optString("device_id")], null)
            }.toMutableList()
            for ((id, c) in cloud) if (devs.none { it.deviceId == id } && c.pct >= 0.05) devs.add(PlanDev(id, 0.0, 0.0, 0.0, 0.0, null, 0.0, c, null))
            for (d in devs) d.ofLimit = d.local + (d.cl?.pct ?: 0.0)
            val now = p.numOrNull("now")
            val pct = p.numOrNull("pct")
            Plan(p.optString("org_uuid"), p.optJSONArray("accounts").strs(), pct, p.time("captured_at"), p.str("source"),
                p.bool("in_week"), p.num("weight_total"), p.numOrNull("rate"), now,
                now != null && !p.bool("fresh") && (!p.bool("in_week") || abs(now - (pct ?: 0.0)) > 0.05),
                devs, p.num("untracked"), p.bool("reset_known"), p.time("resets_at"), p.time("week_start"), p.str("tier"), true, p.arr("cloud"))
        }
        // older database: worked out here
        val tierOf = { p: JSONObject -> p.optJSONArray("accounts").strs().firstNotNullOfOrNull { acc[it]?.tier } ?: "" }
        data class Row(val p: JSONObject, val cap: Long?, val inWeek: Boolean, val wTot: Double, val wBefore: Double, val base: Double, val own: Double?, val tier: String)
        val rows = plan.map { p ->
            val cap = p.time("captured_at"); val ws = p.time("week_start") ?: 0L
            val inWeek = cap != null && p.numOrNull("pct") != null && cap >= ws
            val wTot = p.num("weight_total")
            val wBefore = if (inWeek) p.num("weight_before_reading") else 0.0
            val base = if (inWeek) p.num("pct") else 0.0
            Row(p, cap, inWeek, wTot, wBefore, base, if (inWeek && base >= 3 && wBefore >= 10) base / wBefore else null, tierOf(p))
        }
        return rows.map { r ->
            val same = rows.filter { it.own != null && it.tier == r.tier }.mapNotNull { it.own }
            val rate = same.minOrNull() ?: rows.mapNotNull { it.own }.minOrNull()
            val after = max(0.0, r.wTot - r.wBefore)
            val fresh = r.inWeek && System.currentTimeMillis() - r.cap!! < 3 * 60 * 1000
            var now: Double? = null; var est = false
            if (fresh) now = r.p.num("pct")
            else if (r.inWeek) { now = min(100.0, r.base + (if (rate != null) rate * after else 0.0)); est = rate != null && after > 0.005 }
            else if (rate != null) { now = min(100.0, rate * r.wTot); est = true }
            var devs = r.p.arr("by_device").map { d ->
                PlanDev(d.optString("device_id"), d.num("cost"), d.num("fable_cost"), d.num("requests"), d.num("tokens"), d.time("last_ts"), 0.0, null,
                    if (rate != null) rate * d.num("cost") else null)
            }
            if (rate == null && now != null) devs = devs.map { it.copy(ofLimit = now * (if (r.wTot > 0) it.cost / r.wTot else 0.0)) }
            val tracked = devs.sumOf { it.ofLimit ?: 0.0 }
            if (now != null && tracked > now && tracked > 0) devs = devs.map { it.copy(ofLimit = (it.ofLimit ?: 0.0) * now / tracked) }
            val trackedPct = devs.sumOf { it.ofLimit ?: 0.0 }
            Plan(r.p.optString("org_uuid"), r.p.optJSONArray("accounts").strs(), r.p.numOrNull("pct"), r.cap, r.p.str("source"), r.inWeek, r.wTot, rate, now, est,
                devs, if (now != null) max(0.0, now - trackedPct) else 0.0, r.p.bool("reset_known"), r.p.time("resets_at"), r.p.time("week_start"), r.tier, false, emptyList())
        }
    }
}

/** Office hours, used to flag night and weekend use. */
data class Work(val start: Int, val end: Int, val offDays: Set<Int>) {
    fun offHour(h: Int) = if (start <= end) h < start || h >= end else h >= end && h < start
    /** day: 0 = Sunday … 6 = Saturday, like JavaScript */
    fun offTime(t: Long): Boolean {
        val z = java.time.Instant.ofEpochMilli(t).atZone(java.time.ZoneId.systemDefault())
        return (z.dayOfWeek.value % 7) in offDays || offHour(z.hour)
    }
}
