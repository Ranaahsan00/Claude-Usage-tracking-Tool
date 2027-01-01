package com.wixpa.claudeusage.admin

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class ApiError(message: String, val status: Int = 0) : Exception(message)

/** The admin's sign-in: access + refresh token. The password is never kept. */
data class Session(val url: String, val key: String, val access: String, val refresh: String, val expiresAt: Long, val email: String?) {
    fun toJson(): String = JSONObject()
        .put("url", url).put("key", key).put("access", access).put("refresh", refresh)
        .put("expiresAt", expiresAt).put("email", email ?: "").toString()

    companion object {
        fun fromJson(s: String): Session? = try {
            val j = JSONObject(s)
            Session(j.getString("url"), j.getString("key"), j.getString("access"), j.getString("refresh"), j.getLong("expiresAt"), j.optString("email").ifEmpty { null })
        } catch (_: Exception) { null }
    }
}

/**
 * Small settings store. The sign-in is encrypted with a key that never leaves
 * this phone's Android Keystore.
 */
class Store(ctx: Context) {
    private val sp = ctx.applicationContext.getSharedPreferences("usage_admin", Context.MODE_PRIVATE)

    fun get(k: String, d: String): String = sp.getString(k, d) ?: d
    fun set(k: String, v: String) { sp.edit().putString(k, v).apply() }
    fun getBool(k: String, d: Boolean) = sp.getBoolean(k, d)
    fun setBool(k: String, v: Boolean) { sp.edit().putBoolean(k, v).apply() }

    var session: Session?
        get() = sp.getString("session", null)?.let { decrypt(it) }?.let { Session.fromJson(it) }
        set(v) { sp.edit().apply { if (v == null) remove("session") else putString("session", encrypt(v.toJson())) }.apply() }

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        g.init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        return g.generateKey()
    }

    private fun encrypt(s: String): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, key())
        val out = c.iv + c.doFinal(s.toByteArray())
        return Base64.encodeToString(out, Base64.NO_WRAP)
    }

    private fun decrypt(s: String): String? = try {
        val b = Base64.decode(s, Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, b, 0, 12))
        String(c.doFinal(b, 12, b.size - 12))
    } catch (_: Exception) { null }

    companion object { private const val ALIAS = "usage_admin_session" }
}

/** Supabase auth + rpc, the same calls the desktop dashboard makes (src/main/api.js). */
class Api(private val store: Store) {
    @Volatile var session: Session? = store.session
        private set

    val signedIn get() = session != null

    private fun request(url: String, key: String, bearer: String? = null, body: Any? = null): Any? {
        val c = try { URL(url).openConnection() as HttpURLConnection } catch (e: Exception) { throw ApiError("The server address is not valid") }
        try {
            c.connectTimeout = 15000; c.readTimeout = 30000
            c.requestMethod = "POST"
            c.setRequestProperty("apikey", key)
            c.setRequestProperty("Authorization", "Bearer " + (bearer ?: key))
            c.setRequestProperty("Content-Type", "application/json")
            c.doOutput = true
            c.outputStream.use { it.write((body ?: JSONObject()).toString().toByteArray()) }
            val code = c.responseCode
            val text = (if (code >= 400) c.errorStream else c.inputStream)?.bufferedReader()?.use { it.readText() } ?: ""
            if (code >= 400) {
                var msg = "HTTP $code"
                try {
                    val j = JSONObject(text)
                    msg = j.optString("message").ifEmpty { j.optString("error_description") }.ifEmpty { j.optString("msg") }.ifEmpty { j.optString("error") }.ifEmpty { msg }
                } catch (_: Exception) { if (text.isNotBlank()) msg = text.take(200) }
                throw ApiError(msg, code)
            }
            val t = text.trim()
            return when {
                t.isEmpty() || t == "null" -> null
                t.startsWith("{") -> JSONObject(t)
                t.startsWith("[") -> JSONArray(t)
                else -> t
            }
        } catch (e: ApiError) { throw e } catch (e: IOException) {
            throw ApiError("Cannot reach the server — check your internet connection")
        } finally { c.disconnect() }
    }

    private fun base(u: String) = u.trim().trimEnd('/').let { if (it.startsWith("http")) it else "https://$it" }

    private fun save(url: String, key: String, j: JSONObject, email: String?) {
        val s = Session(url, key, j.getString("access_token"), j.getString("refresh_token"),
            System.currentTimeMillis() + j.optLong("expires_in", 3600) * 1000,
            j.optJSONObject("user")?.optString("email")?.ifEmpty { null } ?: email)
        session = s; store.session = s
    }

    fun signIn(serverUrl: String, key: String, email: String, password: String) {
        val url = base(serverUrl)
        val j = request("$url/auth/v1/token?grant_type=password", key.trim(), body = JSONObject().put("email", email.trim()).put("password", password)) as JSONObject
        save(url, key.trim(), j, email.trim())
        try { rpc("admin_whoami") } catch (e: Exception) { signOutLocal(); throw e }
    }

    @Synchronized private fun fresh(force: Boolean = false): Session {
        val s = session ?: throw ApiError("Not signed in", 401)
        if (!force && System.currentTimeMillis() < s.expiresAt - 60000) return s
        try {
            val j = request("${s.url}/auth/v1/token?grant_type=refresh_token", s.key, body = JSONObject().put("refresh_token", s.refresh)) as JSONObject
            save(s.url, s.key, j, s.email)
        } catch (e: ApiError) {
            if (e.status in 400..401) { signOutLocal(); throw ApiError("Sign-in required", 401) }
            throw e
        }
        return session!!
    }

    fun rpc(fn: String, args: JSONObject = JSONObject()): Any? {
        val s = fresh()
        return try {
            request("${s.url}/rest/v1/rpc/$fn", s.key, s.access, args)
        } catch (e: ApiError) {
            if (e.status != 401) throw e
            val s2 = fresh(force = true)
            request("${s2.url}/rest/v1/rpc/$fn", s2.key, s2.access, args)
        }
    }

    fun obj(fn: String, args: JSONObject = JSONObject()): JSONObject = (rpc(fn, args) as? JSONObject) ?: JSONObject()

    fun signOut() {
        val s = session ?: return
        try { request("${s.url}/auth/v1/logout", s.key, s.access) } catch (_: Exception) { }
        signOutLocal()
    }

    fun signOutLocal() { session = null; store.session = null }

    /** Newest signed version on the update server (only the number is read here). */
    fun latestVersion(): Pair<String, Long?>? = try {
        val c = URL(UPDATE_URL + "?t=" + System.currentTimeMillis() / 60000).openConnection() as HttpURLConnection
        c.connectTimeout = 15000; c.readTimeout = 20000
        val t = c.inputStream.bufferedReader().use { it.readText() }
        c.disconnect()
        val p = JSONObject(String(Base64.decode(JSONObject(t).getString("p"), Base64.DEFAULT)))
        p.getString("version") to Fmt.ts(p.optString("published_at"))
    } catch (_: Exception) { null }

    companion object {
        const val UPDATE_URL = "https://raw.githubusercontent.com/Ranaahsan00/Claude-Usage-tracking-Tool/updates/latest.json"

        fun setupCode(url: String, key: String, token: String, name: String): String {
            val j = JSONObject().put("u", url).put("k", key).put("t", token).put("n", name).toString()
            return "CUT1." + Base64.encodeToString(j.toByteArray(), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
        }

        fun teamCode(url: String, key: String): String {
            val j = JSONObject().put("u", url).put("k", key).put("n", "").toString()
            return "CUTTEAM." + Base64.encodeToString(j.toByteArray(), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
        }
    }
}
