package com.wixpa.claudeusage.admin;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.JavascriptInterface;

/** Lets the page keep its sign-in in app-private storage that the background checker can read too. */
public class Bridge {
    static final String PREFS = "cua";
    private final SharedPreferences prefs;

    Bridge(Context ctx) {
        prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @JavascriptInterface
    public String get(String key) {
        synchronized (PollJob.LOCK) { return prefs.getString(key, null); }
    }

    @JavascriptInterface
    public void set(String key, String value) {
        synchronized (PollJob.LOCK) { prefs.edit().putString(key, value).commit(); }
    }

    @JavascriptInterface
    public void remove(String key) {
        synchronized (PollJob.LOCK) { prefs.edit().remove(key).commit(); }
    }

    /** Requests the owner has already seen in the app: no notification for these. */
    @JavascriptInterface
    public void seen(String idsCsv) {
        synchronized (PollJob.LOCK) { prefs.edit().putString("notified", idsCsv == null ? "" : idsCsv).commit(); }
    }
}
