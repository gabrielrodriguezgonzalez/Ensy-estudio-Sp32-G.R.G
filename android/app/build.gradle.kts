plugins {
    id("com.android.application")
}

android {
    namespace = "com.gabrielrodriguezgonzalez.ensyestudiosp32"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.gabrielrodriguezgonzalez.ensyestudiosp32"
        minSdk = 24
        targetSdk = 37
        versionCode = 1
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = false
    }
}

// The site is already built into ../site; copy it into the APK assets before every Android build.
val copyWebAssets by tasks.registering(Copy::class) {
    from(rootProject.file("../site"))
    into(layout.projectDirectory.dir("src/main/assets/www"))
}

tasks.named("preBuild").configure { dependsOn(copyWebAssets) }
