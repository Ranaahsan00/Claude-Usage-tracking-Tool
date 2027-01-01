package com.wixpa.claudeusage.admin

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.math.max
import kotlin.math.min

fun AppState.metricOf(r: JSONObject) = if (metric == "cost") r.num("cost") else r.num("tokens")
fun AppState.fmtMetric(d: Overview, n: Double) = if (metric == "cost") d.limit(n) else Fmt.tok(n)

@Composable
fun OverviewScreen(st: AppState) {
    val d = st.data
    if (d == null) { Empty(if (st.lastErr != null) st.lastErr!! else "Loading…"); return }
    val p = st.palette
    LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (d.oldDatabase) item { Notice("Your database is older than this dashboard. Run the new supabase/schema.sql in Supabase → SQL Editor once.") }
        item { Limits(d, p) }
        item { PlanSplit(d, p) }
        item { Kpis(st, d, p) }
        item { Leaderboard(st, d, p) }
        item { DailyCard(st, d, p) }
        item { ModelsCard(st, d, p) }
        item { DevModelCard(st, d, p) }
        item { HoursCard(st, d) }
        item { HitsCard(d) }
        item { Gap(10) }
    }
}

// ---- plan limits ----
@Composable
private fun Limits(d: Overview, p: Palette) {
    val lim = d.latestLimits()
    val orgs = lim.map { it.org }.toSet()
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (lim.isEmpty()) Card {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Gauge(0.0, muted, true)
                Gap(10)
                Column { H2("Plan limits"); Small("No reading yet. Open Claude desktop → Settings → Usage on any tracked laptop, or sign in once with claude in a terminal for live readings.") }
            }
        }
        for (l in lim) Card {
            val pl = if (l.k == "seven_day") d.planFor(l.org) else null
            val useEst = pl != null && pl.now != null && (pl.est || !pl.inWeek)
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (pl != null && !pl.inWeek && pl.now == null) {
                    Box(contentAlignment = Alignment.Center) { Gauge(0.0, muted, true); Text("?", fontSize = 20.sp, fontWeight = FontWeight.Bold) }
                    Gap(10)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(Fmt.bucketName(l.k), fontWeight = FontWeight.Bold)
                        if (orgs.size > 1) Small(d.orgLabel(l.org), bold = true)
                        Small("reset since last reading", MaterialTheme.colorScheme.primary, true)
                        Small("${Fmt.inTime(pl.resetsAt)} · last reading was ${Fmt.pct(l.pct)}, ${Fmt.ago(l.t)}, before the weekly reset. Open Claude desktop → Settings → Usage once, or sign in to Claude Code in a terminal, to get a new reading.")
                    }
                } else {
                    val pct = if (useEst) pl!!.now!! else l.pct
                    val col = (if (pct >= 90) p.bad else if (pct >= 70) p.warn else p.good).c()
                    val stale = System.currentTimeMillis() - l.t > 30 * 60 * 1000
                    val resets = l.resetsAt ?: if (pl != null && pl.resetKnown) pl.resetsAt else null
                    val src = if (l.source == "oauth") "live reading" else "from Claude desktop"
                    Box(contentAlignment = Alignment.Center) {
                        Gauge(pct, col, false)
                        Row(verticalAlignment = Alignment.Bottom) {
                            Text((if (useEst) "≈" else "") + Fmt.pct(pct).removeSuffix("%"), fontSize = 20.sp, fontWeight = FontWeight.Bold)
                            Text("%", fontSize = 11.sp, color = muted)
                        }
                    }
                    Gap(10)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(Fmt.bucketName(l.k), fontWeight = FontWeight.Bold)
                        if (orgs.size > 1) Small(d.orgLabel(l.org), bold = true)
                        Small((if (useEst) "used now · estimate" else "used") + (if (resets != null) " · " + Fmt.inTime(resets) else ""), MaterialTheme.colorScheme.onSurface, true)
                        Small(if (useEst) "estimate: last reading ${if (pl!!.inWeek) Fmt.pct(l.pct) else "was before the weekly reset"} ($src, ${Fmt.ago(l.t)}) + usage since"
                        else "$src · as of ${Fmt.ago(l.t)}" + (if (stale) " (old)" else ""))
                    }
                }
            }
        }
    }
}

// ---- who used how much of each weekly limit ----
@Composable
private fun PlanSplit(d: Overview, p: Palette) {
    val list = d.plans.filter { it.pct != null || it.wTot > 0 }.sortedByDescending { it.now ?: 0.0 }
    if (list.isEmpty()) return
    val untrackedC = p.untracked.c()
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (d.devices.none { !it.revoked }) Notice("No laptops are connected (Team & devices is empty), so there is no usage to split. The limit % below are the last readings saved for each Claude account.")
        for (pl in list) Card {
            val label = d.accountLabel(pl.accounts)
            val src = if (pl.source == "oauth") "live reading" else "Claude desktop"
            val reading = when {
                pl.pct == null -> "No limit reading yet"
                pl.inWeek -> "Last reading ${Fmt.pct(pl.pct)} · ${Fmt.ago(pl.capturedAt)} · $src" + (if (pl.est) " + usage since" else "")
                else -> "Last reading was before this week's reset (${Fmt.ago(pl.capturedAt)})"
            }
            val devs = pl.devs.sortedWith(compareByDescending<PlanDev> { it.ofLimit ?: 0.0 }.thenByDescending { it.cost })
            val onAcct = d.devices.count { !it.revoked && it.account in pl.accounts }
            val now = pl.now
            val parts = devs.map { Part(it.ofLimit ?: 0.0, d.color(it.deviceId).c()) } + (if (pl.untracked > 0.05) listOf(Part(pl.untracked, untrackedC, true)) else emptyList())
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) { Small("WEEKLY LIMIT", bold = true); Text(label, fontWeight = FontWeight.Bold, fontSize = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                Column(horizontalAlignment = Alignment.End) {
                    if (!pl.tier.isNullOrEmpty()) Pill(Fmt.tierLabel(pl.tier), MaterialTheme.colorScheme.primary)
                    Small(if (pl.resetKnown) Fmt.inTime(pl.resetsAt) else "reset time unknown")
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(contentAlignment = Alignment.Center) {
                    PlanRing(parts)
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Row(verticalAlignment = Alignment.Bottom) {
                            Text(if (now == null) "?" else (if (pl.est) "≈" else "") + Fmt.pct(now).removeSuffix("%"), fontSize = 24.sp, fontWeight = FontWeight.Bold)
                            Text("%", fontSize = 12.sp, color = muted)
                        }
                        Small(if (pl.est) "used · estimate" else "used")
                    }
                }
                Gap(12)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Column { Small("Reading"); Small(reading, MaterialTheme.colorScheme.onSurface, true) }
                    Column { Small("Laptops"); Small("$onAcct tracked on this account", MaterialTheme.colorScheme.onSurface, true) }
                    Column { Small("Week"); Small(if (pl.resetKnown) "since " + Fmt.dt(pl.weekStart) else "last 7 days", MaterialTheme.colorScheme.onSurface, true) }
                }
            }
            StackBar(parts, 16.dp)
            Row { for (x in listOf(0, 25, 50, 75, 100)) { Small("$x" + if (x == 100) "%" else "", modifier = Modifier.weight(1f)) } }
            if (devs.isEmpty() && pl.untracked <= 0.05) Empty("Nobody tracked used this account since the weekly reset.")
            for (x in devs) {
                val part = if (now != null && now > 0) (x.ofLimit ?: 0.0) / now * 100 else 0.0
                val fab = if (x.cost > 0) Fmt.pct(x.fable / x.cost * 100) else "—"
                val c = x.cl?.takeIf { it.pct >= 0.05 }
                val how = if (c == null) "" else listOfNotNull(if (c.secs >= 60) Fmt.dur((c.secs * 1000).toLong()) + " in cloud sessions" else null,
                    if (c.web >= 60) Fmt.dur((c.web * 1000).toLong()) + " on claude.ai" else null).joinToString(", ")
                PersonRow(d.color(x.deviceId).c(), d.name(x.deviceId), c?.let { "cloud ≈ " + Fmt.pct(it.pct) },
                    (if (x.requests > 0) "Fable $fab · ${Fmt.num(x.requests)} responses · ${Fmt.ago(x.lastTs)}" else "no local work") + (if (how.isNotEmpty()) " · $how" else ""),
                    part, if (x.ofLimit == null) "—" else "≈ " + Fmt.pct(x.ofLimit!!), now)
            }
            if (pl.untracked > 0.05 && now != null && now > 0) PersonRow(untrackedC, "Not tracked", null,
                if (pl.server) "nobody had a cloud session open then: phone, another computer, or the Chat tab" else "laptops without the tracker · Chat tab · claude.ai · phone",
                pl.untracked / now * 100, "≈ " + Fmt.pct(pl.untracked), now, hatched = true)
            val hint = when {
                devs.isEmpty() -> "No connected laptop has used this account since its weekly reset. Install the tracker on the laptops that use $label to see who used it."
                pl.rate == null -> "Not enough data yet to separate untracked use, so the whole % is split over the tracked laptops."
                pl.untracked > 0.05 -> if (pl.server) "The “not tracked” part was used on $label while no tracked laptop showed a cloud session: a phone, a private computer, the Chat tab, or a laptop with an older tracker."
                    else "Install the tracker on every laptop that uses $label to see who the “not tracked” part is."
                else -> null
            }
            if (hint != null) Small(hint)
        }
        Small("How this is worked out: every model response is weighted by how heavy its model is (Fable counts about twice Opus). How many % that weight costs is learned from the last 3 weeks of all accounts on the same plan. When an account's % rises by more than the tracked work explains, the difference goes to whoever had a cloud session open at that time (marked “cloud ≈”, an estimate). The rest stays “not tracked”.")
    }
}

@Composable
private fun PersonRow(color: Color, name: String, cloud: String?, sub: String, part: Double, value: String, now: Double?, hatched: Boolean = false) {
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Swatch(color)
            Gap(8)
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(name, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (cloud != null) { Gap(6); Pill(cloud, MaterialTheme.colorScheme.secondary) }
                }
                Small(sub, maxLines = 2)
            }
            Column(horizontalAlignment = Alignment.End) {
                Text(value, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                Small("of " + (if (now == null) "?" else Fmt.pct(now)))
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            StackBar(listOf(Part(min(100.0, part), color, hatched)), 8.dp, Modifier.weight(1f))
            Gap(8)
            Small(Fmt.pct(part), modifier = Modifier.width(40.dp))
        }
    }
}

// ---- tiles ----
private data class DayTot(var cost: Double = 0.0, var tokens: Double = 0.0, var requests: Double = 0.0, var n: Int = 0)

private fun AppState.days(): List<LocalDate> {
    val b = bounds(); val z = ZoneId.systemDefault()
    val out = ArrayList<LocalDate>()
    var x = Instant.ofEpochMilli(b.from).atZone(z).toLocalDate()
    while (x.atStartOfDay(z).toInstant().toEpochMilli() < b.to && out.size < 120) { out.add(x); x = x.plusDays(1) }
    return out
}

private fun AppState.dailyTotals(d: Overview): List<DayTot> {
    val out = LinkedHashMap<String, DayTot>()
    for (x in days()) out[Fmt.iso(x)] = DayTot()
    for (r in d.j.arr("daily")) { val k = r.optString("d").take(10); out[k]?.let { it.cost += r.num("cost"); it.tokens += r.num("tokens") } }
    val z = ZoneId.systemDefault()
    for (s in d.sessions) {
        val t = s.time("last_ts") ?: continue
        out[Fmt.iso(Instant.ofEpochMilli(t).atZone(z).toLocalDate())]?.let { it.n += 1; it.requests += s.num("n") }
    }
    return out.values.toList()
}

@Composable
private fun Kpis(st: AppState, d: Overview, p: Palette) {
    val t = d.totals
    val fable = d.j.arr("by_model").filter { Fmt.isFable(it.optString("model")) }.sumOf { st.metricOf(it) }
    val all = st.metricOf(t)
    val active = d.devices.filter { !it.revoked }
    val online = active.count { it.online }
    val prompts = d.j.optJSONObject("prompt_counts")?.let { o -> o.keys().asSequence().sumOf { o.num(it) } } ?: 0.0
    val days = st.dailyTotals(d)
    val fablePct = if (all > 0) fable / all * 100 else 0.0
    val colors = listOf(p.accent, p.accent2, p.people[2], p.people[3], p.people[4], p.good)
    data class Tile(val l: String, val v: String, val s: String, val deco: @Composable (Color) -> Unit)
    val tiles = listOf(
        Tile("Limit used", if (d.limitRate != null) "≈ " + d.limit(t.num("cost")) else "—", if (d.limitRate != null) "of one weekly limit · tracked laptops" else "needs a limit reading") { Spark(days.map { it.cost }, it, false) },
        Tile("Prompts", Fmt.num(prompts), "${Fmt.num(t.num("requests"))} model responses") { Spark(days.map { it.requests }, it, true) },
        Tile("Fable share", Fmt.pct(fablePct), if (st.metric == "cost") "of limit used" else "of tokens") { MiniRing(fablePct, it) },
        Tile("Total tokens", Fmt.tok(t.num("tokens")), "${Fmt.tok(t.num("cache_read"))} cache reads") { Spark(days.map { it.tokens }, it, false) },
        Tile("Sessions", if (d.sessions.size >= 300) "300+" else d.sessions.size.toString(), "active in range") { Spark(days.map { it.n.toDouble() }, it, true) },
        Tile("Laptops online", "$online/${active.size}", "reporting now") { c ->
            Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) { for (x in active.take(24)) Swatch(if (x.online) c else c.copy(alpha = 0.2f), 7) }
        },
    )
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for (row in tiles.chunked(2)) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            for (x in row) Card(Modifier.weight(1f)) {
                Small(x.l.uppercase(), bold = true)
                Text(x.v, fontSize = 22.sp, fontWeight = FontWeight.Bold, maxLines = 1)
                Small(x.s, maxLines = 2)
                x.deco(colors[tiles.indexOf(x) % colors.size].c())
            }
        }
    }
}

// ---- employees ----
@Composable
private fun Leaderboard(st: AppState, d: Overview, p: Palette) {
    val src = d.j.optJSONArray("by_device_account")?.objs() ?: d.j.arr("by_device").map { JSONObject(it.toString()).put("account_uuid", JSONObject.NULL) }
    val groups = LinkedHashMap<String, MutableList<JSONObject>>()
    val seen = HashSet<String>()
    for (r in src) { groups.getOrPut(r.str("account_uuid") ?: "") { ArrayList() }.add(r); seen.add(r.optString("device_id")) }
    for (dv in d.devices) {   // idle laptops show up with 0
        if (dv.id in seen || dv.revoked) continue
        val k = st.account.ifEmpty { if (groups.containsKey(dv.account ?: "")) dv.account ?: "" else groups.keys.firstOrNull() ?: "" }
        groups.getOrPut(k) { ArrayList() }.add(JSONObject().put("device_id", dv.id).put("account_uuid", k.ifEmpty { null } ?: JSONObject.NULL))
    }
    val perDevModel = HashMap<String, MutableList<JSONObject>>()
    for (r in d.j.arr("by_device_model")) perDevModel.getOrPut(r.optString("device_id") + "|" + (r.str("account_uuid") ?: "")) { ArrayList() }.add(r)
    val keys = groups.keys.sortedByDescending { k -> groups[k]!!.sumOf { st.metricOf(it) } }
    val grouped = keys.size > 1
    val sc = d.j.optJSONObject("session_counts") ?: JSONObject()
    Card {
        H2("Employees", if (grouped) "Each Claude account has its own limit, so the share is counted per account (100% = everything used on that account in this period)."
            else "Share is based on " + if (st.metric == "cost") "limit used (each model weighted by how heavy it is)" else "raw tokens")
        if (keys.isEmpty()) Empty("No laptops yet — add employees in “Team & devices”.")
        for (k in keys) {
            val acc = d.acc[k]
            val pk = acc?.let { a -> d.plans.find { it.org == a.org } }
            val rate = pk?.rate
            val fm = { n: Double -> if (st.metric == "cost") d.limit(n, rate) else Fmt.tok(n) }
            val list = groups[k]!!.sortedByDescending { st.metricOf(it) }
            val total = list.sumOf { st.metricOf(it) }
            if (grouped) {
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(if (k.isNotEmpty()) d.accountLabel(listOf(k)) else "Unknown / no account", fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f, false))
                    if (acc?.tier != null) { Gap(6); Pill(Fmt.tierLabel(acc.tier)) }
                }
                Small("${fm(total)} in this period" + (if (pk?.now != null) " · weekly limit " + (if (pk.est) "≈ " else "") + Fmt.pct(pk.now) + " used" else ""))
            }
            list.forEachIndexed { i, r ->
                val id = r.optString("device_id")
                val dv = d.dev[id]
                val share = if (total > 0) st.metricOf(r) / total * 100 else 0.0
                val models = (perDevModel[id + "|" + (r.str("account_uuid") ?: "")] ?: if (grouped) emptyList() else d.j.arr("by_device_model").filter { it.optString("device_id") == id })
                    .groupBy { it.optString("model") }.map { (m, xs) -> Triple(m, xs.sumOf { it.num("cost") }, xs.sumOf { it.num("tokens") }) }
                    .sortedByDescending { if (st.metric == "cost") it.second else it.third }
                val mine = models.sumOf { if (st.metric == "cost") it.second else it.third }
                val fab = models.filter { Fmt.isFable(it.first) }.sumOf { if (st.metric == "cost") it.second else it.third }
                val stt = if (dv?.revoked == true) "rev" else if (dv?.online == true) "on" else "off"
                val cl = pk?.devs?.find { it.deviceId == id }?.cl
                val accNow = dv?.account?.let { d.acc[it] }
                Column(Modifier.padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Small("${i + 1}", modifier = Modifier.width(18.dp))
                        Swatch(d.color(id)); Gap(5); StatusDot(stt); Gap(6)
                        Text(d.name(id), fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(fm(st.metricOf(r)), fontWeight = FontWeight.Bold)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Meter(share / 100, MaterialTheme.colorScheme.primary, 7.dp, Modifier.weight(1f))
                        Gap(8); Small(Fmt.pct(share), bold = true)
                    }
                    Small(listOf(
                        if (st.metric == "cost") Fmt.tok(r.num("tokens")) + " tokens" else d.limit(r.num("cost"), rate) + " limit",
                        "cloud this week " + if (cl != null && cl.pct >= 0.05) "≈ " + Fmt.pct(cl.pct) else "—",
                        Fmt.tok(r.num("output")) + " output",
                        "Fable " + if (mine > 0) Fmt.pct(fab / mine * 100) else "—",
                        "${sc.optInt(id, 0)} sessions",
                        "last active " + (r.time("last_ts")?.let { Fmt.ago(it) } ?: "—"),
                    ).joinToString(" · ") + (accNow?.let { " · now on " + (it.email ?: it.display ?: "") } ?: ""))
                    if (models.isNotEmpty()) Pills { for (m in models.take(3)) ModelPill(m.first, p) }
                }
            }
        }
    }
}

// ---- charts ----
@Composable
private fun DailyCard(st: AppState, d: Overview, p: Palette) {
    val days = st.days()
    val ids = d.j.arr("daily").map { it.optString("device_id") }.distinct()
    val by = HashMap<String, Double>()
    for (r in d.j.arr("daily")) by[r.optString("device_id") + "|" + r.optString("d").take(10)] = st.metricOf(r)
    Card {
        H2("Usage per day", "bars = each person, line = everyone")
        if (ids.isEmpty()) Empty("No usage in this range.")
        else {
            DailyChart(days.map { Fmt.short(it) }, ids.map { id -> d.color(id).c() to days.map { by[id + "|" + Fmt.iso(it)] ?: 0.0 } }, p.lineAccent.c()) { st.fmtMetric(d, it) }
            Legend(ids.map { d.color(it) to d.name(it) })
        }
    }
}

@Composable
private fun Legend(items: List<Pair<Long, String>>) = Pills {
    for ((c, n) in items) Row(verticalAlignment = Alignment.CenterVertically) { Swatch(c, 8); Gap(4); Small(n) }
}

@Composable
private fun ModelsCard(st: AppState, d: Overview, p: Palette) {
    val bm = d.j.arr("by_model").filter { st.metricOf(it) > 0 }
    val fam = HashMap<String, Int>()
    val cols = bm.map { val f = Fmt.family(it.optString("model")); val i = fam.getOrDefault(f, 0); fam[f] = i + 1; shade(p.model(it.optString("model")), i) }
    val tot = bm.sumOf { st.metricOf(it) }
    Card {
        H2("Model mix")
        if (bm.isEmpty()) { Empty("No usage in this range."); return@Card }
        val bi = bm.indices.maxBy { st.metricOf(bm[it]) }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Donut(bm.mapIndexed { i, m -> cols[i].c() to st.metricOf(m) }, Fmt.pct(st.metricOf(bm[bi]) / tot * 100), Fmt.modelLabel(bm[bi].optString("model")))
            Gap(12)
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                bm.forEachIndexed { i, m ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Swatch(cols[i], 8); Gap(5)
                        Small(Fmt.modelLabel(m.optString("model")), MaterialTheme.colorScheme.onSurface, true)
                        Gap(4); Small(st.fmtMetric(d, st.metricOf(m)) + " (" + Fmt.pct(st.metricOf(m) / tot * 100) + ")")
                    }
                }
            }
        }
    }
}

@Composable
private fun DevModelCard(st: AppState, d: Overview, p: Palette) {
    val rows = d.j.arr("by_device_model")
    val models = rows.map { it.optString("model") }.distinct()
    val devs = rows.map { it.optString("device_id") }.distinct()
    val v = HashMap<String, Double>()
    for (r in rows) { val k = r.optString("device_id") + "|" + r.optString("model"); v[k] = (v[k] ?: 0.0) + st.metricOf(r) }
    val totals = devs.associateWith { id -> models.sumOf { v["$id|$it"] ?: 0.0 } }
    val order = devs.sortedByDescending { totals[it] }
    val top = max(1e-9, totals.values.maxOrNull() ?: 0.0)
    val fam = HashMap<String, Int>()
    val mc = models.associateWith { val f = Fmt.family(it); val i = fam.getOrDefault(f, 0); fam[f] = i + 1; shade(p.model(it), i) }
    Card {
        H2("Models per person")
        if (order.isEmpty()) { Empty("No usage in this range."); return@Card }
        for (id in order) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(d.name(id), fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.width(96.dp))
                StackBar(models.map { Part((v["$id|$it"] ?: 0.0) / top * 100, mc[it]!!.c()) }, 14.dp, Modifier.weight(1f))
                Gap(6); Small(st.fmtMetric(d, totals[id] ?: 0.0), modifier = Modifier.width(58.dp))
            }
        }
        Legend(models.map { mc[it]!! to Fmt.modelLabel(it) })
    }
}

@Composable
private fun HoursCard(st: AppState, d: Overview) {
    val rows = LinkedHashMap<String, DoubleArray>()
    for (r in d.j.arr("by_hour")) rows.getOrPut(r.optString("device_id")) { DoubleArray(24) }[r.optInt("h").coerceIn(0, 23)] += st.metricOf(r)
    val ids = rows.keys.sortedByDescending { rows[it]!!.sum() }
    val w = st.work
    Card {
        H2("Time of day", "Your local time. Shaded columns = outside office hours (${Fmt.hourLabel(w.start)}–${Fmt.hourLabel(w.end)}, change in Settings).")
        if (ids.isEmpty()) { Empty("No usage in this range."); return@Card }
        Row {
            Column(Modifier.width(84.dp)) { for (id in ids) Box(Modifier.height(18.dp), contentAlignment = Alignment.CenterStart) { Text(d.name(id), fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) } }
            Box(Modifier.weight(1f)) { HourHeat(ids.map { d.color(it).c() to rows[it]!! }) { w.offHour(it) } }
            Column(Modifier.width(44.dp), horizontalAlignment = Alignment.End) {
                for (id in ids) {
                    val v = rows[id]!!; val tot = v.sum(); val off = (0 until 24).filter { w.offHour(it) }.sumOf { v[it] }
                    Box(Modifier.height(18.dp), contentAlignment = Alignment.CenterEnd) {
                        Text(if (tot > 0) Fmt.pct(off / tot * 100) else "—", fontSize = 11.sp, fontWeight = if (tot > 0 && off / tot >= 0.2) FontWeight.Bold else FontWeight.Normal,
                            color = if (tot > 0 && off / tot >= 0.2) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface)
                    }
                }
            }
        }
        Small("Right column: share used outside office hours.")
    }
}

@Composable
private fun HitsCard(d: Overview) {
    val hits = d.j.arr("limit_hits")
    val titles = d.sessions.associate { it.optString("session_id") to it.str("project") }
    Card {
        H2("Limits reached")
        if (hits.isEmpty()) Empty("Nobody hit a limit in this range.")
        for (h in hits) {
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Row {
                Column(Modifier.weight(1f)) {
                    Text(d.name(h.str("device_id")), fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                    Small(Fmt.bucketName(h.str("limit_type") ?: "limit") + " · " + (titles[h.optString("session_id")] ?: "—"))
                }
                Column(horizontalAlignment = Alignment.End) { Small(Fmt.dt(h.time("ts")), MaterialTheme.colorScheme.onSurface, true); Small("resets " + Fmt.dt(h.time("resets_at"))) }
            }
        }
    }
}

