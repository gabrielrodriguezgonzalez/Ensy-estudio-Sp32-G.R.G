# Android

Wrapper WebView de la PWA de **Ensy estudio Sp32 G.R.G**. Sirve el sitio estático de `../site` desde los assets del APK bajo `https://app.local`, así que las 27 lecciones y simuladores funcionan sin conexión.

## Compilar en este dispositivo

```sh
# desde la raíz del repo (el montaje shared-storage no permite ejecutar ./)
bash android/build-apk.sh
```

El script copia `../site` a `app/src/main/assets/www`, compila con `aapt2 + javac + d8 + apksigner` y firma con la clave de debug. Salida:

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

Si el SDK no es visible desde el host, el script se relanza solo dentro del contenedor Ubuntu (`adev bash ...`). `zipalign` es x86-64 y no corre en arm64, pero no hace falta: no hay librerías nativas y la salida de `aapt2` se instala correctamente.

## Gradle (opcional)

```sh
pnpm test
bash android/gradlew assembleDebug
```

La tarea `copyWebAssets` copia `../site` antes de compilar. Requiere red para descargar AGP/Gradle.

- `applicationId`: `com.gabrielrodriguezgonzalez.ensyestudiosp32`
- `minSdk`: 24 · `targetSdk`: 37
- Nombre visible: **Ensy estudio Sp32 G.R.G**

El contenido simula ESP32 / ESP32-S3 / ESP8266: no controla hardware real ni ejecuta firmware compilado.
