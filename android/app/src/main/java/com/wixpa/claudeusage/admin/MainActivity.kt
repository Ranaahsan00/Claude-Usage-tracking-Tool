package com.wixpa.claudeusage.admin

import android.Manifest
import android.app.DatePickerDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import java.time.LocalDate

class MainActivity : ComponentActivity() {
    private lateinit var st: AppState

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Notify.init(this)
        st = AppState(this)
        openTab(intent)
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        Notify.schedule(this)
        setContent { App(st) }
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); openTab(intent) }
    private fun openTab(i: Intent?) { if (i?.getStringExtra("tab") == "team") st.tab = Tab.Team }

    override fun onResume() { super.onResume(); st.resumed = true; st.refresh(true) }
    override fun onPause() { super.onPause(); st.resumed = false }
}

@Composable
fun App(st: AppState) {
    val dark = when (st.dark) { "dark" -> true; "light" -> false; else -> isSystemInDarkTheme() }
    MaterialTheme(colorScheme = scheme(st.palette, dark)) {
        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
            if (!st.signedIn) Login(st) else Main(st)
        }
    }
}

@Composable
fun Login(st: AppState) {
    var url by remember { mutableStateOf(st.serverUrl) }
    var key by remember { mutableStateOf(st.publicKey) }
    var email by remember { mutableStateOf(st.store.get("lastEmail", "")) }
    var pass by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    var showServer by remember { mutableStateOf(url.isEmpty() || key.isEmpty()) }
    Column(Modifier.fillMaxSize().statusBarsPadding().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Gap(30)
        Box(Modifier.size(54.dp).background(MaterialTheme.colorScheme.primary, RoundedCornerShape(16.dp)), contentAlignment = Alignment.Center) {
            Text("U", color = Color.White, fontSize = 26.sp, fontWeight = FontWeight.Bold)
        }
        Text("Usage Admin", fontSize = 26.sp, fontWeight = FontWeight.Bold)
        Text("Sign in with the same owner email and password as the desktop dashboard.", color = muted)
        Card {
            OutlinedTextField(email, { email = it }, label = { Text("Email") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email))
            OutlinedTextField(pass, { pass = it }, label = { Text("Password") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
            if (showServer) {
                OutlinedTextField(url, { url = it }, label = { Text("Supabase project URL") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(key, { key = it }, label = { Text("Publishable key") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            } else TextButton(onClick = { showServer = true }) { Text("Server: " + url.removePrefix("https://"), fontSize = 12.sp) }
            if (err != null) Text(err!!, color = MaterialTheme.colorScheme.error, fontSize = 13.sp)
            Button(onClick = {
                busy = true; err = null
                st.store.set("lastEmail", email.trim())
                st.signIn(url, key, email, pass) { e -> busy = false; err = e; if (e == null) pass = "" }
            }, enabled = !busy && email.isNotBlank() && pass.isNotEmpty() && url.isNotBlank() && key.isNotBlank(),
                modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp)) { Text(if (busy) "Signing in…" else "Sign in") }
        }
        Small("The password is not saved on this phone. Only the sign-in is kept, encrypted, until you sign out.")
    }
}

@Composable
fun Main(st: AppState) {
    val snack = remember { SnackbarHostState() }
    var session by remember { mutableStateOf<org.json.JSONObject?>(null) }
    LaunchedEffect(st.toast) { st.toast?.let { snack.showSnackbar(it); st.toast = null } }
    LaunchedEffect(Unit) {
        st.loadLatest()
        while (true) { delay(10000); if (st.resumed && st.tab != Tab.Settings) st.refresh() }
    }
    LaunchedEffect(st.data) { st.noMoreWaiting() }
    BackHandler(enabled = session != null) { session = null }
    BackHandler(enabled = session == null && st.tab != Tab.Overview) { st.tab = Tab.Overview }

    if (session != null) { SessionDetail(st, session!!) { session = null }; return }

    Scaffold(
        snackbarHost = { SnackbarHost(snack) },
        bottomBar = {
            NavigationBar(containerColor = MaterialTheme.colorScheme.surface, tonalElevation = 0.dp) {
                for (t in Tab.entries) {
                    NavigationBarItem(selected = st.tab == t, onClick = {
                        st.tab = t
                        if (t == Tab.Prompts) st.loadPrompts(true)
                        if (t == Tab.Team) st.loadRequests()
                        if (t == Tab.Settings) st.loadLatest()
                    }, label = { Text(if (t == Tab.Team) "Team" else t.title, fontSize = 11.sp, maxLines = 1) }, icon = {
                        val g = Glyph.valueOf(t.name)
                        if (t == Tab.Team && st.pending > 0) BadgedBox(badge = { Badge { Text(st.pending.toString()) } }) { TabIcon(g, MaterialTheme.colorScheme.onSurface) }
                        else TabIcon(g, MaterialTheme.colorScheme.onSurface)
                    })
                }
            }
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { pad ->
        Column(Modifier.padding(pad).fillMaxSize()) {
            Header(st)
            when (st.tab) {
                Tab.Overview -> OverviewScreen(st)
                Tab.Sessions -> SessionsScreen(st) { session = it }
                Tab.Prompts -> PromptsScreen(st)
                Tab.Team -> TeamScreen(st)
                Tab.Settings -> SettingsScreen(st)
            }
        }
    }
}

@Composable
fun Header(st: AppState) {
    var custom by remember { mutableStateOf(false) }
    val now = System.currentTimeMillis()
    Column(Modifier.fillMaxWidth().statusBarsPadding().padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(st.tab.title, fontSize = 20.sp, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f), maxLines = 1)
            val ok = st.lastOk != null && st.lastErr == null
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable { st.refresh(true) }) {
                Box(Modifier.size(8.dp).background(if (st.lastErr != null) MaterialTheme.colorScheme.error else if (ok) Color(0xFF22A35A) else Color.Gray, CircleShape))
                Gap(4)
                Small(if (st.lastErr != null) "Offline" else if (st.lastOk != null) "Live · " + Fmt.ago(st.lastOk) else "Connecting…")
            }
        }
        if (st.lastErr != null) Small(st.lastErr!!.take(120), MaterialTheme.colorScheme.error)
        if (st.tab == Tab.Overview || st.tab == Tab.Sessions || st.tab == Tab.Prompts) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Picker("Range", listOf("today" to "Today", "yesterday" to "Yesterday", "7d" to "7 days", "30d" to "30 days", "planweek" to "Plan week", "custom" to "Custom…"), st.range) {
                    if (it == "custom") custom = true else { st.pickRange(it); if (st.tab == Tab.Prompts) st.loadPrompts(true) }
                }
                val accs = st.data?.accounts ?: emptyList()
                Picker("All accounts", listOf("" to "All accounts") + accs.map { it.uuid to (it.label + (it.tier?.let { t -> " · " + Fmt.tierLabel(t) } ?: "")) },
                    st.account, Modifier.weight(1f)) { st.setAccountTo(it) }
                if (st.tab != Tab.Prompts) Seg(listOf("cost" to "Limit", "tokens" to "Tokens"), st.metric) { st.setMetricTo(it) }
            }
            if (st.range == "custom") Small(st.bounds().label, bold = true, maxLines = 1)
        }
    }
    if (custom) CustomRange(st, onDone = { f, t -> custom = false; if (f != null && t != null) { st.setCustom(f, t); if (st.tab == Tab.Prompts) st.loadPrompts(true) } })
}

/** from / to days, or a whole month in one tap (the desktop's sidebar calendar) */
@Composable
fun CustomRange(st: AppState, onDone: (LocalDate?, LocalDate?) -> Unit) {
    val ctx = LocalContext.current
    val today = LocalDate.now()
    var from by remember { mutableStateOf(st.customFrom ?: today.minusDays(6)) }
    var to by remember { mutableStateOf(st.customTo ?: today) }
    var year by remember { mutableStateOf(today.year) }
    fun pick(d: LocalDate, set: (LocalDate) -> Unit) =
        DatePickerDialog(ctx, { _, y, m, day -> set(LocalDate.of(y, m + 1, day)) }, d.year, d.monthValue - 1, d.dayOfMonth).show()
    AlertDialog(onDismissRequest = { onDone(null, null) }, title = { Text("Custom range") }, text = {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Btn("From " + Fmt.short(from)) { pick(from) { from = it } }
                Btn("To " + Fmt.short(to)) { pick(to) { to = it } }
            }
            Small("Or a whole month:")
            Seg((today.year - 2..today.year).map { it.toString() to it.toString() }, year.toString()) { year = it.toInt() }
            val months = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
            for (row in 0 until 3) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                for (c in 0 until 4) {
                    val i = row * 4 + c
                    val first = LocalDate.of(year, i + 1, 1)
                    val on = from == first && to == first.plusMonths(1).minusDays(1)
                    Box(Modifier.weight(1f).background(if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(8.dp))
                        .clickable(enabled = !first.isAfter(today)) { onDone(first, first.plusMonths(1).minusDays(1)) }.padding(vertical = 8.dp), contentAlignment = Alignment.Center) {
                        Text(months[i], fontSize = 13.sp, color = if (on) Color.White else if (first.isAfter(today)) muted.copy(alpha = 0.4f) else MaterialTheme.colorScheme.onSurface)
                    }
                }
            }
        }
    }, confirmButton = { Button(onClick = { onDone(from, to) }) { Text("Show") } }, dismissButton = { TextButton(onClick = { onDone(null, null) }) { Text("Cancel") } })
}
