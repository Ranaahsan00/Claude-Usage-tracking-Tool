package com.wixpa.claudeusage.admin

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.app.Notification
import org.json.JSONObject

/** Join-request notifications, checked about every 15 minutes (Android's shortest period). */
object Notify {
    private const val CHANNEL = "join_requests"
    private const val JOB_ID = 7101
    private const val NOTE_ID = 7102

    fun schedule(ctx: Context) {
        val js = ctx.getSystemService(JobScheduler::class.java) ?: return
        if (js.allPendingJobs.any { it.id == JOB_ID }) return
        js.schedule(JobInfo.Builder(JOB_ID, ComponentName(ctx, PollJob::class.java))
            .setPeriodic(15 * 60 * 1000L).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build())
    }

    private fun pendingIds(r: JSONObject) = r.optJSONArray("requests").objs().filter { it.optString("status") == "pending" }

    /** requests the owner has seen in the app get no notification */
    fun seen(store: Store, r: JSONObject) {
        store.set("notified", pendingIds(r).joinToString(",") { it.optString("id") })
        if (pendingIds(r).isEmpty()) cancel()
    }

    private var appContext: Context? = null
    fun init(ctx: Context) { appContext = ctx.applicationContext }
    private fun cancel() {
        appContext?.getSystemService(NotificationManager::class.java)?.cancel(NOTE_ID)
    }

    fun check(ctx: Context) {
        val store = Store(ctx)
        if (!store.getBool("notify", true)) return
        val api = Api(store)
        if (!api.signedIn) return
        val r = api.obj("admin_requests")
        val pend = pendingIds(r)
        val known = store.get("notified", "").split(",").filter { it.isNotEmpty() }.toSet()
        val fresh = pend.filter { it.optString("id") !in known }
        store.set("notified", pend.joinToString(",") { it.optString("id") })
        if (fresh.isEmpty()) return
        val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Join requests", NotificationManager.IMPORTANCE_DEFAULT))
        val title = if (fresh.size == 1) "${fresh[0].optString("name")} wants to join" else "${fresh.size} new join requests"
        val text = if (fresh.size == 1) (fresh[0].str("hostname") ?: "A laptop") + " is waiting for your approval" else fresh.joinToString(", ") { it.optString("name") }
        val open = PendingIntent.getActivity(ctx, 0, Intent(ctx, MainActivity::class.java).putExtra("tab", "team").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        nm.notify(NOTE_ID, Notification.Builder(ctx, CHANNEL).setSmallIcon(R.drawable.ic_note).setContentTitle(title).setContentText(text)
            .setContentIntent(open).setAutoCancel(true).build())
    }
}

class PollJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        Thread {
            try { Notify.check(applicationContext) } catch (_: Exception) { /* try again next time */ }
            jobFinished(params, false)
        }.start()
        return true
    }

    override fun onStopJob(params: JobParameters) = true
}
