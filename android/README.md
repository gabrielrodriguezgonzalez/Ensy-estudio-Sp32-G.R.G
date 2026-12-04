# Android

Wrapper WebView del sitio estático de **Ensy estudio Sp32 G.R.G**. Sirve la copia de `../site`
guardada en `app/src/main/assets/www` bajo `https://app.local`, así que las lecciones, el
simulador 3D y sus recursos funcionan sin conexión.

## Estructura

- `app/src/main/AndroidManifest.xml` — actividad única, `applicationId` y versión.
- `app/src/main/java/.../MainActivity.java` — WebView, interceptación de `https://app.local`
  contra los assets, enlaces externos en el navegador y botón atrás (incluido el back
  predictivo de Android 13+).
- `app/src/main/assets/www/` — copia de `../site` (HTML, JS, CSS, fuentes, iconos, miniaturas).
- `app/src/main/res/` — nombre visible, tema claro y launcher icons tomados de los iconos del sitio.
- `build-apk.sh` — compilación sin Gradle usando las herramientas del SDK.

`site/` sigue siendo la fuente. `build-apk.sh` vuelve a copiar `../site` a
`app/src/main/assets/www` antes de compilar; si editas el sitio, basta con volver a ejecutar el
script. La tarea de Gradle `copyWebAssets` hace lo mismo en una compilación normal.

## Compilar el APK (recomendado en el teléfono)

El SDK de Android de este dispositivo vive dentro del contenedor Ubuntu, así que ejecuta el
script con `adev` desde la raíz del repo:

```sh
adev bash android/build-apk.sh
```

El script detecta el SDK (`/root/android-sdk`), usa `build-tools/36.0.0` y
`platforms/android-37/android.jar`, y deja el APK en:

```
android/app/build/outputs/apk/debug/app-debug.apk
```

La primera vez genera `android/debug.keystore` y firma con la clave de debug para que el APK se
pueda instalar directamente. Para publicar hay que usar una clave propia.

Nota: el repositorio está en almacenamiento compartido (`/storage/emulated/0/...`), donde el
sistema no permite marcar el bit de ejecución. Por eso hay que invocarlo con `bash
android/build-apk.sh` (o `adev bash ...`); `./android/build-apk.sh` puede fallar con
«Permission denied».

El SDK incluye `zipalign` para x86-64, que no corre en la CPU arm64 de este teléfono. El script
lo intenta y, si no puede, firma directamente la salida de `aapt2`; el APK instala igual (no
lleva bibliotecas `.so`).

## Compilar con Gradle (opcional, requiere red)

```sh
cd android
./gradlew assembleDebug
```

Gradle descarga el plugin de Android (`9.5.1`) y su distribución; en el teléfono puede tardar o
fallar si la red no llega a `services.gradle.org` / Maven. Para eso está `build-apk.sh`.

## Configuración

- `applicationId`: `com.gabrielrodriguezgonzalez.ensyestudiosp32`
- Nombre visible: **Ensy estudio Sp32 G.R.G**
- `versionCode`: 1
- `versionName`: 1.0.0
- `minSdk`: 24
- `targetSdk`: 37

El contenido es un simulador educativo: no controla hardware real ni ejecuta firmware compilado.
