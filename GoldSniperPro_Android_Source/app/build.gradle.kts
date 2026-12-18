plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("com.google.devtools.ksp")
}

// Aucun identifiant n'est fourni par défaut : renseigner derivAppId dans
// gradle.properties (ou -PderivAppId=...) après enregistrement sur developers.deriv.com.
val derivAppId: String = (project.findProperty("derivAppId") as String?)?.trim().orEmpty()
// Signature de publication : la clé vit HORS du dépôt (volume persistant), et les mots de
// passe ne passent que par l'environnement. Aucun secret dans Git, aucun secret dans l'APK.
val releaseKeystorePath: String? = System.getenv("GOLDSNIPER_KEYSTORE")?.trim()?.takeIf { it.isNotEmpty() }

val derivWsEndpoint: String = (project.findProperty("derivWsEndpoint") as String?)
    ?.trim()
    ?.takeIf { it.isNotEmpty() }
    ?: "wss://api.derivws.com/trading/v1/options/ws/public"

android {
    namespace = "com.goldsniper.pro"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.goldsniper.pro"
        minSdk = 26
        targetSdk = 35
        versionCode = 40
        versionName = "3.0.4"
        buildConfigField("String", "DERIV_APP_ID", "\"$derivAppId\"")
        buildConfigField("String", "DERIV_WS_ENDPOINT", "\"$derivWsEndpoint\"")
    }
    signingConfigs {
        if (releaseKeystorePath != null) {
            create("release") {
                storeFile = file(releaseKeystorePath)
                storePassword = System.getenv("GOLDSNIPER_STOREPASS")
                keyAlias = System.getenv("GOLDSNIPER_KEYALIAS") ?: "goldsniper"
                keyPassword = System.getenv("GOLDSNIPER_KEYPASS")
                enableV1Signing = true
                enableV2Signing = true
            }
        }
    }

    buildTypes {
        release {
            if (releaseKeystorePath != null) signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = false
            isShrinkResources = false
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    testOptions {
        unitTests.isIncludeAndroidResources = true
    }

    // Contrôle de connexion réelle à l'API publique Deriv (aucune simulation) :
    // ./gradlew :app:derivLiveCheck -PderivLiveSeconds=30
    tasks.register<JavaExec>("derivLiveCheck") {
        group = "verification"
        description = "Ouvre une vraie connexion au WebSocket public Deriv et vérifie ticks et historique."
        dependsOn("compileDebugUnitTestKotlin")
        classpath = files(
            tasks.named("compileDebugUnitTestKotlin"),
            configurations.getByName("debugUnitTestRuntimeClasspath"),
        )
        mainClass.set("com.goldsniper.pro.tools.DerivLiveCheck")
        args = listOf((project.findProperty("derivLiveSeconds") as String?) ?: "30")
        standardOutput = System.out
    }
}

// Export des schémas Room : indispensable pour relire et tester les migrations.
ksp {
    arg("room.schemaLocation", "$projectDir/schemas")
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}
dependencies {
    implementation(platform("androidx.compose:compose-bom:2024.12.01"))
    implementation("androidx.activity:activity-compose:1.10.0")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("androidx.room:room-runtime:2.6.1")
    implementation("androidx.room:room-ktx:2.6.1")
    ksp("androidx.room:room-compiler:2.6.1")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    debugImplementation("androidx.compose.ui:ui-tooling")
    testImplementation("junit:junit:4.13.2")
    // Implémentation réelle de org.json pour les tests JVM (l'API Android est un stub)
    testImplementation("org.json:json:20240303")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.9.0")
    testImplementation("androidx.room:room-testing:2.6.1")
    testImplementation("org.robolectric:robolectric:4.14.1")
    testImplementation("androidx.test:core:1.6.1")
    testImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}

/**
 * Backtest hors JUnit, exécuté sur les données réelles : le **même** analyseur que
 * l'application, aucune réécriture. Arguments : chemin M5, chemin M15, limite optionnelle.
 */
tasks.register<JavaExec>("analysisBacktest") {
    group = "verification"
    description = "Backtest chronologique de l'analyse directionnelle (même code que l'app)"
    val testCompile = tasks.named("compileDebugUnitTestKotlin").get()
    dependsOn(testCompile)
    classpath = files(
        testCompile.outputs.files,
        android.sourceSets.getByName("testDebug").kotlin.directories,
        configurations.getByName("debugUnitTestRuntimeClasspath"),
    )
    mainClass.set("com.goldsniper.pro.engine.analysis.AnalysisBacktestRunner")
    args = listOf(
        project.findProperty("m5")?.toString() ?: "/tmp/long_m5.json",
        project.findProperty("m15")?.toString() ?: "/tmp/long_m15.json",
        project.findProperty("limit")?.toString() ?: "16038",
    )
}
