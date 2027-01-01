import groovy.json.JsonSlurper
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

// The team's server (URL + publishable key, no secret) from build/team.json, as in the desktop installers.
val team: Map<*, *> = rootProject.file("../build/team.json").takeIf { it.exists() }
    ?.let { JsonSlurper().parseText(it.readText()) as Map<*, *> } ?: emptyMap<String, String>()
fun q(s: Any?) = "\"" + (s ?: "").toString().replace("\\", "\\\\").replace("\"", "\\\"") + "\""

// The same signing key as the earlier app, so this installs over it (build/, not in git).
val ks = rootProject.file("../build/mobile-release.jks")
val ksPass = rootProject.file("../build/mobile-release.pass").takeIf { it.exists() }?.readText()?.trim()

android {
    namespace = "com.wixpa.claudeusage.admin"
    compileSdk { version = release(37) { minorApiLevel = 2 } }
    defaultConfig {
        applicationId = "com.wixpa.claudeusage.admin"
        minSdk = 26
        targetSdk = 36
        versionCode = 3
        versionName = "2.0.0"
        buildConfigField("String", "SERVER_URL", q(team["serverUrl"]))
        buildConfigField("String", "PUBLIC_KEY", q(team["publicKey"]))
    }
    signingConfigs {
        if (ks.exists() && ksPass != null) create("release") {
            storeFile = ks; storePassword = ksPass; keyAlias = "usage-admin"; keyPassword = ksPass
        }
    }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.findByName("release")
        }
    }
    buildFeatures { compose = true; buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.activity:activity-compose:1.13.1")
}
