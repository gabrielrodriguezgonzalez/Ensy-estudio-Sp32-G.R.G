# Ensy estudio Sp32 G.R.G

**Simulador de aprendizaje ESP32 / ESP32-S3 / ESP8266 / Arduino: 32 lecciones 3D, esquemas, código y monitor serie. PWA instalable + APK Android. Proyecto vinculado a [Sp32 Studio G.R.G](https://github.com/gabrielrodriguezgonzalez/Sp32-Studio-G.R.G).**

[![Abrir la PWA](https://img.shields.io/badge/abrir_la_PWA-gh--pages-1f6feb?style=for-the-badge)](https://gabrielrodriguezgonzalez.github.io/Ensy-estudio-Sp32-G.R.G/)
[![Descargar APK](https://img.shields.io/badge/descargar-APK-2ea44f?style=for-the-badge)](https://github.com/gabrielrodriguezgonzalez/Ensy-estudio-Sp32-G.R.G/releases/latest)
[![Licencia MIT](https://img.shields.io/badge/licencia-MIT-1f6feb?style=for-the-badge)](LICENSE)

> **Web/PWA:** <https://gabrielrodriguezgonzalez.github.io/Ensy-estudio-Sp32-G.R.G/>
>
> **Repositorio:** <https://github.com/gabrielrodriguezgonzalez/Ensy-estudio-Sp32-G.R.G>
>
> **APK v1.2.0 (archivo en el repo):** <https://gabrielrodriguezgonzalez.github.io/Ensy-estudio-Sp32-G.R.G/apk/Ensy-estudio-Sp32-G.R.G-v1.2.0.apk>
>
> **Release APK:** <https://github.com/gabrielrodriguezgonzalez/Ensy-estudio-Sp32-G.R.G/releases/tag/v1.2.0>
>
> **Proyecto vinculado:** <https://gabrielrodriguezgonzalez.github.io/Sp32-Studio-G.R.G/>

## ¿Qué incluye?

- **32 lecciones interactivas**: 20 lecciones originales del curso ESP32 + 12 lecciones ampliadas (BME280, MQTT, batería/sueño profundo, microSD, domótica, gas, humedad de suelo, NeoPixel, DHT22 y motor CC).
- **Placa 3D interactiva**: arrastra o usa WASD/Q/E/rueda para explorar; haz clic en componentes para inspeccionarlos.
- **Cableado y esquemas** por lección, con notas de seguridad.
- **Editor de código Arduino** con botón *Run* y monitor serie simulado.
- **Constructor de circuitos libre**: visor 3D con giro, zoom, deshacer/rehacer, ayuda por pin, guía para principiantes y componentes nuevos; comprueba cortos/polaridad, activa GPIO y guarda o exporta el diseño (JSON/PNG).
- **Selector de placa**: ESP32 DevKit, ESP32-S3, ESP8266 NodeMCU y Arduino Uno R3 (ficha y enlace al laboratorio ESP32-S3 de Sp32 Studio).
- **21 idiomas**, progreso guardado localmente y diseño adaptable a móvil.
- **PWA instalable** con service worker para uso offline.
- **APK Android** WebView que sirve la PWA desde assets, sin depender de internet.

## Constructor de circuitos («Mi tablero»)

Abre **Circuito** en el menú lateral o la tarjeta **Crea tu circuito** de la portada.

- Elige placa: ESP32 DevKit, ESP32-S3 DevKitC-1, ESP8266 NodeMCU o Arduino Uno R3.
- Coloca componentes desde la paleta (LED, resistencia, pulsador, zumbador, LDR, PIR, servo, potenciómetro, OLED, LED RGB, diodo, condensador, transistor, relé, DHT11, HC-SR04, MQ-2, humedad de suelo y tira NeoPixel) y arrástralos por el tablero 3D.
- Toca cualquier pin para ver su nombre, función y la conexión correcta; la primera vez, una guía explica cómo conectar cada componente.
- Cablea con la herramienta **Cablear**: toca un pin y luego otro; cambia el color del cable.
- Gira, inclina, acerca y desplaza la vista; usa **Deshacer/Rehacer** para revertir cambios.
- Usa **Comprobar** para validar continuidad, polaridad, cortos, resistencias y lecturas analógicas; activa GPIO y entradas desde el panel inferior.
- Carga una de las 12 plantillas, guarda en el navegador o exporta/importa JSON y exporta una imagen PNG.

El comprobador es educativo: no ejecuta firmware ni sustituye a un simulador eléctrico SPICE.

## Alcance del simulador (importante)

No es un emulador de firmware ni controla hardware real. El botón *Run* interpreta un subconjunto de órdenes Arduino en el navegador y actualiza una representación visual del montaje: `digitalWrite`, `analogRead`, `delay`, `tone`, etc. El código C++ de ejemplo se muestra para aprender, pero **no se compila ni se sube a una placa**. Para Wi-Fi, Bluetooth, RFID o sonido reales se necesita hardware físico.

## Desarrollo (PWA)

El sitio es estático, no requiere `build`:

```sh
npm test
npm start   # http://127.0.0.1:8080/
```

Para probar en el teléfono, abre la PWA publicada e instálala desde el navegador (Chrome/Edge: *Instalar aplicación*; Safari: *Compartir → Añadir a pantalla de inicio*).

## APK Android

```sh
# En este dispositivo (Android SDK dentro del contenedor Ubuntu):
cd android
./build-apk.sh
# Resultado: android/app/build/outputs/apk/debug/app-debug.apk
```

El script copia `site/` en `android/app/src/main/assets/www`, compila con `aapt2 + javac + d8 + apksigner` y firma con la clave de debug. `applicationId`: `com.gabrielrodriguezgonzalez.ensyestudiosp32`.

También hay wrapper Gradle en `android/` (`./gradlew assembleDebug`) si se ejecuta en un entorno con Android SDK y red para descargar plugins.

## Despliegue

Cada push a `main` ejecuta `.github/workflows/pages.yml`: verifica el snapshot y publica `site/` en GitHub Pages. Las lecciones adicionales viven en `site/library/`; las adaptaciones al bundle original están en `scripts/apply-customizations.mjs` con comprobaciones de idempotencia.

## Licencia y avisos

MIT. Consulta [LICENSE](LICENSE). Los avisos de licencias de terceros (fuentes y three.js) están en `site/notices/`.
