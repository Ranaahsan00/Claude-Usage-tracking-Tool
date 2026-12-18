package com.wixpa.claudeusage.admin;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.text.TextUtils;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * About every 15 minutes (Android's shortest period) asks the server for pending
 * join requests and shows a notification for new ones. Uses the sign-in that the
 * page saved; never the password.
 */
public class PollJob extends JobService {
    static final Object LOCK = new Object();
    static final int JOB_ID = 7101;
    static final int NOTE_ID = 7102;
    private static final String CHANNEL = "join_requests";

    static void schedule(Context ctx) {
        JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        for (JobInfo j : js.getAllPendingJobs()) if (j.getId() == JOB_ID) return;
        js.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(ctx, PollJob.class))
                .setPeriodic(15 * 60 * 1000L)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPersisted(true)
                .build());
    }

    @Override
    public boolean onStartJob(final JobParameters params) {
        new Thread(() -> {
            try { check(getApplicationContext()); } catch (Exception ignored) { /* try again next time */ }
            jobFinished(params, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) { return true; }

    static void check(Context ctx) throws Exception {
        SharedPreferences prefs = ctx.getSharedPreferences(Bridge.PREFS, Context.MODE_PRIVATE);
        JSONObject s;
        synchronized (LOCK) {
            String raw = prefs.getString("session", null);
            if (raw == null) return;
            s = new JSONObject(raw);
            String url = s.optString("url"), key = s.optString("key");
            if (url.isEmpty() || key.isEmpty() || s.optString("refresh_token").isEmpty()) return;
            if (System.currentTimeMillis() > s.optLong("expires_at") - 60_000) {
                JSONObject body = new JSONObject().put("refresh_token", s.getString("refresh_token"));
                JSONObject j = new JSONObject(post(url + "/auth/v1/token?grant_type=refresh_token", key, null, body.toString()));
                s.put("access_token", j.getString("access_token"));
                s.put("refresh_token", j.getString("refresh_token"));
                s.put("expires_at", System.currentTimeMillis() + j.optLong("expires_in", 3600) * 1000);
                prefs.edit().putString("session", s.toString()).commit();
            }
        }
        JSONObject r = new JSONObject(post(s.getString("url") + "/rest/v1/rpc/admin_requests", s.getString("key"), s.getString("access_token"), "{}"));
        JSONArray list = r.optJSONArray("requests");
        if (list == null) return;

        List<String> names = new ArrayList<>();
        Set<String> pendingIds = new HashSet<>();
        Set<String> known;
        synchronized (LOCK) {
            known = new HashSet<>(Arrays.asList(prefs.getString("notified", "").split(",")));
        }
        for (int i = 0; i < list.length(); i++) {
            JSONObject q = list.getJSONObject(i);
            if (!"pending".equals(q.optString("status"))) continue;
            String id = q.optString("id");
            pendingIds.add(id);
            if (!known.contains(id)) names.add(q.optString("name", "Someone"));
        }
        synchronized (LOCK) { prefs.edit().putString("notified", TextUtils.join(",", pendingIds)).commit(); }
        if (!names.isEmpty()) notifyNew(ctx, names, pendingIds.size());
    }

    private static void notifyNew(Context ctx, List<String> names, int waiting) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Join requests", NotificationManager.IMPORTANCE_HIGH));
        }
        Intent open = new Intent(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String title = names.size() == 1 ? names.get(0) + " wants to join" : names.size() + " people want to join";
        String text = waiting == 1 ? "Tap to approve or reject" : waiting + " requests are waiting. Tap to review.";
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(ctx, CHANNEL) : new Notification.Builder(ctx);
        b.setSmallIcon(R.drawable.ic_note)
                .setContentTitle(title)
                .setContentText(text)
                .setContentIntent(pi)
                .setAutoCancel(true);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_HIGH);
        nm.notify(NOTE_ID, b.build());
    }

    private static String post(String url, String key, String bearer, String body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod("POST");
        c.setConnectTimeout(20000);
        c.setReadTimeout(30000);
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json");
        c.setRequestProperty("apikey", key);
        if (bearer != null) c.setRequestProperty("Authorization", "Bearer " + bearer);
        try (OutputStream o = c.getOutputStream()) { o.write(body.getBytes(StandardCharsets.UTF_8)); }
        int code = c.getResponseCode();
        InputStream in = code < 400 ? c.getInputStream() : c.getErrorStream();
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        if (in != null) {
            byte[] chunk = new byte[8192];
            for (int n; (n = in.read(chunk)) > 0; ) buf.write(chunk, 0, n);
            in.close();
        }
        c.disconnect();
        String text = buf.toString("UTF-8");
        if (code >= 400) throw new Exception("HTTP " + code + ": " + text);
        return text;
    }
}
