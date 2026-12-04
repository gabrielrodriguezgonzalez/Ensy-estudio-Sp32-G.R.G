// Selector de modelo de placa para Ensy estudio Sp32 G.R.G.
// Las lecciones 3D usan la plaza ESP32 clásica; este selector guarda la
// preferencia, muestra la ficha del modelo y enlaza al simulador ESP32-S3
// de Sp32 Studio cuando corresponde.
(() => {
  const select = document.getElementById('board-model-select');
  if (!select) return;
  const brand = document.querySelector('.brand-text');
  const notes = {
    esp32: 'ESP32 DevKit · 2×CPU 240 MHz · Wi-Fi + BLE · 34 GPIO · 12-bit ADC',
    esp32s3: 'ESP32-S3 · CPU 240 MHz · Wi-Fi + BLE 5 · 45 GPIO · USB OTG · AI vector',
    esp8266: 'ESP8266 NodeMCU · CPU 80/160 MHz · Wi-Fi · 17 GPIO · 10-bit ADC',
  };
  const links = {
    esp32s3: 'https://gabrielrodriguezgonzalez.github.io/Sp32-Studio-G.R.G/',
  };
  const KEY = 'ensy-sp32:board-model';
  let note = document.getElementById('board-model-note');
  if (!note) {
    note = document.createElement('p');
    note.id = 'board-model-note';
    note.className = 'board-note';
    brand.appendChild(note);
  }
  const apply = (model) => {
    if (!Object.prototype.hasOwnProperty.call(notes, model)) model = 'esp32';
    select.value = model;
    note.innerHTML = '<b>' + notes[model] + '</b>';
    let link = document.getElementById('board-model-link');
    if (links[model]) {
      if (!link) {
        link = document.createElement('a');
        link.id = 'board-model-link';
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.style.cssText = 'display:inline-block;margin-top:6px;font:700 12px/1.2 Barlow,system-ui,sans-serif;color:#8a5a2b;text-decoration:underline';
        note.appendChild(link);
      }
      link.textContent = model === 'esp32s3' ? 'Abrir laboratorio ESP32-S3 en Sp32 Studio →' : 'Abrir proyecto vinculado →';
      link.href = links[model];
    } else if (link) {
      link.remove();
    }
    try { localStorage.setItem(KEY, model); } catch { /* almacenamiento no disponible */ }
  };
  apply(select.value);
  select.addEventListener('change', () => apply(select.value));
  // Registro del service worker para PWA/offline.
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
})();
