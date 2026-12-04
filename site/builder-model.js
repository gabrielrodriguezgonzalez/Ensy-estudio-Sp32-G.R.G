// Modelo de circuito para "Mi tablero" de Ensy estudio Sp32 G.R.G.
// Sin dependencias: catálogo de componentes, motor de comprobación y plantillas.
// El motor no es un simulador SPICE: comprueba continuidad, polaridad, cortos y
// lecturas analógicas básicas para enseñar cómo se conecta un circuito real.

export const BOARDS = {
  esp32: { label: "ESP32 DevKit", w: 216, h: 320, top: 34, step: 19, pins: boardPins("esp32", 216) },
  esp32s3: { label: "ESP32-S3 DevKitC-1", w: 228, h: 350, top: 30, step: 16, pins: boardPins("esp32s3", 228) },
  esp8266: { label: "ESP8266 NodeMCU", w: 216, h: 320, top: 34, step: 19, pins: boardPins("esp8266", 216) },
};

function boardPin(side, index, label, role, gpio) {
  return { id: `${side}${index}`, label, side, role, gpio };
}

function roleFor(label) {
  const text = String(label);
  if (text === "3V3" || text === "3.3V") return { role: "3v3" };
  if (text === "GND") return { role: "gnd" };
  if (text === "VIN" || text === "5V") return { role: "vin" };
  if (text === "EN" || text === "RST") return { role: "reset" };
  if (text === "A0") return { role: "adc", gpio: 17 };
  if (text === "VP") return { role: "gpio", gpio: 36 };
  if (text === "VN") return { role: "gpio", gpio: 39 };
  if (/^\d+$/.test(text)) return { role: "gpio", gpio: Number(text) };
  const d = text.match(/^D(\d)$/);
  if (d) return { role: "gpio", gpio: [16, 5, 4, 0, 2, 14, 12, 13, 15][Number(d[1])] };
  if (text === "RX") return { role: "gpio", gpio: 3, uart: true };
  if (text === "TX") return { role: "gpio", gpio: 1, uart: true };
  return { role: "other" };
}

function boardPins(variant, width) {
  const layout = {
    esp32: {
      left: ["EN", "VP", "VN", "34", "35", "32", "33", "25", "26", "27", "14", "12", "13", "GND", "VIN"],
      right: ["3V3", "GND", "15", "2", "4", "16", "17", "5", "18", "19", "21", "3", "1", "22", "23"],
      top: 34, step: 19,
    },
    esp32s3: {
      left: ["3V3", "3V3", "RST", "4", "5", "6", "7", "15", "16", "17", "18", "8", "3", "46", "9", "10", "11", "12", "13", "14"],
      right: ["GND", "GND", "43", "44", "1", "2", "42", "41", "40", "39", "38", "37", "36", "35", "0", "45", "48", "47", "21", "20"],
      top: 30, step: 16,
    },
    esp8266: {
      left: ["A0", "RSV", "RSV", "SD3", "SD2", "SD1", "CMD", "SD0", "CLK", "GND", "3V3", "EN", "RST", "GND", "VIN"],
      right: ["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "RX", "TX", "GND", "3V3", "GND", "3V3"],
      top: 34, step: 19,
    },
  }[variant];
  const pins = [];
  const add = (label, side, index) => {
    const role = roleFor(label);
    const pin = boardPin(side, index, label, role.role, role.gpio);
    pin.x = side === "l" ? 0 : width;
    pin.y = layout.top + index * layout.step;
    pins.push(pin);
  };
  layout.left.forEach((label, index) => add(label, "l", index));
  layout.right.forEach((label, index) => add(label, "r", index));
  return pins;
}

export const TYPES = {
  ...Object.fromEntries(Object.entries(BOARDS).map(([id, board]) => [id, {
    kind: "board", label: board.label, w: board.w, h: board.h, pins: board.pins,
    props: {},
  }])),
  led: {
    kind: "part", label: "LED", w: 64, h: 50,
    pins: [pin("a", "A", 0, 25, "anode"), pin("k", "K", 64, 25, "cathode")],
    props: { color: "red", label: "LED" },
  },
  resistor: {
    kind: "part", label: "Resistencia", w: 86, h: 30,
    pins: [pin("1", "1", 0, 15, "passive"), pin("2", "2", 86, 15, "passive")],
    props: { value: "330", label: "R" },
  },
  button: {
    kind: "part", label: "Pulsador", w: 66, h: 52,
    pins: [pin("1", "1", 0, 26, "passive"), pin("2", "2", 66, 26, "passive")],
    props: { label: "Pulsador" },
  },
  buzzer: {
    kind: "part", label: "Zumbador", w: 58, h: 54,
    pins: [pin("p", "+", 0, 27, "anode"), pin("n", "−", 58, 27, "cathode")],
    props: { label: "Zumbador" },
  },
  ldr: {
    kind: "part", label: "LDR", w: 58, h: 50,
    pins: [pin("1", "1", 0, 25, "passive"), pin("2", "2", 58, 25, "passive")],
    props: { label: "LDR", light: 30 },
  },
  pir: {
    kind: "part", label: "Sensor PIR", w: 78, h: 78,
    pins: [pin("v", "VCC", 0, 18, "vcc"), pin("o", "OUT", 0, 40, "out"), pin("g", "GND", 0, 62, "gnd")],
    props: { label: "PIR", motion: false },
  },
  servo: {
    kind: "part", label: "Servo", w: 86, h: 78,
    pins: [pin("s", "SIG", 0, 18, "signal"), pin("v", "V+", 0, 39, "vcc"), pin("g", "GND", 0, 60, "gnd")],
    props: { label: "Servo", angle: 0 },
  },
  pot: {
    kind: "part", label: "Potenciometro", w: 66, h: 82,
    pins: [pin("v", "VCC", 0, 16, "vcc"), pin("w", "W", 0, 41, "out"), pin("g", "GND", 0, 66, "gnd")],
    props: { label: "Pot", value: 50 },
  },
  oled: {
    kind: "part", label: "Pantalla OLED", w: 104, h: 86,
    pins: [pin("v", "VCC", 0, 14, "vcc"), pin("g", "GND", 0, 34, "gnd"), pin("d", "SDA", 0, 54, "signal"), pin("c", "SCL", 0, 74, "signal")],
    props: { label: "OLED" },
  },
};

function pin(id, label, x, y, role) {
  return { id, label, x, y, role, side: x ? "right" : "left" };
}

export const TEMPLATES = [
  {
    id: "led",
    name: "LED básico",
    description: "GPIO 2 enciende un LED rojo a través de una resistencia de 330 Ω.",
    build: () => {
      const doc = newDoc("LED básico", "esp32");
      add(doc, "esp32", 70, 70, {}, "b1");
      add(doc, "resistor", 400, 150, { value: "330" }, "r1");
      add(doc, "led", 570, 140, { color: "red" }, "led1");
      wire(doc, "b1", "r3", "r1", "1");
      wire(doc, "r1", "2", "led1", "a");
      wire(doc, "led1", "k", "b1", "r1");
      doc.gpio["b1:r3"] = true;
      return doc;
    },
  },
  {
    id: "button",
    name: "Pulsador + LED",
    description: "El pulsador lleva 3V3 al GPIO 4; el LED se enciende mientras lo mantienes.",
    build: () => {
      const doc = newDoc("Pulsador + LED", "esp32");
      add(doc, "esp32", 60, 60, {}, "b1");
      add(doc, "button", 350, 90, {}, "btn1");
      add(doc, "resistor", 400, 250, { value: "330" }, "r1");
      add(doc, "led", 560, 240, { color: "green" }, "led1");
      wire(doc, "btn1", "1", "b1", "r0");
      wire(doc, "btn1", "2", "b1", "r4");
      wire(doc, "b1", "r4", "r1", "1");
      wire(doc, "r1", "2", "led1", "a");
      wire(doc, "led1", "k", "b1", "r1");
      return doc;
    },
  },
  {
    id: "traffic",
    name: "Semáforo",
    description: "Tres LEDs con sus resistencias en GPIO 16, 17 y 5. Enciende cada uno desde Pines.",
    build: () => {
      const doc = newDoc("Semáforo", "esp32");
      add(doc, "esp32", 60, 70, {}, "b1");
      const rows = [["16", "red", 90], ["17", "yellow", 200], ["5", "green", 310]];
      for (const [gpio, color, y] of rows) {
        add(doc, "resistor", 380, y, { value: "330" }, `${color}R`);
        add(doc, "led", 550, y - 10, { color }, `${color}L`);
        const right = BOARD_PIN_BY_GPIO.esp32[gpio];
        wire(doc, "b1", right, `${color}R`, "1");
        wire(doc, `${color}R`, "2", `${color}L`, "a");
        wire(doc, `${color}L`, "k", "b1", "r1");
      }
      doc.gpio["b1:r7"] = true;
      return doc;
    },
  },
  {
    id: "ldr",
    name: "LDR nocturno",
    description: "Divisor de tensión con LDR y 10 kΩ: mueve la luz y mira la lectura analógica.",
    build: () => {
      const doc = newDoc("LDR nocturno", "esp32");
      add(doc, "esp32", 60, 60, {}, "b1");
      add(doc, "ldr", 350, 110, { light: 20 }, "ldr1");
      add(doc, "resistor", 350, 240, { value: "10k" }, "r1");
      wire(doc, "b1", "r0", "ldr1", "1");
      wire(doc, "ldr1", "2", "r1", "1");
      wire(doc, "r1", "2", "b1", "r1");
      wire(doc, "ldr1", "2", "b1", "l3");
      return doc;
    },
  },
  {
    id: "buzzer",
    name: "Zumbador",
    description: "GPIO 18 alimenta el zumbador; su negativo va a GND.",
    build: () => {
      const doc = newDoc("Zumbador", "esp32");
      add(doc, "esp32", 70, 70, {}, "b1");
      add(doc, "buzzer", 430, 140, {}, "bz1");
      wire(doc, "b1", "r8", "bz1", "p");
      wire(doc, "bz1", "n", "b1", "r1");
      doc.gpio["b1:r8"] = true;
      return doc;
    },
  },
  {
    id: "servo",
    name: "Servo",
    description: "Señal en GPIO 2, alimentación en 3V3 y GND. Cambia la señal desde Pines.",
    build: () => {
      const doc = newDoc("Servo", "esp32");
      add(doc, "esp32", 60, 60, {}, "b1");
      add(doc, "servo", 400, 130, {}, "sv1");
      wire(doc, "b1", "r3", "sv1", "s");
      wire(doc, "b1", "r0", "sv1", "v");
      wire(doc, "b1", "r1", "sv1", "g");
      doc.gpio["b1:r3"] = true;
      return doc;
    },
  },
  {
    id: "oled",
    name: "OLED + potenciómetro",
    description: "Pantalla I2C en GPIO 21/22 y potenciómetro en GPIO 34 para practicar lectura analógica.",
    build: () => {
      const doc = newDoc("OLED + potenciómetro", "esp32");
      add(doc, "esp32", 60, 60, {}, "b1");
      add(doc, "oled", 390, 80, {}, "ol1");
      add(doc, "pot", 390, 230, { value: 50 }, "pt1");
      wire(doc, "b1", "r0", "ol1", "v");
      wire(doc, "b1", "r1", "ol1", "g");
      wire(doc, "b1", "r10", "ol1", "d");
      wire(doc, "b1", "r13", "ol1", "c");
      wire(doc, "b1", "r0", "pt1", "v");
      wire(doc, "b1", "r1", "pt1", "g");
      wire(doc, "b1", "l3", "pt1", "w");
      return doc;
    },
  },
];

const BOARD_PIN_BY_GPIO = (() => {
  const map = { esp32: {}, esp32s3: {}, esp8266: {} };
  for (const [variant, board] of Object.entries(BOARDS)) {
    for (const p of board.pins) {
      if (p.role === "gpio" && p.gpio != null && map[variant][String(p.gpio)] === undefined) {
        map[variant][String(p.gpio)] = p.id;
      }
    }
  }
  return map;
})();

let counter = 0;
export function uid(prefix = "n") {
  counter += 1;
  return `${prefix}${Date.now().toString(36).slice(-4)}${counter.toString(36)}`;
}

export function newDoc(name = "Mi circuito", board = "esp32") {
  return { version: 1, id: uid("doc"), name, board, nodes: [], wires: [], gpio: {}, updatedAt: Date.now() };
}

export function createNode(type, x, y, props = {}, id) {
  const def = TYPES[type];
  if (!def) throw new Error(`Componente desconocido: ${type}`);
  return {
    id: id ?? uid(def.kind === "board" ? "b" : "c"),
    type, x: Math.round(x), y: Math.round(y), rot: 0,
    props: { ...def.props, ...props },
  };
}

export function add(doc, type, x, y, props = {}, id) {
  const node = createNode(type, x, y, props, id);
  doc.nodes.push(node);
  return node;
}

export function wire(doc, nodeA, pinA, nodeB, pinB) {
  if (nodeA === nodeB && pinA === pinB) return null;
  const exists = doc.wires.some(w =>
    (w.a.node === nodeA && w.a.pin === pinA && w.b.node === nodeB && w.b.pin === pinB) ||
    (w.a.node === nodeB && w.a.pin === pinB && w.b.node === nodeA && w.b.pin === pinA));
  if (exists) return null;
  const item = { id: uid("w"), a: { node: nodeA, pin: pinA }, b: { node: nodeB, pin: pinB } };
  doc.wires.push(item);
  return item;
}

function rotatePoint(x, y, cx, cy, deg) {
  const rad = (Number(deg) || 0) * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const dx = x - cx, dy = y - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

export function pinPosition(node, pinId) {
  const def = TYPES[node.type];
  const pinDef = def?.pins.find(p => p.id === pinId);
  if (!pinDef) return null;
  const local = rotatePoint(pinDef.x, pinDef.y, def.w / 2, def.h / 2, node.rot);
  return { x: node.x + local.x, y: node.y + local.y };
}

export function nodeBounds(node) {
  const def = TYPES[node.type];
  const rot = ((Number(node.rot) || 0) % 360 + 360) % 360;
  if (rot === 90 || rot === 270) {
    return { x: node.x + (def.w - def.h) / 2, y: node.y + (def.h - def.w) / 2, w: def.h, h: def.w };
  }
  return { x: node.x, y: node.y, w: def.w, h: def.h };
}

export function contentBounds(doc) {
  if (!doc.nodes.length) return { x: 0, y: 0, w: 900, h: 600 };
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const node of doc.nodes) {
    const b = nodeBounds(node);
    x1 = Math.min(x1, b.x);
    y1 = Math.min(y1, b.y);
    x2 = Math.max(x2, b.x + b.w);
    y2 = Math.max(y2, b.y + b.h);
  }
  return { x: x1, y: y1, w: Math.max(120, x2 - x1), h: Math.max(120, y2 - y1) };
}

export function normalizeDoc(input, fallbackName = "Circuito importado") {
  if (!input || typeof input !== "object") throw new Error("El archivo no contiene un circuito válido.");
  const doc = {
    version: 1,
    id: typeof input.id === "string" ? input.id : uid("doc"),
    name: typeof input.name === "string" && input.name.trim() ? input.name.trim().slice(0, 60) : fallbackName,
    board: TYPES[input.board]?.kind === "board" ? input.board : "esp32",
    nodes: [], wires: [], gpio: {}, updatedAt: Date.now(),
  };
  const seen = new Set();
  for (const raw of Array.isArray(input.nodes) ? input.nodes : []) {
    if (!raw || !TYPES[raw.type] || !Number.isFinite(Number(raw.x)) || !Number.isFinite(Number(raw.y))) continue;
    const id = typeof raw.id === "string" && !seen.has(raw.id) ? raw.id : uid("n");
    seen.add(id);
    const rot = Number(raw.rot);
    doc.nodes.push({
      id, type: raw.type,
      x: Math.round(Number(raw.x)), y: Math.round(Number(raw.y)),
      rot: [0, 90, 180, 270].includes(rot) ? rot : 0,
      props: sanitizeProps(raw.type, raw.props),
    });
  }
  const byId = new Map(doc.nodes.map(n => [n.id, n]));
  for (const raw of Array.isArray(input.wires) ? input.wires : []) {
    if (!raw?.a || !raw?.b) continue;
    const a = byId.get(raw.a.node), b = byId.get(raw.b.node);
    if (!a || !b) continue;
    if (!TYPES[a.type].pins.some(p => p.id === raw.a.pin)) continue;
    if (!TYPES[b.type].pins.some(p => p.id === raw.b.pin)) continue;
    const item = wire(doc, raw.a.node, raw.a.pin, raw.b.node, raw.b.pin);
    if (item && typeof raw.color === "string" && /^#[0-9a-f]{6}$/i.test(raw.color)) {
      item.color = raw.color;
    }
  }
  if (input.gpio && typeof input.gpio === "object") {
    for (const [key, value] of Object.entries(input.gpio)) {
      if (typeof value === "boolean" && key.includes(":")) doc.gpio[key] = value;
    }
  }
  return doc;
}

function sanitizeProps(type, props) {
  const def = TYPES[type];
  const clean = { ...def.props };
  if (!props || typeof props !== "object") return clean;
  for (const key of Object.keys(clean)) {
    if (!(key in props)) continue;
    const value = props[key];
    if (typeof clean[key] === "boolean") clean[key] = Boolean(value);
    else if (typeof clean[key] === "number") {
      const number = Number(value);
      if (Number.isFinite(number)) clean[key] = Math.max(0, Math.min(100, number));
    } else if (typeof value === "string") clean[key] = value.slice(0, 60);
  }
  if (type === "led" && !["red", "green", "blue", "yellow", "white"].includes(clean.color)) clean.color = "red";
  return clean;
}

// ---------------------------------------------------------------------------
// Motor de comprobación
// ---------------------------------------------------------------------------

class DisjointSet {
  constructor() { this.parent = new Map(); }
  add(key) { if (!this.parent.has(key)) this.parent.set(key, key); }
  find(key) {
    let root = key;
    while (this.parent.get(root) !== root) root = this.parent.get(root);
    while (this.parent.get(key) !== root) {
      const next = this.parent.get(key);
      this.parent.set(key, root);
      key = next;
    }
    return root;
  }
  union(a, b) {
    this.add(a); this.add(b);
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.parent.set(rb, ra);
  }
}

const terminalKey = (nodeId, pinId) => `${nodeId}:${pinId}`;
const RESISTIVE = new Set(["resistor", "ldr", "pot"]);
const CONDUCTIVE_TYPES = new Set(["resistor", "ldr", "pot"]);
const ANALOG_ADC = new Set(["adc", "gpio"]);

export function simulate(doc, options = {}) {
  const gpio = options.gpio ?? doc.gpio ?? {};
  const pressed = options.pressed ?? new Set();
  const motion = options.motion ?? new Set();
  const light = options.light ?? {};
  const pot = options.pot ?? {};
  const powered = options.power !== false;
  const ds = new DisjointSet();
  const byId = new Map();
  const pinsByNode = new Map();

  for (const node of doc.nodes) {
    byId.set(node.id, node);
    const def = TYPES[node.type];
    const pins = def.pins.map(p => {
      const key = terminalKey(node.id, p.id);
      ds.add(key);
      return { ...p, key };
    });
    pinsByNode.set(node.id, pins);
  }

  for (const w of doc.wires) {
    if (!byId.has(w.a.node) || !byId.has(w.b.node)) continue;
    ds.union(terminalKey(w.a.node, w.a.pin), terminalKey(w.b.node, w.b.pin));
  }

  // Contactos cerrados: pulsador pulsado y salida del PIR con movimiento.
  for (const node of doc.nodes) {
    if (node.type === "button" && pressed.has(node.id)) {
      ds.union(terminalKey(node.id, "1"), terminalKey(node.id, "2"));
    }
  }

  const flags = new Map();
  const flag = (root, name) => {
    if (!flags.has(root)) flags.set(root, { has3v3: false, hasGnd: false, high: false, low: false, gpios: [] });
    return flags.get(root);
  };
  for (const node of doc.nodes) {
    for (const p of pinsByNode.get(node.id)) {
      const root = ds.find(p.key);
      const entry = flag(root, p);
      if (p.role === "3v3" && powered) entry.has3v3 = true;
      if (p.role === "gnd") entry.hasGnd = true;
      if (p.role === "gpio" && p.gpio != null) {
        const state = gpio[p.key];
        if (state === true) entry.high = true;
        if (state === false) entry.low = true;
        entry.gpios.push({ key: p.key, gpio: p.gpio, state, node: node.id, pin: p.id });
      }
    }
  }

  // PIR: si está alimentado y detecta movimiento, su OUT entrega 3,3 V.
  for (const node of doc.nodes) {
    if (node.type !== "pir" || !motion.has(node.id)) continue;
    const vRoot = ds.find(terminalKey(node.id, "v"));
    const gRoot = ds.find(terminalKey(node.id, "g"));
    if (flags.get(vRoot)?.has3v3 && flags.get(gRoot)?.hasGnd) {
      const out = flag(ds.find(terminalKey(node.id, "o")));
      out.high = true;
    }
  }

  const powerRoots = new Set();
  const groundRoots = new Set();
  const highRoots = new Set();
  const lowRoots = new Set();
  const rootIndex = new Map();
  for (const [root, entry] of flags) {
    if (entry.has3v3) powerRoots.add(root);
    if (entry.hasGnd) groundRoots.add(root);
    if (entry.high) highRoots.add(root);
    if (entry.low) lowRoots.add(root);
    rootIndex.set(root, rootIndex.size);
  }

  // Aristas resistivas entre nets (no las unimos para no falsear cortos).
  const edges = new Map();
  const addEdge = (a, b) => {
    if (!edges.has(a)) edges.set(a, new Set());
    if (!edges.has(b)) edges.set(b, new Set());
    edges.get(a).add(b);
    edges.get(b).add(a);
  };
  for (const node of doc.nodes) {
    if (!CONDUCTIVE_TYPES.has(node.type)) continue;
    const pins = pinsByNode.get(node.id);
    if (node.type === "pot") continue;
    const a = ds.find(pins[0].key), b = ds.find(pins[1].key);
    if (a !== b) addEdge(a, b);
  }

  const warnings = [];
  const warning = (level, text, nodeId) => warnings.push({ level, text, nodeId });
  const neighbours = root => edges.get(root) ?? new Set();
  const anyNear = (root, set) => set.has(root) || [...neighbours(root)].some(r => set.has(r));
  const direct = (root, set) => set.has(root);

  let short = false;
  for (const [root, entry] of flags) {
    if (entry.has3v3 && entry.hasGnd) {
      short = true;
      warning("error", "Corto entre 3V3 y GND: revisa los cables de alimentación.", null);
      break;
    }
  }

  const leds = new Map();
  const buzzers = new Map();
  const servos = new Map();
  const oleds = new Map();
  const readings = [];

  for (const node of doc.nodes) {
    const pins = pinsByNode.get(node.id);
    if (node.type === "led") {
      const aRoot = ds.find(pins.find(p => p.id === "a").key);
      const kRoot = ds.find(pins.find(p => p.id === "k").key);
      const anodePower = anyNear(aRoot, powerRoots) || anyNear(aRoot, highRoots);
      const cathodeGround = anyNear(kRoot, groundRoots) || anyNear(kRoot, lowRoots);
      const reverse = (anyNear(kRoot, powerRoots) || anyNear(kRoot, highRoots)) &&
        (anyNear(aRoot, groundRoots) || anyNear(aRoot, lowRoots));
      const on = !short && anodePower && cathodeGround;
      leds.set(node.id, { on, reverse });
      const directPower = direct(aRoot, powerRoots) || direct(aRoot, highRoots);
      const directGround = direct(kRoot, groundRoots) || direct(kRoot, lowRoots);
      if (on && directPower && directGround) {
        warning("warning", "LED sin resistencia: añade 220–330 Ω para limitar la corriente.", node.id);
      }
      if (reverse && !on) {
        warning("warning", "LED con polaridad invertida: el ánodo (A) debe ir al positivo.", node.id);
      }
      if (!on && !reverse && aRoot !== kRoot) {
        warning("info", "LED sin corriente: no llega positivo al ánodo o falta el retorno a GND.", node.id);
      }
    }
    if (node.type === "buzzer") {
      const pRoot = ds.find(pins.find(p => p.id === "p").key);
      const nRoot = ds.find(pins.find(p => p.id === "n").key);
      const on = !short && (anyNear(pRoot, powerRoots) || anyNear(pRoot, highRoots)) &&
        (anyNear(nRoot, groundRoots) || anyNear(nRoot, lowRoots));
      buzzers.set(node.id, { on });
    }
    if (node.type === "servo") {
      const sRoot = ds.find(pins.find(p => p.id === "s").key);
      const vRoot = ds.find(pins.find(p => p.id === "v").key);
      const gRoot = ds.find(pins.find(p => p.id === "g").key);
      const supply = anyNear(vRoot, powerRoots) && anyNear(gRoot, groundRoots);
      const signal = sRoot === vRoot || anyNear(sRoot, powerRoots) || anyNear(sRoot, highRoots);
      servos.set(node.id, { supply, signal, angle: supply && signal ? 90 : 0 });
      if (!supply) warning("info", "Servo sin alimentación: conecta V+ a 3V3 y GND a GND.", node.id);
      if (supply && !signal) warning("info", "Servo sin señal: conecta SIG a un GPIO en HIGH.", node.id);
    }
    if (node.type === "oled") {
      const vRoot = ds.find(pins.find(p => p.id === "v").key);
      const gRoot = ds.find(pins.find(p => p.id === "g").key);
      const supply = anyNear(vRoot, powerRoots) && anyNear(gRoot, groundRoots);
      oleds.set(node.id, { supply });
      if (!supply) warning("info", "OLED sin alimentación: VCC a 3V3 y GND a GND.", node.id);
    }
  }

  // Divisor LDR + resistencia hacia GND.
  for (const node of doc.nodes) {
    if (node.type !== "ldr") continue;
    const pins = pinsByNode.get(node.id);
    const r1 = ds.find(pins[0].key), r2 = ds.find(pins[1].key);
    const value = Math.max(0, Math.min(100, Number(light[node.id] ?? node.props.light ?? 30)));
    const rLdr = 1000 + (200000 - 1000) * Math.pow(1 - value / 100, 2);
    let reading = null;
    const ldrAtA = powerRoots.has(r1);
    const ldrAtB = powerRoots.has(r2);
    const junction = ldrAtA && !ldrAtB ? r2 : ldrAtB && !ldrAtA ? r1 : null;
    if (junction) {
      for (const resistor of doc.nodes.filter(n => n.type === "resistor")) {
        const rp = pinsByNode.get(resistor.id);
        const a = ds.find(rp[0].key), b = ds.find(rp[1].key);
        const toGround = (a === junction && anyNear(b, groundRoots)) ||
          (b === junction && anyNear(a, groundRoots));
        if (!toGround) continue;
        const rValue = parseResistance(resistor.props.value);
        reading = 4095 * rValue / (rLdr + rValue);
        break;
      }
    }
    if (reading != null) {
      const adc = boardAdcPin(doc, node);
      readings.push({
        nodeId: node.id,
        label: `LDR · ${Math.round(value)}% luz`,
        value: `${Math.round(reading)} / 4095 (${(reading / 4095 * 3.3).toFixed(2)} V)${adc ? ` · ${adc.label}` : ""}`,
      });
    } else if (value >= 0) {
      warning("info", "LDR: monta un divisor con una resistencia de 10 kΩ a GND para leerlo.", node.id);
    }
  }

  // Potenciómetro alimentado: lectura proporcional al giro.
  for (const node of doc.nodes) {
    if (node.type !== "pot") continue;
    const pins = pinsByNode.get(node.id);
    const vRoot = ds.find(pins.find(p => p.id === "v").key);
    const gRoot = ds.find(pins.find(p => p.id === "g").key);
    const wRoot = ds.find(pins.find(p => p.id === "w").key);
    if (anyNear(vRoot, powerRoots) && anyNear(gRoot, groundRoots)) {
      const value = Math.max(0, Math.min(100, Number(pot[node.id] ?? node.props.value ?? 50)));
      const reading = Math.round(4095 * value / 100);
      readings.push({
        nodeId: node.id,
        label: `Pot · ${Math.round(value)}%`,
        value: `${reading} / 4095 (${(reading / 4095 * 3.3).toFixed(2)} V)`,
      });
      if (!anyNear(wRoot, powerRoots) && !anyNear(wRoot, groundRoots)) {
        warning("info", "Potenciómetro: conecta W (wiper) a un GPIO analógico.", node.id);
      }
    }
  }

  const gpioConflicts = [];
  for (const [root, entry] of flags) {
    const states = new Set(entry.gpios.map(g => g.state).filter(s => s !== undefined));
    if (states.size > 1) gpioConflicts.push(entry.gpios);
  }
  if (gpioConflicts.length) {
    warning("error", "Dos GPIO con estados distintos están unidos: separa esos cables.", null);
  }

  const boards = doc.nodes.filter(n => TYPES[n.type]?.kind === "board");
  if (!boards.length) warning("error", "Añade una placa (ESP32, ESP32-S3 o ESP8266) al tablero.", null);
  if (!doc.nodes.length) warning("info", "Empieza con una plantilla o arrastra componentes al tablero.", null);

  // Pines sin conectar del componente seleccionado (lo usa el inspector).
  const unconnected = new Map();
  const used = new Set();
  for (const w of doc.wires) {
    used.add(terminalKey(w.a.node, w.a.pin));
    used.add(terminalKey(w.b.node, w.b.pin));
  }
  for (const node of doc.nodes) {
    if (TYPES[node.type].kind === "board") continue;
    const pins = pinsByNode.get(node.id);
    const free = pins.filter(p => !used.has(p.key));
    unconnected.set(node.id, free);
  }

  const netColors = new Map();
  for (const [root] of flags) netColors.set(root, netColor(rootIndex.get(root) ?? 0));
  const terminalNets = new Map();
  for (const [nodeId, pins] of pinsByNode) {
    for (const p of pins) terminalNets.set(p.key, ds.find(p.key));
  }

  return {
    flags, netColors, terminalNets, warnings, readings, leds, buzzers, servos, oleds,
    short, boards, unconnected, gpioConflicts, gpio,
  };
}

function boardAdcPin(doc, node) {
  const board = doc.nodes.find(n => TYPES[n.type]?.kind === "board");
  if (!board) return null;
  const pins = TYPES[board.type].pins.filter(p => p.role === "gpio" && p.gpio != null);
  return pins[3] ? { label: pins[3].label } : null;
}

export function parseResistance(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (text.endsWith("k")) return Number(text.slice(0, -1)) * 1000 || 10000;
  if (text.endsWith("m")) return Number(text.slice(0, -1)) * 1000000 || 1000000;
  const number = Number(text);
  return Number.isFinite(number) && number > 0 ? number : 330;
}

export function netColor(index) {
  const palette = ["#2f6f9f", "#b4552d", "#3f7d4e", "#8a4f9e", "#a1781f", "#2f8a8a", "#a3415c", "#5c6b7a"];
  return palette[index % palette.length];
}

export const WARNING_LEVELS = { error: "Error", warning: "Aviso", info: "Consejo" };
