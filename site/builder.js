import {
  BOARDS, TYPES, TEMPLATES, newDoc, add, wire, pinPosition, nodeBounds,
  normalizeDoc, simulate, pinInfo, componentHelp, roleLabel,
} from "./builder-model.js";
import * as THREE from "./assets/three.module.js";
import { OrbitControls } from "./assets/OrbitControls.js";

const $ = (id) => document.getElementById(id);
const SVG_NS = "http://www.w3.org/2000/svg";
const STORAGE_KEY = "ensy-sp32:builder";
const WELCOME_KEY = "ensy-builder:welcome-seen";
const SEEN_PARTS_KEY = "ensy-builder:seen-parts";
const W = 1180, H = 760;
const WORLD_W = 1200, WORLD_H = 760;
const TAU = Math.PI * 2;

const LED_HEX = { red: "#e0473a", green: "#3fae62", blue: "#3f6fd8", yellow: "#e8b83a", white: "#f4f0e6" };
const ROLE_COLOR = {
  "3v3": "#e05a47", vin: "#d9773f", gnd: "#8d979b", gpio: "#e0b45c",
  adc: "#6aa7d8", reset: "#c9c2b5", other: "#b9b0a3",
  anode: "#e0b45c", cathode: "#8d979b", passive: "#b9b0a3",
  vcc: "#e05a47", out: "#6aa7d8", signal: "#e0b45c",
};

const PART_HEIGHT = {
  led: 24, resistor: 12, button: 12, buzzer: 18, ldr: 7, pir: 20,
  servo: 24, pot: 16, oled: 5, rgb: 22, diode: 9, capacitor: 18,
  transistor: 12, relay: 20, dht: 22, ultrasonic: 13, gas: 14,
  soil: 6, neopixel: 5,
};

const THEME = {
  esp32: { top: "#2f474d", side: "#22343a", line: "#47626a", label: "ESP32" },
  esp32s3: { top: "#33464f", side: "#24343b", line: "#4e6570", label: "ESP32-S3" },
  esp8266: { top: "#2b4b48", side: "#1f3735", line: "#426a66", label: "NodeMCU" },
  arduino: { top: "#1f7d8f", side: "#155e6c", line: "#2b9aae", label: "ARDUINO UNO" },
};

/* -------------------------------------------------------------------------
   Utilidades
   ------------------------------------------------------------------------- */

function svgEl(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value != null) node.setAttribute(key, String(value));
  }
  if (text != null) node.textContent = text;
  return node;
}

const esc = (value) => String(value).replace(/[&<>"']/g, (ch) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
));

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const hypot = (x, y) => Math.sqrt(x * x + y * y);

function rotatePoint(x, y, cx, cy, deg) {
  const rad = (Number(deg) || 0) * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const dx = x - cx, dy = y - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

function shade(hex, amount) {
  const clean = hex.replace("#", "");
  const num = parseInt(clean.length === 3
    ? clean.split("").map((c) => c + c).join("")
    : clean, 16);
  const r = clamp(Math.round(((num >> 16) & 255) * (1 - amount)), 0, 255);
  const g = clamp(Math.round(((num >> 8) & 255) * (1 - amount)), 0, 255);
  const b = clamp(Math.round((num & 255) * (1 - amount)), 0, 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

export function nodeName(node) {
  if (!node) return "?";
  const def = TYPES[node.type];
  if (def?.kind === "board") return def.label;
  return String(node.props?.label || def?.label || node.type);
}

function pinLabelOf(node, pinId) {
  return TYPES[node?.type]?.pins.find((pin) => pin.id === pinId)?.label || pinId;
}

function terminalKey(nodeId, pinId) {
  return `${nodeId}:${pinId}`;
}

function roleColor(role) {
  return ROLE_COLOR[role] || ROLE_COLOR.other;
}

function pinZ(node) {
  const def = TYPES[node.type];
  if (!def) return 0;
  if (def.kind === "board") return 20;
  return (PART_HEIGHT[node.type] || 12) + 2;
}

/* -------------------------------------------------------------------------
   Estado
   ------------------------------------------------------------------------- */

const state = {
  doc: null,
  tool: "select",
  selected: null,
  selectedWire: null,
  pending: null,
  pinFocus: null,
  drag: null,
  placing: null,
  running: true,
  pressed: new Set(),
  motion: new Set(),
  light: {},
  pot: {},
  wireColor: "#e05a47",
  sim: null,
  saveTimer: null,
  tempPoint: null,
  welcomeOpen: false,
  partHelpType: null,
  labels: true,
  view: { yaw: -0.34, tilt: 0.64, zoom: 1, scale: 1, cx: WORLD_W / 2, cy: WORLD_H / 2, panX: 0, panY: 0 },
};

let history = [];
let historyIndex = -1;

const dom = {
  canvas: $("board-canvas"),
  stage: $("boardStage"),
  boardSelect: $("boardSelect"),
  boardHint: $("boardHint"),
  templateSelect: $("templateSelect"),
  palette: $("partsPalette"),
  toolStatus: $("toolStatus"),
  cursorStatus: $("cursorStatus"),
  pinout: $("pinoutTable"),
  pinHelp: $("pinHelp"),
  inspector: $("inspector"),
  netList: $("netList"),
  gpioControls: $("gpioControls"),
  inputControls: $("inputControls"),
  warnings: $("warningsList"),
  readings: $("readingsList"),
  checkSummary: $("checkSummary"),
  saveStatus: $("saveStatus"),
  importFile: $("importFile"),
  wireColor: $("wireColor"),
  templates: $("templateSelect"),
  sidebar: $("sidebar"),
  scrim: $("drawerScrim"),
  moreSheet: $("moreSheet"),
  pinCard: $("pinCard"),
};

/* -------------------------------------------------------------------------
   Persistencia e historial
   ------------------------------------------------------------------------- */

function freshDoc() {
  const doc = newDoc("Mi circuito", "esp32");
  add(doc, "esp32", 60, 110, {}, "b1");
  return doc;
}

function loadLocal() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return normalizeDoc(JSON.parse(raw), "Mi circuito");
  } catch {
    return null;
  }
}

function saveLocal(quiet = false) {
  try {
    state.doc.updatedAt = Date.now();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.doc));
    dom.saveStatus.textContent = quiet
      ? `Guardado automático · ${time()}`
      : `Guardado en este navegador · ${time()}`;
  } catch {
    dom.saveStatus.textContent = "No se pudo guardar: almacenamiento no disponible.";
  }
}

function scheduleSave() {
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => saveLocal(true), 650);
}

function time() {
  return new Date().toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
}

function snapshotDoc() {
  return JSON.stringify({
    board: state.doc.board,
    nodes: state.doc.nodes,
    wires: state.doc.wires,
    gpio: state.doc.gpio || {},
  });
}

function updateHistoryButtons() {
  const undoBtn = $("btnUndoTop");
  const redoBtn = $("btnRedoTop");
  if (undoBtn) undoBtn.disabled = historyIndex <= 0;
  if (redoBtn) redoBtn.disabled = historyIndex >= history.length - 1;
}

function resetHistory() {
  history = [snapshotDoc()];
  historyIndex = 0;
  updateHistoryButtons();
}

function commit() {
  if (!state.doc) return;
  const snap = snapshotDoc();
  if (history[historyIndex] === snap) return;
  history = history.slice(0, historyIndex + 1);
  history.push(snap);
  if (history.length > 80) history.shift();
  historyIndex = history.length - 1;
  updateHistoryButtons();
}

function applySnapshot(raw) {
  try {
    const data = JSON.parse(raw);
    state.doc.nodes = data.nodes || [];
    state.doc.wires = data.wires || [];
    state.doc.gpio = data.gpio || {};
    state.doc.board = data.board || state.doc.nodes.find((n) => TYPES[n.type]?.kind === "board")?.type || "esp32";
    state.selected = null;
    state.selectedWire = null;
    state.pending = null;
    closePinCard(true);
    refresh();
  } catch {
    dom.saveStatus.textContent = "No se pudo restaurar el paso anterior.";
  }
}

function undo() {
  if (historyIndex <= 0) {
    dom.saveStatus.textContent = "No hay más pasos que deshacer.";
    return;
  }
  historyIndex -= 1;
  updateHistoryButtons();
  applySnapshot(history[historyIndex]);
  dom.saveStatus.textContent = "Paso deshecho.";
}

function redo() {
  if (historyIndex >= history.length - 1) {
    dom.saveStatus.textContent = "No hay pasos que rehacer.";
    return;
  }
  historyIndex += 1;
  updateHistoryButtons();
  applySnapshot(history[historyIndex]);
  dom.saveStatus.textContent = "Paso rehecho.";
}

/* -------------------------------------------------------------------------
   Simulación
   ------------------------------------------------------------------------- */

function simulateNow() {
  state.sim = simulate(state.doc, {
    gpio: state.doc.gpio || {},
    pressed: state.pressed,
    motion: state.motion,
    light: state.light,
    pot: state.pot,
    power: state.running,
  });
}

function refresh() {
  simulateNow();
  renderBoard();
  const keepInspector = document.activeElement && dom.inspector.contains(document.activeElement);
  renderPanels({ keepInspector });
  scheduleSave();
}

function runSimulation(showMessage = false) {
  state.running = true;
  simulateNow();
  renderBoard();
  renderPanels({});
  if (showMessage) {
    const errors = state.sim.warnings.filter((w) => w.level === "error").length;
    dom.checkSummary.textContent = errors
      ? `Comprobación terminada: ${errors} error(es) que debes corregir.`
      : "Comprobación terminada: el cableado es coherente.";
  }
}

/* -------------------------------------------------------------------------
   Visor 3D con Three.js (mismos controles que las lecciones)
   ------------------------------------------------------------------------- */

const SCALE = 0.12;
const GROUND_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const BOARD_TINT = { esp32: 0x244a4f, esp32s3: 0x2a4249, esp8266: 0x21463f, arduino: 0x1d7787 };

let scene = null, camera = null, renderer = null, controls = null;
const nodeGroups = new Map();
const pinObjects = new Map();
const wireObjects = new Map();
const labelSprites = [];
const labelCache = new Map();
let pendingLine = null;
let selectionRing = null;
let raycaster = null;
let toastEl = null;
let toastTimer = null;
const pointers = new Map();
let dragState = null;
let tapStart = null;
const tmpVec = new THREE.Vector3();

function sceneX(px) { return (px - WORLD_W / 2) * SCALE; }
function sceneZ(py) { return (py - WORLD_H / 2) * SCALE; }
function screenX(px) { return px / SCALE + WORLD_W / 2; }
function screenY(py) { return py / SCALE + WORLD_H / 2; }

function initThree() {
  const canvas = dom.canvas;
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  if ("outputColorSpace" in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xfbf5ea);
  camera = new THREE.PerspectiveCamera(42, 1, 0.5, 4000);
  camera.position.set(0, 46, 58);
  raycaster = new THREE.Raycaster();

  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.screenSpacePanning = false;
  controls.minDistance = 8;
  controls.maxDistance = 420;
  controls.minPolarAngle = 0.12;
  controls.maxPolarAngle = Math.PI * 0.46;
  controls.target.set(0, 0, 0);
  controls.update();

  scene.add(new THREE.AmbientLight(0xffffff, 1.05));
  scene.add(new THREE.HemisphereLight(0xffffff, 0xd8c9b4, 0.75));
  const key = new THREE.DirectionalLight(0xffffff, 1.35);
  key.position.set(40, 90, 55);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xffe7c9, 0.65);
  fill.position.set(-60, 40, -45);
  scene.add(fill);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(620, 440),
    new THREE.MeshStandardMaterial({ color: 0xf3e9d8, roughness: 1, metalness: 0 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.4;
  scene.add(ground);
  const grid = new THREE.GridHelper(320, 32, 0xdfcfb4, 0xecdfcb);
  grid.position.y = -0.32;
  scene.add(grid);

  selectionRing = new THREE.Mesh(
    new THREE.RingGeometry(1, 1.16, 44),
    new THREE.MeshBasicMaterial({ color: 0xd98424, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }),
  );
  selectionRing.rotation.x = -Math.PI / 2;
  selectionRing.position.y = -0.25;
  selectionRing.visible = false;
  scene.add(selectionRing);

  window.addEventListener("resize", onResize);
  onResize();
  animate();
}

function onResize() {
  if (!renderer) return;
  const canvas = dom.canvas;
  const w = canvas.clientWidth || 800;
  const h = canvas.clientHeight || 500;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}

function disposeObject(root) {
  root.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    const mats = obj.material ? (Array.isArray(obj.material) ? obj.material : [obj.material]) : [];
    for (const mat of mats) {
      if (mat.userData?.shared) continue;
      if (mat.map) mat.map.dispose();
      mat.dispose();
    }
  });
}

function clearView() {
  for (const group of nodeGroups.values()) {
    scene.remove(group);
    disposeObject(group);
  }
  nodeGroups.clear();
  pinObjects.clear();
  for (const line of wireObjects.values()) {
    scene.remove(line);
    disposeObject(line);
  }
  wireObjects.clear();
  labelSprites.length = 0;
  if (pendingLine) {
    scene.remove(pendingLine);
    disposeObject(pendingLine);
    pendingLine = null;
  }
  if (selectionRing) selectionRing.visible = false;
}

function addBox(parent, color, wpx, hpx, dpx, cx = 0, cy = 0, cz = 0, opts = {}) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(wpx * SCALE, hpx * SCALE, dpx * SCALE),
    new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.12, ...opts }),
  );
  mesh.position.set(cx * SCALE, cy * SCALE, cz * SCALE);
  parent.add(mesh);
  return mesh;
}

function addCylinder(parent, color, rpx, hpx, cx, cy, cz, axis = "y", opts = {}) {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(rpx * SCALE, rpx * SCALE, hpx * SCALE, 22),
    new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.18, ...opts }),
  );
  if (axis === "x") mesh.rotation.z = Math.PI / 2;
  if (axis === "z") mesh.rotation.x = Math.PI / 2;
  mesh.position.set(cx * SCALE, cy * SCALE, cz * SCALE);
  parent.add(mesh);
  return mesh;
}

function labelMaterial(text, color) {
  const key = `${color}|${text}`;
  const cached = labelCache.get(key);
  if (cached) return cached;
  const font = 46, pad = 10;
  const measure = document.createElement("canvas").getContext("2d");
  measure.font = `600 ${font}px Barlow, system-ui, sans-serif`;
  const width = Math.max(font, Math.ceil(measure.measureText(text).width) + pad * 2);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = font + pad * 2;
  const ctx = canvas.getContext("2d");
  ctx.font = `600 ${font}px Barlow, system-ui, sans-serif`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillStyle = color;
  ctx.fillText(text, width / 2, canvas.height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  if ("colorSpace" in texture) texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
  material.userData.shared = true;
  const entry = { material, aspect: width / canvas.height };
  labelCache.set(key, entry);
  return entry;
}

function addTextSprite(parent, text, color, x, y, z, height = 0.85) {
  const entry = labelMaterial(text, color);
  const sprite = new THREE.Sprite(entry.material);
  sprite.scale.set(height * entry.aspect, height, 1);
  sprite.position.set(x, y, z);
  sprite.visible = state.labels;
  parent.add(sprite);
  labelSprites.push(sprite);
  return sprite;
}

function addNodeBoxes(group, node, def) {
  const w = def.w, h = def.h;
  if (def.kind === "board") {
    const tint = BOARD_TINT[node.type] || 0x244a4f;
    addBox(group, tint, w, 11, h, 0, 5.5, 0, { metalness: 0.22, roughness: 0.7 });
    addBox(group, 0x1a363a, w - 8, 2, h - 8, 0, 11.4, 0);
    addBox(group, 0x74858c, 62, 7, 44, -w * 0.08, 15.5, -h * 0.12);
    addBox(group, 0xd7dde0, 46, 9, 20, 0, 15.5, h / 2 - 12);
    addBox(group, 0x2c3a3f, 26, 4, 12, 0, 14, h / 2 - 26);
    addBox(group, 0xc9a227, 10, 4, 10, w / 2 - 18, 14, -h / 2 + 20);
    addTextSprite(group, def.label, "#f6efe3", 0, 19 * SCALE + 1.4, 0, 1.1);
    return;
  }

  const type = node.type;
  const z = PART_HEIGHT[type] || 12;
  switch (type) {
    case "led": {
      const color = new THREE.Color(LED_HEX[node.props?.color] || LED_HEX.red).getHex();
      const on = Boolean(state.sim?.leds?.get(node.id)?.on);
      addBox(group, 0x3a3530, w * 0.5, 4, h * 0.5, 0, 2, 0);
      addCylinder(group, color, Math.min(w, h) / 2 - 5, z, 0, z / 2 + 3, 0, "y", {
        emissive: color, emissiveIntensity: on ? 1.2 : 0.18, roughness: 0.25,
      });
      break;
    }
    case "rgb":
      addBox(group, 0x2c2c30, w * 0.55, 4, h * 0.55, 0, 2, 0);
      addCylinder(group, 0xefe6d6, Math.min(w, h) / 2 - 4, z, 0, z / 2 + 3, 0);
      break;
    case "resistor":
      addCylinder(group, 0xdcc9a4, Math.max(5, h / 2 - 3), w - 8, 0, 7, 0, "x");
      addBox(group, 0x8d795a, 10, 3, 3, w * 0.22, 7, 0);
      addBox(group, 0x8d795a, 10, 3, 3, -w * 0.22, 7, 0);
      break;
    case "button":
      addBox(group, 0xd2c3a8, w, z - 3, h, 0, (z - 3) / 2, 0);
      addCylinder(group, 0x8b7454, Math.min(w, h) / 3, 4, 0, z + 1, 0);
      break;
    case "buzzer":
      addCylinder(group, 0x33363b, Math.min(w, h) / 2 - 2, z, 0, z / 2, 0);
      addCylinder(group, 0x6a7077, 5, 1, 0, z + 0.5, 0);
      break;
    case "ldr":
      addBox(group, 0xe9ddc2, w, z, h, 0, z / 2, 0);
      addCylinder(group, 0xc9b98f, 7, 1, 0, z + 0.4, 0);
      break;
    case "pir":
      addBox(group, 0xe4dac7, w, z - 4, h, 0, (z - 4) / 2, 0);
      addCylinder(group, 0xf7f2e7, 15, 5, 0, z - 1, 0, "y");
      break;
    case "servo":
      addBox(group, 0x3f6ea4, w, z - 6, h * 0.62, 0, (z - 6) / 2, h * 0.16);
      addCylinder(group, 0xdfe5e8, 11, 5, 0, z - 1, -h * 0.12);
      addBox(group, 0xe8edf0, 30, 3, 5, 0, z + 1.5, -h * 0.2);
      break;
    case "pot":
      addBox(group, 0xb2a184, w, z - 5, h, 0, (z - 5) / 2, 0);
      addCylinder(group, 0xe9dfca, 13, 5, 0, z - 0.5, 0);
      break;
    case "oled":
      addBox(group, 0x2b363d, w, 5, h, 0, 2.5, 0);
      addBox(group, 0x11282f, w - 14, 1.4, h - 26, 0, 5.4, -4);
      break;
    case "diode":
      addBox(group, 0x2a2a2e, w, z, h * 0.55, 0, z / 2, 0);
      addBox(group, 0xbfc4c7, 6, z + 1, h * 0.55, w * 0.36, z / 2, 0);
      break;
    case "capacitor":
      addCylinder(group, 0x2f5b93, Math.min(w, h) / 2 - 3, z, 0, z / 2, 0);
      addCylinder(group, 0xd9dee2, Math.min(w, h) / 2 - 5, 1, 0, z + 0.5, 0);
      break;
    case "transistor":
      addBox(group, 0x2f2f34, w * 0.62, z, h * 0.62, 0, z / 2, 0);
      addBox(group, 0xa9b0b4, 3, 8, 2, -w * 0.18, z / 2, 0);
      addBox(group, 0xa9b0b4, 3, 8, 2, 0, z / 2, 0);
      addBox(group, 0xa9b0b4, 3, 8, 2, w * 0.18, z / 2, 0);
      break;
    case "relay":
      addBox(group, 0x2a589a, w, z - 5, h, 0, (z - 5) / 2, 0);
      addBox(group, 0x3d74c4, w - 18, 8, h - 16, 0, z - 5 + 4, 0);
      break;
    case "dht":
      addBox(group, 0x3a689e, w, z, h, 0, z / 2, 0);
      addBox(group, 0x7fa3c7, w - 10, 2, h - 18, 0, z + 0.5, 0);
      break;
    case "ultrasonic":
      addBox(group, 0x2a5f8c, w, 8, h, 0, 4, 0);
      addCylinder(group, 0xc7d0d5, 12, 7, -w / 2 + 18, 10, 0);
      addCylinder(group, 0xc7d0d5, 12, 7, w / 2 - 18, 10, 0);
      break;
    case "gas":
      addBox(group, 0x2b517a, w, z - 5, h, 0, (z - 5) / 2, 0);
      addCylinder(group, 0x8d979b, 16, 6, 0, z - 1, 0);
      break;
    case "soil":
      addBox(group, 0x356347, w, z, h, 0, z / 2, 0);
      addBox(group, 0x7a8b70, w * 0.5, 2, h * 0.4, 0, z + 0.5, 0);
      break;
    case "neopixel":
      addBox(group, 0x242428, w, z, h, 0, z / 2, 0);
      addBox(group, 0x5e646b, w - 10, 1, h - 10, 0, z + 0.4, 0);
      break;
    default:
      addBox(group, 0xd9c9ad, w, z, h, 0, z / 2, 0);
  }
  addTextSprite(group, def.label, "#4a3c2d", 0, (z + 8) * SCALE, -(h / 2 + 8) * SCALE, 0.8);
}

function addNodePins(group, node, def) {
  const top = def.kind === "board" ? 13 : (PART_HEIGHT[node.type] || 12) + 2;
  for (const pin of def.pins) {
    const color = new THREE.Color(roleColor(pin.role)).getHex();
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry((def.kind === "board" ? 2.6 : 2.2) * SCALE, 12, 10),
      new THREE.MeshStandardMaterial({ color, roughness: 0.35, emissive: color, emissiveIntensity: 0.28 }),
    );
    dot.position.set((pin.x - def.w / 2) * SCALE, top * SCALE, (pin.y - def.h / 2) * SCALE);
    dot.userData.nodeId = node.id;
    dot.userData.pinId = pin.id;
    group.add(dot);
    pinObjects.set(`${node.id}:${pin.id}`, dot);
    if (state.labels) {
      addTextSprite(group, pin.label, "#5c4a33", dot.position.x, dot.position.y + 1.05, dot.position.z, 0.46);
    }
  }
}

function renderBoard() {
  if (!scene) return;
  clearView();
  if (!state.doc) return;

  const nodes = [...state.doc.nodes].sort((a, b) => {
    const ab = TYPES[a.type]?.kind === "board" ? 0 : 1;
    const bb = TYPES[b.type]?.kind === "board" ? 0 : 1;
    return ab - bb;
  });

  for (const node of nodes) {
    const def = TYPES[node.type];
    if (!def) continue;
    const group = new THREE.Group();
    group.userData.nodeId = node.id;
    group.position.set(sceneX(node.x + def.w / 2), 0, sceneZ(node.y + def.h / 2));
    group.rotation.y = -((Number(node.rot) || 0) * Math.PI / 180);
    addNodeBoxes(group, node, def);
    addNodePins(group, node, def);
    scene.add(group);
    nodeGroups.set(node.id, group);
  }

  renderWires();
  updateSelectionRing();
}

function wireColorOf(item) {
  if (item.color) return item.color;
  const root = state.sim?.terminalNets.get(terminalKey(item.a.node, item.a.pin));
  return (root != null && state.sim?.netColors.get(root)) || "#8c7a64";
}

function renderWires() {
  for (const line of wireObjects.values()) {
    scene.remove(line);
    disposeObject(line);
  }
  wireObjects.clear();
  if (!state.doc) return;
  for (const item of state.doc.wires) {
    const a = pinObjects.get(`${item.a.node}:${item.a.pin}`);
    const b = pinObjects.get(`${item.b.node}:${item.b.pin}`);
    if (!a || !b) continue;
    const start = a.getWorldPosition(new THREE.Vector3());
    const end = b.getWorldPosition(new THREE.Vector3());
    const mid = start.clone().add(end).multiplyScalar(0.5);
    mid.y += Math.max(1.2, start.distanceTo(end) * 0.14);
    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    const color = state.selectedWire === item.id ? 0xd98424 : new THREE.Color(item.color || "#e05a47").getHex();
    const mesh = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 14, 0.11, 5, false),
      new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.25 }),
    );
    mesh.userData.wireId = item.id;
    scene.add(mesh);
    wireObjects.set(item.id, mesh);
  }
}

function updateSelectionRing() {
  if (!selectionRing) return;
  const node = state.doc?.nodes.find((item) => item.id === state.selected);
  if (!node || state.selectedWire) {
    selectionRing.visible = false;
    return;
  }
  const def = TYPES[node.type];
  const bounds = nodeBounds(node);
  const radius = Math.max(bounds.w, bounds.h) * 0.62 * SCALE;
  selectionRing.position.set(sceneX(bounds.x + bounds.w / 2), -0.25, sceneZ(bounds.y + bounds.h / 2));
  selectionRing.scale.set(radius, radius, radius);
  selectionRing.visible = true;
}

function drawPending() {
  if (pendingLine) {
    scene.remove(pendingLine);
    disposeObject(pendingLine);
    pendingLine = null;
  }
  if (!state.pending || !state.tempPoint) return;
  const start = pinObjects.get(`${state.pending.node}:${state.pending.pin}`)?.getWorldPosition(new THREE.Vector3());
  if (!start) return;
  const end = new THREE.Vector3(sceneX(state.tempPoint.x), 0.5, sceneZ(state.tempPoint.y));
  const mid = start.clone().add(end).multiplyScalar(0.5);
  mid.y += 3;
  const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
  pendingLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(curve.getPoints(20)),
    new THREE.LineDashedMaterial({ color: state.wireColor, dashSize: 1.2, gapSize: 0.7 }),
  );
  pendingLine.computeLineDistances();
  scene.add(pendingLine);
}

function drawTempWire() { drawPending(); }

function fitView() {
  if (!camera || !controls) return;
  const bounds = contentBoundsForView();
  const target = new THREE.Vector3(
    sceneX(bounds.x + bounds.w / 2),
    0,
    sceneZ(bounds.y + bounds.h / 2),
  );
  const fov = camera.fov * Math.PI / 180;
  const aspect = Math.max(0.5, camera.aspect || 1);
  const halfW = bounds.w * SCALE / 2;
  const halfH = bounds.h * SCALE / 2;
  const fitW = halfW / (Math.tan(fov / 2) * aspect);
  const fitH = halfH / Math.tan(fov / 2);
  const distance = clamp(Math.max(fitW, fitH) * 1.18 + 4, 12, 360);
  const direction = new THREE.Vector3(0.34, 1.0, 0.92).normalize();
  camera.position.copy(target).addScaledVector(direction, distance);
  controls.target.copy(target);
  controls.minDistance = Math.max(5, distance * 0.28);
  controls.maxDistance = Math.max(120, distance * 6);
  controls.update();
}

function contentBoundsForView() {
  if (!state.doc?.nodes?.length) return { x: 0, y: 0, w: WORLD_W, h: WORLD_H };
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const node of state.doc.nodes) {
    const b = nodeBounds(node);
    x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y);
    x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h);
  }
  const padX = 34, padY = 34;
  return {
    x: x1 - padX, y: y1 - padY,
    w: Math.max(320, x2 - x1 + padX * 2), h: Math.max(260, y2 - y1 + padY * 2),
  };
}

function zoomBy(factor) {
  if (!controls) return;
  const offset = camera.position.clone().sub(controls.target);
  const distance = clamp(offset.length() / factor, controls.minDistance, controls.maxDistance);
  camera.position.copy(controls.target).add(offset.setLength(distance));
  controls.update();
}

function rotateCamera(angle) {
  const offset = camera.position.clone().sub(controls.target);
  offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
  camera.position.copy(controls.target).add(offset);
  controls.update();
}

function resetView() { fitView(); }

function toggleLabels() {
  state.labels = !state.labels;
  for (const button of document.querySelectorAll('[data-view-action="labels"]')) {
    button.setAttribute("aria-pressed", String(state.labels));
  }
  for (const button of document.querySelectorAll('[data-more="labels"]')) {
    button.classList.toggle("active", state.labels);
  }
  renderBoard();
}

function canvasPoint(event) {
  const rect = dom.canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top, rect };
}

function setRayFromEvent(event) {
  const rect = dom.canvas.getBoundingClientRect();
  const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  const y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera({ x, y }, camera);
}

function worldFromEvent(event) {
  setRayFromEvent(event);
  const hit = raycaster.ray.intersectPlane(GROUND_PLANE, new THREE.Vector3());
  if (!hit) return { x: WORLD_W / 2, y: WORLD_H / 2 };
  return { x: screenX(hit.x), y: screenY(hit.z) };
}

function pickNodeAt(event) {
  setRayFromEvent(event);
  const groups = [...nodeGroups.values()];
  const hits = raycaster.intersectObjects(groups, true);
  for (const hit of hits) {
    let obj = hit.object;
    while (obj && !obj.userData.nodeId) obj = obj.parent;
    if (obj) return { id: obj.userData.nodeId };
  }
  return null;
}

function pickWireAt(event) {
  setRayFromEvent(event);
  raycaster.params.Line.threshold = 0.3;
  const hits = raycaster.intersectObjects([...wireObjects.values()], false);
  return hits.length ? hits[0].object.userData.wireId : null;
}

function nearestPin(event, maxPx = 28) {
  if (!state.doc) return null;
  const rect = dom.canvas.getBoundingClientRect();
  let best = null;
  let bestDistance = maxPx;
  for (const [key, obj] of pinObjects) {
    obj.getWorldPosition(tmpVec);
    tmpVec.project(camera);
    if (tmpVec.z > 1) continue;
    const sx = (tmpVec.x * 0.5 + 0.5) * rect.width;
    const sy = (-tmpVec.y * 0.5 + 0.5) * rect.height;
    const distance = hypot(sx - (event.clientX - rect.left), sy - (event.clientY - rect.top));
    if (distance < bestDistance) {
      bestDistance = distance;
      const [nodeId, pinId] = key.split(":");
      best = { node: nodeId, pin: pinId };
    }
  }
  return best;
}

function showPinToast(nodeId, pinId, prefix = "Pin") {
  const node = state.doc?.nodes.find((item) => item.id === nodeId);
  const info = node && pinInfo(node, pinId);
  if (!info) return;
  if (!toastEl) {
    toastEl = document.createElement("div");
    toastEl.className = "pin-toast";
    toastEl.setAttribute("role", "status");
    toastEl.setAttribute("aria-live", "polite");
    dom.stage.append(toastEl);
  }
  toastEl.innerHTML = `<b>${esc(prefix)} · ${esc(info.label)}</b><span>${esc(info.function)}</span><em>${esc(info.connection)}</em>`;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 5600);
}

function selectNode(id) {
  state.selected = id;
  state.selectedWire = null;
  renderBoard();
  renderPanels({});
}

function setTool(tool) {
  state.tool = tool;
  state.pending = null;
  state.placing = null;
  for (const button of document.querySelectorAll("[data-tool]")) {
    button.classList.toggle("active", button.dataset.tool === tool);
  }
  for (const button of document.querySelectorAll('[data-mobile="wire"]')) {
    button.classList.toggle("active", tool === "wire");
  }
  const names = { select: "Seleccionar", wire: "Cablear", delete: "Borrar" };
  dom.toolStatus.textContent = `Herramienta: ${names[tool] || tool}`;
  dom.cursorStatus.textContent = tool === "wire"
    ? "Toca un pin y luego otro para unirlos"
    : tool === "delete"
      ? "Toca un componente o un cable para borrarlo"
      : "Toca un pin para ver su ayuda";
  dom.canvas.style.cursor = tool === "wire" ? "crosshair" : tool === "delete" ? "not-allowed" : "default";
  drawPending();
  renderBoard();
}

function handlePin(nodeId, pinId) {
  const node = state.doc.nodes.find((item) => item.id === nodeId);
  if (!node) return;
  if (state.tool === "delete") {
    removeNode(nodeId);
    return;
  }
  if (state.tool !== "wire") {
    state.selected = nodeId;
    state.selectedWire = null;
    openPinCard(nodeId, pinId);
    renderBoard();
    renderPanels({});
    return;
  }
  if (!state.pending) {
    state.pending = { node: nodeId, pin: pinId };
    state.selected = nodeId;
    state.selectedWire = null;
    state.tempPoint = null;
    showPinToast(nodeId, pinId, "Primer pin");
    renderBoard();
    renderPanels({});
    return;
  }
  const first = state.pending;
  state.pending = null;
  state.tempPoint = null;
  if (first.node === nodeId && first.pin === pinId) {
    dom.toolStatus.textContent = "Herramienta: Cablear";
    drawPending();
    renderBoard();
    return;
  }
  const item = wire(state.doc, first.node, first.pin, nodeId, pinId);
  if (item) {
    item.color = state.wireColor;
    refresh();
    commit();
    showPinToast(nodeId, pinId, "Cable creado");
  } else {
    refresh();
    showPinToast(nodeId, pinId, "Ese cable ya existe");
  }
}

function openPinCard(nodeId, pinId) {
  const node = state.doc?.nodes.find((item) => item.id === nodeId);
  const info = node && pinInfo(node, pinId);
  if (!info) return;
  state.pinFocus = { node: nodeId, pin: pinId };
  dom.pinCard.hidden = false;
  $("pinCardRole").textContent = info.gpio != null
    ? `${info.roleLabel} · GPIO ${info.gpio}`
    : info.roleLabel;
  $("pinCardTitle").textContent = `${info.label}`;
  $("pinCardFunction").textContent = `${nodeName(node)} · ${info.function}`;
  $("pinCardConnection").textContent = info.connection;

  const key = terminalKey(nodeId, pinId);
  const board = TYPES[node.type].kind === "board";
  const used = state.doc.wires.some((item) =>
    terminalKey(item.a.node, item.a.pin) === key || terminalKey(item.b.node, item.b.pin) === key);
  const levelBtn = $("pinCardLevel");
  if (board && info.role === "gpio") {
    levelBtn.hidden = false;
    levelBtn.textContent = state.doc.gpio?.[key] === true ? "Poner LOW (0 V)" : "Poner HIGH (3,3 V)";
  } else {
    levelBtn.hidden = true;
  }
  $("pinCardUnwire").hidden = !used;
  renderBoard();
}

function closePinCard(silent = false) {
  dom.pinCard.hidden = true;
  if (!silent) state.pinFocus = null;
  if (!silent) renderBoard();
}

function startWireFromFocus() {
  const focus = state.pinFocus;
  if (!focus) return;
  setTool("wire");
  state.pending = { node: focus.node, pin: focus.pin };
  state.selected = focus.node;
  dom.toolStatus.textContent = "Cablear: toca el segundo pin (Esc cancela)";
  closePinCard();
  showPinToast(focus.node, focus.pin, "Cablear desde");
  renderBoard();
  renderPanels({});
}

function endPointer(event) {
  pointers.delete(event.pointerId);
  if (dragState) {
    const moved = dragState.moved;
    dragState = null;
    state.drag = null;
    if (moved) {
      refresh();
      commit();
    } else {
      renderPanels({});
    }
    return;
  }
  if (tapStart) {
    const moved = hypot(event.clientX - tapStart.x, event.clientY - tapStart.y);
    tapStart = null;
    if (moved < 6) {
      state.selected = null;
      state.selectedWire = null;
      state.pending = null;
      closePinCard();
      renderBoard();
      renderPanels({});
    }
  }
}

dom.canvas.addEventListener("pointerdown", (event) => {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pointers.size > 1) {
    dragState = null;
    tapStart = null;
    return;
  }
  if (state.placing) {
    event.preventDefault();
    event.stopImmediatePropagation();
    placePart(state.placing, worldFromEvent(event));
    return;
  }

  const pinHit = nearestPin(event, state.tool === "select" ? 10 : 26);
  if (pinHit) {
    event.preventDefault();
    event.stopImmediatePropagation();
    handlePin(pinHit.node, pinHit.pin);
    return;
  }

  const hit = pickNodeAt(event);
  if (hit) {
    if (state.tool === "delete") {
      event.preventDefault();
      event.stopImmediatePropagation();
      removeNode(hit.id);
      return;
    }
    selectNode(hit.id);
    const node = state.doc.nodes.find((item) => item.id === hit.id);
    if (node && TYPES[node.type].kind !== "board" && state.tool === "select") {
      const point = worldFromEvent(event);
      dragState = { id: hit.id, dx: point.x - node.x, dy: point.y - node.y, moved: false };
      state.drag = dragState;
      event.preventDefault();
      event.stopImmediatePropagation();
      try { dom.canvas.setPointerCapture?.(event.pointerId); } catch { /* ignore */ }
    }
    return;
  }

  const wireHit = pickWireAt(event);
  if (wireHit) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (state.tool === "delete") removeWire(wireHit);
    else {
      state.selected = null;
      state.selectedWire = wireHit;
      closePinCard(true);
      renderBoard();
      renderPanels({});
    }
    return;
  }

  tapStart = { x: event.clientX, y: event.clientY };
});

dom.canvas.addEventListener("pointermove", (event) => {
  const tracked = pointers.get(event.pointerId);
  if (tracked) {
    tracked.x = event.clientX;
    tracked.y = event.clientY;
  }
  if (dragState) {
    const node = state.doc.nodes.find((item) => item.id === dragState.id);
    if (node) {
      const point = worldFromEvent(event);
      const bounds = nodeBounds(node);
      if (bounds.w < WORLD_W) node.x = clamp(Math.round(point.x - dragState.dx), 0, WORLD_W - bounds.w);
      if (bounds.h < WORLD_H) node.y = clamp(Math.round(point.y - dragState.dy), 0, WORLD_H - bounds.h);
      const def = TYPES[node.type];
      const group = nodeGroups.get(node.id);
      if (group && def) group.position.set(sceneX(node.x + def.w / 2), 0, sceneZ(node.y + def.h / 2));
      dragState.moved = true;
      updateSelectionRing();
      renderWires();
    }
    return;
  }
  if (state.pending) {
    state.tempPoint = worldFromEvent(event);
    drawPending();
  }
  if (event.pointerType === "mouse") {
    const pinHit = nearestPin(event, 18);
    if (pinHit) {
      const target = state.doc.nodes.find((item) => item.id === pinHit.node);
      const info = target && pinInfo(target, pinHit.pin);
      if (info) dom.cursorStatus.textContent = `${info.label} · ${info.roleLabel}`;
    }
  }
});

dom.canvas.addEventListener("pointerup", endPointer);
dom.canvas.addEventListener("pointercancel", endPointer);

dom.canvas.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    state.pending = null;
    state.placing = null;
    state.tempPoint = null;
    drawPending();
    closePinCard();
    renderBoard();
  }
});

/* -------------------------------------------------------------------------
   Acciones sobre el documento
   ------------------------------------------------------------------------- */

function placePart(type, point) {
  const def = TYPES[type];
  if (!def || def.kind !== "part") return;
  const x = clamp(point.x - def.w / 2, 0, WORLD_W - def.w);
  const y = clamp(point.y - def.h / 2, 0, WORLD_H - def.h);
  const node = add(state.doc, type, x, y);
  state.placing = null;
  state.selected = node.id;
  state.selectedWire = null;
  dom.canvas.classList.remove("placing");
  dom.toolStatus.textContent = "Herramienta: Seleccionar";
  refresh();
  commit();
  if (!state.welcomeOpen) maybeComponentHelp(type);
}

function removeNode(id) {
  const target = state.doc.nodes.find((node) => node.id === id);
  if (target && TYPES[target.type]?.kind === "board") {
    dom.saveStatus.textContent = "La placa no se puede borrar: cámbiala desde el panel Placa.";
    return;
  }
  state.doc.nodes = state.doc.nodes.filter((node) => node.id !== id);
  state.doc.wires = state.doc.wires.filter((item) => item.a.node !== id && item.b.node !== id);
  for (const key of Object.keys(state.doc.gpio || {})) {
    if (key.startsWith(`${id}:`)) delete state.doc.gpio[key];
  }
  state.pressed.delete(id);
  state.motion.delete(id);
  delete state.light[id];
  delete state.pot[id];
  if (state.selected === id) state.selected = null;
  if (state.pending?.node === id) state.pending = null;
  if (state.pinFocus?.node === id) closePinCard(true);
  refresh();
  commit();
}

function removeWire(id) {
  state.doc.wires = state.doc.wires.filter((item) => item.id !== id);
  if (state.selectedWire === id) state.selectedWire = null;
  refresh();
  commit();
}

function duplicateSelected() {
  const node = state.doc.nodes.find((item) => item.id === state.selected);
  if (!node || TYPES[node.type].kind === "board") return;
  const copy = add(state.doc, node.type, node.x + 30, node.y + 30,
    JSON.parse(JSON.stringify(node.props || {})));
  copy.rot = node.rot || 0;
  state.selected = copy.id;
  refresh();
  commit();
}

function rotateSelected() {
  const node = state.doc.nodes.find((item) => item.id === state.selected);
  if (!node) {
    dom.saveStatus.textContent = "Selecciona un componente para rotarlo.";
    return;
  }
  if (TYPES[node.type].kind === "board") {
    dom.saveStatus.textContent = "La placa no se puede rotar.";
    return;
  }
  node.rot = ((Number(node.rot) || 0) + 90) % 360;
  refresh();
  commit();
}

function clearBoard() {
  if (!state.doc.nodes.length && !state.doc.wires.length) return;
  if (!window.confirm("¿Vaciar el tablero? Podrás deshacerlo con el botón Deshacer.")) return;
  state.doc = newDoc(state.doc.name, state.doc.board);
  add(state.doc, state.doc.board, 60, 110, {}, "b1");
  state.selected = null;
  state.selectedWire = null;
  state.pending = null;
  state.pressed.clear();
  state.motion.clear();
  state.light = {};
  state.pot = {};
  fitView();
  refresh();
  commit();
  dom.checkSummary.textContent = "Tablero vacío: coloca una placa y componentes para empezar.";
}

function changeBoard(id) {
  if (!BOARDS[id]) return;
  const boardNodes = state.doc.nodes.filter((node) => TYPES[node.type].kind === "board");
  let board = boardNodes[0];
  for (const extra of boardNodes.slice(1)) {
    state.doc.nodes = state.doc.nodes.filter((node) => node.id !== extra.id);
    state.doc.wires = state.doc.wires.filter((item) => item.a.node !== extra.id && item.b.node !== extra.id);
  }
  if (board) {
    board.type = id;
    board.props = { ...TYPES[id].props };
    board.rot = 0;
  } else {
    board = add(state.doc, id, 60, 110, {}, "b1");
  }
  state.doc.board = id;
  state.doc.gpio = {};
  const byId = new Map(state.doc.nodes.map((node) => [node.id, node]));
  state.doc.wires = state.doc.wires.filter((item) => {
    const a = byId.get(item.a.node), b = byId.get(item.b.node);
    return a && b &&
      TYPES[a.type].pins.some((pin) => pin.id === item.a.pin) &&
      TYPES[b.type].pins.some((pin) => pin.id === item.b.pin);
  });
  state.selected = board.id;
  fitView();
  refresh();
  commit();
}

function applyTemplate(template) {
  if (!template) return;
  state.doc = template.build();
  state.doc.id = newDoc().id;
  state.selected = null;
  state.selectedWire = null;
  state.pending = null;
  state.pressed.clear();
  state.motion.clear();
  state.light = {};
  state.pot = {};
  state.doc.gpio = state.doc.gpio || {};
  fitView();
  refresh();
  resetHistory();
  closeSidebar();
  dom.saveStatus.textContent = `Plantilla cargada: ${template.name}. ${template.description}`;
}

function loadTemplate() {
  const id = dom.templates.value;
  const template = TEMPLATES.find((item) => item.id === id);
  if (!template) {
    dom.saveStatus.textContent = "Elige una plantilla de la lista.";
    return;
  }
  if ((state.doc.nodes.length > 1 || state.doc.wires.length) &&
    !window.confirm(`¿Cargar "${template.name}"? Se reemplazará el tablero actual.`)) return;
  applyTemplate(template);
}

/* -------------------------------------------------------------------------
   Paneles informativos
   ------------------------------------------------------------------------- */

function boardDescription(id) {
  if (id === "esp32s3") {
    return "ESP32-S3 DevKitC-1 · 20 pines por lado · Wi-Fi + BLE 5 · ADC de 12 bits · USB OTG.";
  }
  if (id === "esp8266") {
    return "ESP8266 NodeMCU · Wi-Fi · ADC A0 de 0–1 V y 10 bits · 3,3 V en todos los GPIO.";
  }
  if (id === "arduino") {
    return "Arduino Uno R3 · 5 V · entradas analógicas A0–A5 (10 bits) · digitales D0–D13.";
  }
  return "ESP32 DevKit · Wi-Fi + Bluetooth · ADC de 12 bits · 3,3 V en todos los GPIO.";
}

function renderPinout() {
  const board = state.doc.nodes.find((node) => TYPES[node.type].kind === "board");
  dom.boardHint.textContent = boardDescription(state.doc.board);
  dom.boardSelect.value = state.doc.board;
  dom.pinout.replaceChildren();
  if (!board) {
    dom.pinout.textContent = "Añade una placa al tablero.";
    return;
  }
  const used = new Set();
  for (const item of state.doc.wires) {
    used.add(terminalKey(item.a.node, item.a.pin));
    used.add(terminalKey(item.b.node, item.b.pin));
  }
  for (const pin of TYPES[board.type].pins) {
    const key = terminalKey(board.id, pin.id);
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "pin-chip";
    chip.dataset.role = pin.role;
    if (used.has(key)) chip.classList.add("used");
    if ((pin.role === "gpio" || pin.role === "adc") && state.doc.gpio?.[key] === true) {
      chip.classList.add("high");
    }
    chip.textContent = pin.label;
    chip.title = `${pin.label} · ${roleLabel(pin.role)}${pin.gpio != null ? ` · GPIO ${pin.gpio}` : ""}${used.has(key) ? " · conectado" : ""}`;
    chip.addEventListener("click", () => {
      state.selected = board.id;
      state.selectedWire = null;
      renderBoard();
      renderPanels({});
      openPinCard(board.id, pin.id);
    });
    dom.pinout.append(chip);
  }
  dom.pinHelp.textContent = "Toca un pin para ver su función, cambiar su nivel o consultar la conexión correcta.";
}

function usedGpio(terminal) {
  return state.doc.wires.some((item) =>
    terminalKey(item.a.node, item.a.pin) === terminal ||
    terminalKey(item.b.node, item.b.pin) === terminal);
}

function renderPanels({ keepInspector = false } = {}) {
  renderPinout();
  if (!keepInspector) renderInspector();
  renderNetlist();
  renderCheck();
}

function renderInspector() {
  const node = state.doc.nodes.find((item) => item.id === state.selected);
  if (!node) {
    dom.inspector.innerHTML = "Selecciona un componente para ver sus pines, ajustar sus valores y consultar cómo conectarlo.";
    return;
  }
  const def = TYPES[node.type];
  const sim = state.sim;
  const used = new Set();
  for (const item of state.doc.wires) {
    used.add(terminalKey(item.a.node, item.a.pin));
    used.add(terminalKey(item.b.node, item.b.pin));
  }

  const pins = def.pins.map((pin) => {
    const connected = used.has(terminalKey(node.id, pin.id));
    return `<button type="button" class="insp-pin" data-insp-pin="${esc(pin.id)}">
      <span class="dot ${connected ? "on" : ""}"></span>
      <b>${esc(pin.label)}</b>
      <small>${esc(roleLabel(pin.role))}${pin.gpio != null ? ` · GPIO ${pin.gpio}` : ""}</small>
      <em>${connected ? "conectado" : "libre"}</em>
    </button>`;
  }).join("");

  let controls = "";
  if (def.kind === "part") {
    controls += `<label class="insp-field">Nombre
      <input type="text" data-prop="label" maxlength="40" value="${esc(node.props.label || def.label)}" />
    </label>`;
  }
  if (node.type === "resistor") {
    controls += `<label class="insp-field">Valor (Ω)
      <input type="text" data-prop="value" maxlength="8" value="${esc(node.props.value)}" />
    </label>
    <p class="insp-note">Sugerencia: 220–330 Ω para un LED; 10 kΩ para un divisor con LDR.</p>`;
  }
  if (node.type === "led") {
    controls += `<label class="insp-field">Color
      <select data-prop="color">${["red", "green", "blue", "yellow", "white"].map((color) =>
        `<option value="${color}"${node.props.color === color ? " selected" : ""}>${color}</option>`).join("")}
      </select>
    </label>`;
  }
  if (node.type === "ldr") {
    const value = Number(state.light[node.id] ?? node.props.light ?? 30);
    controls += `<label class="insp-field">Luz simulada: ${Math.round(value)}%
      <input type="range" min="0" max="100" value="${value}" data-live="light" />
    </label>
    <p class="insp-note">Más luz = menos resistencia. Necesita una resistencia de 10 kΩ a GND para formar el divisor.</p>`;
  }
  if (node.type === "pot") {
    const value = Number(state.pot[node.id] ?? node.props.value ?? 50);
    controls += `<label class="insp-field">Giro: ${Math.round(value)}%
      <input type="range" min="0" max="100" value="${value}" data-live="pot" />
    </label>`;
  }
  if (node.type === "pir") {
    controls += `<label class="insp-check">
      <input type="checkbox" data-live="motion" ${state.motion.has(node.id) ? "checked" : ""} /> Movimiento detectado
    </label>`;
  }
  if (node.type === "button") {
    controls += `<label class="insp-check">
      <input type="checkbox" data-live="pressed" ${state.pressed.has(node.id) ? "checked" : ""} /> Pulsador mantenido
    </label>`;
  }

  let output = "";
  if (node.type === "led" || node.type === "rgb") {
    output = sim?.leds?.get(node.id)?.on ? "Encendido" : "Apagado";
  }
  if (node.type === "buzzer") output = sim?.buzzers?.get(node.id)?.on ? "Sonando" : "En silencio";
  if (node.type === "servo") output = sim?.servos?.get(node.id)?.supply ? "Alimentado" : "Sin alimentación";
  if (node.type === "oled") output = sim?.oleds?.get(node.id)?.supply ? "Alimentado" : "Sin alimentación";

  dom.inspector.innerHTML = `
    <div class="insp-head"><b>${esc(nodeName(node))}</b><span>${esc(def.label)}</span></div>
    ${def.kind === "board" ? `<p class="insp-note">Placa seleccionada: ${esc(BOARDS[node.type].label)}.</p>` : ""}
    ${output ? `<p class="insp-output">Estado: <b>${esc(output)}</b></p>` : ""}
    <div class="insp-pins">${pins}</div>
    ${controls}
    <div class="tools actions insp-actions">
      ${def.kind === "part" ? `<button type="button" data-action="duplicate" class="secondary">Duplicar</button>` : ""}
      ${def.kind === "part" ? `<button type="button" data-action="rotate" class="secondary">Rotar 90°</button>` : ""}
      ${def.kind === "part" ? `<button type="button" data-action="delete" class="danger">Eliminar</button>` : ""}
    </div>
    <button type="button" class="secondary insp-help" data-action="help">Cómo conectar este componente</button>`;

  dom.inspector.querySelectorAll("[data-insp-pin]").forEach((button) => {
    button.addEventListener("click", () => openPinCard(node.id, button.dataset.inspPin));
  });

  dom.inspector.querySelectorAll("[data-live]").forEach((input) => {
    input.addEventListener(input.type === "checkbox" ? "change" : "input", () => {
      const kind = input.dataset.live;
      if (kind === "light") state.light[node.id] = Number(input.value);
      if (kind === "pot") state.pot[node.id] = Number(input.value);
      if (kind === "pressed") {
        if (input.checked) state.pressed.add(node.id); else state.pressed.delete(node.id);
      }
      if (kind === "motion") {
        if (input.checked) state.motion.add(node.id); else state.motion.delete(node.id);
      }
      simulateNow();
      renderBoard();
      renderCheck();
      if (kind === "light" || kind === "pot") {
        const field = input.closest(".insp-field");
        if (field) {
          field.firstChild.textContent = `${kind === "light" ? "Luz simulada" : "Giro"}: ${input.value}%`;
        }
      }
    });
    if (input.type === "checkbox" || input.type === "range") {
      input.addEventListener("change", () => commit());
    }
  });

  dom.inspector.querySelectorAll("[data-prop]").forEach((input) => {
    input.addEventListener("input", () => {
      const key = input.dataset.prop;
      if (key === "value") node.props.value = input.value.slice(0, 8) || "330";
      if (key === "label") node.props.label = input.value.slice(0, 40);
      if (key === "color") node.props.color = input.value;
      simulateNow();
      renderBoard();
      renderCheck();
      renderNetlist();
      scheduleSave();
    });
    input.addEventListener("change", () => commit());
  });

  dom.inspector.querySelectorAll("[data-action]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.action === "duplicate") duplicateSelected();
      if (button.dataset.action === "rotate") rotateSelected();
      if (button.dataset.action === "delete") removeNode(node.id);
      if (button.dataset.action === "help") openPartHelp(node.type);
    });
  });
}

function renderNetlist() {
  dom.netList.replaceChildren();
  if (!state.doc.wires.length) {
    dom.netList.textContent = "Aún no hay cables. Usa la herramienta Cablear y toca dos pines.";
    return;
  }
  const byId = new Map(state.doc.nodes.map((node) => [node.id, node]));
  for (const item of state.doc.wires) {
    const aNode = byId.get(item.a.node), bNode = byId.get(item.b.node);
    if (!aNode || !bNode) continue;
    const row = document.createElement("div");
    row.className = "net-row";
    if (state.selectedWire === item.id) row.classList.add("selected");
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.background = wireColorOf(item);
    const text = document.createElement("button");
    text.type = "button";
    text.className = "net-text";
    text.textContent = `${nodeName(aNode)} · ${pinLabelOf(aNode, item.a.pin)} → ${nodeName(bNode)} · ${pinLabelOf(bNode, item.b.pin)}`;
    text.addEventListener("click", () => {
      state.selected = null;
      state.selectedWire = item.id;
      closePinCard(true);
      renderBoard();
      renderPanels({});
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "net-remove";
    remove.title = "Eliminar cable";
    remove.setAttribute("aria-label", "Eliminar cable");
    remove.textContent = "×";
    remove.addEventListener("click", () => removeWire(item.id));
    row.append(swatch, text, remove);
    dom.netList.append(row);
  }
}

function renderCheck() {
  const sim = state.sim;
  const board = state.doc.nodes.find((node) => TYPES[node.type].kind === "board");
  if (!board) {
    dom.checkSummary.textContent = "Añade una placa para poder comprobar el circuito.";
  } else {
    const errors = sim.warnings.filter((item) => item.level === "error").length;
    const warnings = sim.warnings.filter((item) => item.level === "warning").length;
    const infos = sim.warnings.filter((item) => item.level === "info").length;
    if (errors) dom.checkSummary.textContent = `${errors} error(es), ${warnings} aviso(s) y ${infos} consejo(s). Corrige los errores marcados.`;
    else if (warnings) dom.checkSummary.textContent = `Sin errores, ${warnings} aviso(s) y ${infos} consejo(s). El cableado funciona.`;
    else dom.checkSummary.textContent = state.running
      ? "Sin errores: el cableado es coherente. Cambia GPIO y entradas para probarlo."
      : "Simulación detenida. Pulsa Comprobar para analizar el circuito.";
  }

  dom.warnings.replaceChildren();
  if (!sim.warnings.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "Sin avisos: no se detectan cortos, polaridades invertidas ni LEDs sin resistencia.";
    dom.warnings.append(empty);
  } else {
    for (const item of sim.warnings) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = `warn ${item.level}`;
      if (item.nodeId) {
        row.addEventListener("click", () => {
          state.selected = item.nodeId;
          state.selectedWire = null;
          renderBoard();
          renderPanels({});
        });
      }
      const badge = document.createElement("b");
      badge.textContent = item.level === "error" ? "Error" : item.level === "warning" ? "Aviso" : "Consejo";
      const text = document.createElement("span");
      text.textContent = item.text;
      row.append(badge, text);
      dom.warnings.append(row);
    }
  }

  dom.readings.replaceChildren();
  if (!sim.readings.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "Sin lecturas analógicas. Añade un LDR o un potenciómetro alimentado.";
    dom.readings.append(empty);
  } else {
    for (const reading of sim.readings) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "reading";
      row.innerHTML = `<b>${esc(reading.label)}</b><span>${esc(reading.value)}</span>`;
      row.addEventListener("click", () => {
        state.selected = reading.nodeId;
        state.selectedWire = null;
        renderBoard();
        renderPanels({});
      });
      dom.readings.append(row);
    }
  }

  renderGpioControls(board);
  renderInputControls();
}

function renderGpioControls(board) {
  dom.gpioControls.replaceChildren();
  if (!board) {
    dom.gpioControls.textContent = "Sin placa.";
    return;
  }
  const connected = TYPES[board.type].pins.filter((pin) =>
    pin.role === "gpio" && usedGpio(terminalKey(board.id, pin.id)));
  if (!connected.length) {
    dom.gpioControls.textContent = "Conecta un GPIO a un componente para controlarlo aquí.";
    return;
  }
  for (const pin of connected) {
    const key = terminalKey(board.id, pin.id);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "gpio-btn";
    const level = state.doc.gpio?.[key] === true ? "HIGH" : "LOW";
    button.classList.toggle("high", level === "HIGH");
    button.textContent = `${pin.label} · ${level}`;
    button.addEventListener("click", () => {
      state.doc.gpio[key] = state.doc.gpio?.[key] === true ? false : true;
      refresh();
      commit();
    });
    dom.gpioControls.append(button);
  }
}

function renderInputControls() {
  dom.inputControls.replaceChildren();
  const buttons = state.doc.nodes.filter((node) => node.type === "button");
  const pirs = state.doc.nodes.filter((node) => node.type === "pir");
  if (!buttons.length && !pirs.length) {
    dom.inputControls.textContent = "Los pulsadores y sensores PIR aparecen aquí para simular entradas.";
    return;
  }
  for (const node of buttons) {
    const label = document.createElement("label");
    label.className = "control-check";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = state.pressed.has(node.id);
    input.addEventListener("change", () => {
      if (input.checked) state.pressed.add(node.id); else state.pressed.delete(node.id);
      runSimulation(false);
    });
    label.append(input, document.createTextNode(` ${nodeName(node)} pulsado`));
    dom.inputControls.append(label);
  }
  for (const node of pirs) {
    const label = document.createElement("label");
    label.className = "control-check";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = state.motion.has(node.id);
    input.addEventListener("change", () => {
      if (input.checked) state.motion.add(node.id); else state.motion.delete(node.id);
      runSimulation(false);
    });
    label.append(input, document.createTextNode(` ${nodeName(node)} detecta movimiento`));
    dom.inputControls.append(label);
  }
}

/* -------------------------------------------------------------------------
   Exportar / importar
   ------------------------------------------------------------------------- */

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function safeName() {
  return String(state.doc.name || "circuito").toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "circuito";
}

function exportJson() {
  saveLocal(true);
  download(new Blob([JSON.stringify(state.doc, null, 2)], { type: "application/json" }),
    `${safeName()}.json`);
  dom.saveStatus.textContent = "JSON exportado.";
}

async function importJson(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const doc = normalizeDoc(JSON.parse(text), "Circuito importado");
    state.doc = doc;
    state.selected = null;
    state.selectedWire = null;
    state.pending = null;
    state.pressed.clear();
    state.motion.clear();
    state.light = {};
    state.pot = {};
    fitView();
    refresh();
    resetHistory();
    closeSidebar();
    dom.saveStatus.textContent = `Circuito importado: ${doc.nodes.length} componentes.`;
  } catch (error) {
    dom.saveStatus.textContent = `No se pudo importar: ${error.message}`;
  } finally {
    dom.importFile.value = "";
  }
}

function exportPng() {
  try {
    renderer.render(scene, camera);
    const dataUrl = renderer.domElement.toDataURL("image/png");
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = `${safeName()}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    dom.saveStatus.textContent = "Imagen exportada.";
  } catch {
    dom.saveStatus.textContent = "No se pudo exportar la imagen.";
  }
}

/* -------------------------------------------------------------------------
   Modales y ayuda
   ------------------------------------------------------------------------- */

let seenParts = new Set();
try {
  const raw = localStorage.getItem(SEEN_PARTS_KEY);
  if (raw) seenParts = new Set(JSON.parse(raw));
} catch {
  seenParts = new Set();
}

function syncModalLock() {
  const anyOpen = !$("welcomeModal").hidden || !$("partHelpModal").hidden;
  document.body.classList.toggle("modal-open", anyOpen);
}

function openWelcome() {
  state.welcomeOpen = true;
  $("welcomeModal").hidden = false;
  $("welcomeDontShow").checked = true;
  syncModalLock();
}

function closeWelcome() {
  state.welcomeOpen = false;
  $("welcomeModal").hidden = true;
  if ($("welcomeDontShow").checked) localStorage.setItem(WELCOME_KEY, "1");
  else localStorage.removeItem(WELCOME_KEY);
  syncModalLock();
}

function openPartHelp(type) {
  const help = componentHelp(type);
  const def = TYPES[type];
  if (!help || !def) return;
  state.partHelpType = type;
  $("partHelpKind").textContent = def.kind === "board" ? "Placa" : "Componente";
  $("partHelpTitle").textContent = type === "led" ? "Cómo conectar un LED"
    : type === "resistor" ? "Cómo conectar una resistencia"
      : `Cómo conectar: ${def.label}`;
  $("partHelpIntro").textContent = help.intro;
  const steps = $("partHelpSteps");
  steps.replaceChildren();
  for (const step of help.steps || []) {
    const li = document.createElement("li");
    li.textContent = step;
    steps.append(li);
  }
  const pins = $("partHelpPins");
  pins.replaceChildren();
  for (const pin of def.pins) {
    const text = help.pins?.[pin.id];
    if (!text) continue;
    const row = document.createElement("div");
    row.className = "part-help-pin";
    row.innerHTML = `<b>${esc(pin.label)} · ${esc(roleLabel(pin.role))}</b><span>${esc(text[0])} ${esc(text[1])}</span>`;
    pins.append(row);
  }
  $("partHelpModal").hidden = false;
  syncModalLock();
}

function closePartHelp() {
  $("partHelpModal").hidden = true;
  if (state.partHelpType) {
    seenParts.add(state.partHelpType);
    try { localStorage.setItem(SEEN_PARTS_KEY, JSON.stringify([...seenParts])); } catch { /* sin almacenamiento */ }
  }
  state.partHelpType = null;
  syncModalLock();
}

function maybeComponentHelp(type) {
  if (!componentHelp(type) || seenParts.has(type) || TYPES[type]?.kind === "board") return;
  openPartHelp(type);
}

function openHelpForSelection() {
  const node = state.doc.nodes.find((item) => item.id === state.selected);
  if (node && componentHelp(node.type)) openPartHelp(node.type);
  else openPartHelp("led");
}

function closeAllModals() {
  $("welcomeModal").hidden = true;
  $("partHelpModal").hidden = true;
  state.welcomeOpen = false;
  syncModalLock();
}

function isMobileLayout() {
  return window.matchMedia("(max-width: 900px)").matches;
}

function openSidebar(panel) {
  if (isMobileLayout()) {
    dom.sidebar.classList.add("open");
    dom.scrim.hidden = false;
    document.body.classList.add("drawer-open");
    document.body.classList.add("sheet-open");
  }
  if (panel) {
    setTimeout(() => panel.scrollIntoView({ behavior: "smooth", block: "start" }), isMobileLayout() ? 200 : 0);
  }
}

function closeSidebar() {
  dom.sidebar.classList.remove("open");
  dom.scrim.hidden = true;
  document.body.classList.remove("drawer-open");
  document.body.classList.remove("sheet-open");
}

function openSheet() {
  dom.moreSheet.hidden = false;
  document.body.classList.add("sheet-open");
  for (const button of document.querySelectorAll('[data-mobile="more"]')) {
    button.setAttribute("aria-expanded", "true");
  }
}

function closeSheet() {
  dom.moreSheet.hidden = true;
  document.body.classList.remove("sheet-open");
  for (const button of document.querySelectorAll('[data-mobile="more"]')) {
    button.setAttribute("aria-expanded", "false");
  }
}

/* -------------------------------------------------------------------------
   Paleta, plantillas y controles
   ------------------------------------------------------------------------- */

const PART_TAG = {
  led: "5 mm", resistor: "330 Ω", button: "NA", buzzer: "5 V", ldr: "LDR",
  pir: "HC-SR501", servo: "SG90", pot: "10 kΩ", oled: "I2C", rgb: "3 colores",
  diode: "1N4148", capacitor: "100 nF", transistor: "NPN", relay: "5 V",
  dht: "Temp/hum", ultrasonic: "Distancia", gas: "Humo", soil: "Humedad",
  neopixel: "Tira LED",
};

function buildPalette() {
  dom.palette.replaceChildren();
  for (const [type, def] of Object.entries(TYPES)) {
    if (def.kind !== "part") continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "part-btn";
    button.dataset.type = type;
    const strong = document.createElement("b");
    strong.textContent = def.label;
    const small = document.createElement("small");
    small.textContent = PART_TAG[type] || "Módulo";
    button.append(strong, small);
    button.addEventListener("click", () => {
      state.placing = type;
      state.pending = null;
      dom.canvas.classList.add("placing");
      dom.toolStatus.textContent = `Colocar ${def.label}: toca el tablero`;
      for (const other of dom.palette.querySelectorAll(".part-btn")) {
        other.classList.toggle("active", other === button);
      }
      closeSidebar();
      renderBoard();
    });
    dom.palette.append(button);
  }
}

function buildTemplates() {
  dom.templates.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Elige un ejemplo…";
  dom.templates.append(placeholder);
  for (const template of TEMPLATES) {
    const option = document.createElement("option");
    option.value = template.id;
    option.textContent = template.name;
    option.title = template.description;
    dom.templates.append(option);
  }
}

function bindViewActions() {
  const actions = {
    "rotate-left": () => rotateCamera(-Math.PI / 12),
    "rotate-right": () => rotateCamera(Math.PI / 12),
    "zoom-out": () => zoomBy(0.86),
    "zoom-in": () => zoomBy(1.16),
    reset: resetView,
    labels: toggleLabels,
    undo,
    redo,
  };
  for (const button of document.querySelectorAll("[data-view-action]")) {
    const action = actions[button.dataset.viewAction];
    if (action) button.addEventListener("click", action);
  }
  for (const button of document.querySelectorAll('[data-view-action="labels"]')) {
    button.setAttribute("aria-pressed", String(state.labels));
  }
}

function bindMobileBar() {
  const buttons = document.querySelectorAll("[data-mobile]");
  for (const button of buttons) {
    button.addEventListener("click", () => {
      const action = button.dataset.mobile;
      if (action === "board") openSidebar($("panelBoard"));
      if (action === "parts") openSidebar($("panelParts"));
      if (action === "wire") setTool(state.tool === "wire" ? "select" : "wire");
      if (action === "undo") undo();
      if (action === "more") openSheet();
    });
  }
}

function bindMoreSheet() {
  const actions = {
    select: () => setTool("select"),
    delete: () => setTool("delete"),
    rotate: rotateSelected,
    duplicate: duplicateSelected,
    save: () => saveLocal(false),
    load: () => {
      const doc = loadLocal();
      if (!doc) {
        dom.saveStatus.textContent = "No hay ningún circuito guardado en este navegador.";
        return;
      }
      state.doc = doc;
      state.selected = null;
      state.selectedWire = null;
      state.pending = null;
      state.pressed.clear();
      state.motion.clear();
      state.light = {};
      state.pot = {};
      fitView();
      refresh();
      resetHistory();
      dom.saveStatus.textContent = "Circuito guardado cargado.";
    },
    json: exportJson,
    import: () => dom.importFile.click(),
    png: exportPng,
    clear: clearBoard,
    help: openHelpForSelection,
    tutorial: openWelcome,
    reset: resetView,
    labels: toggleLabels,
  };
  for (const button of document.querySelectorAll("[data-more]")) {
    button.addEventListener("click", () => {
      const action = actions[button.dataset.more];
      closeSheet();
      if (action) action();
    });
  }
  $("moreClose").addEventListener("click", closeSheet);
}

function bindModalControls() {
  $("welcomeStart").addEventListener("click", closeWelcome);
  $("welcomeTemplate").addEventListener("click", () => {
    const template = TEMPLATES.find((item) => item.id === "led");
    closeWelcome();
    if (template) applyTemplate(template);
  });
  $("partHelpClose").addEventListener("click", closePartHelp);
  $("partHelpWire").addEventListener("click", () => {
    closePartHelp();
    setTool("wire");
  });
}

function bindPinCard() {
  $("pinCardClose").addEventListener("click", () => closePinCard());
  $("pinCardWire").addEventListener("click", startWireFromFocus);
  $("pinCardLevel").addEventListener("click", () => {
    const focus = state.pinFocus;
    if (!focus) return;
    const key = terminalKey(focus.node, focus.pin);
    state.doc.gpio[key] = state.doc.gpio?.[key] === true ? false : true;
    refresh();
    commit();
    openPinCard(focus.node, focus.pin);
    dom.saveStatus.textContent = `${focus.pin.toUpperCase()}: ${state.doc.gpio[key] ? "HIGH (3,3 V)" : "LOW (0 V)"}.`;
  });
  $("pinCardUnwire").addEventListener("click", () => {
    const focus = state.pinFocus;
    if (!focus) return;
    const key = terminalKey(focus.node, focus.pin);
    state.doc.wires = state.doc.wires.filter((item) =>
      terminalKey(item.a.node, item.a.pin) !== key && terminalKey(item.b.node, item.b.pin) !== key);
    refresh();
    commit();
    openPinCard(focus.node, focus.pin);
    dom.saveStatus.textContent = "Cables de ese pin eliminados.";
  });
}

function bindLayoutControls() {
  $("sidebarClose").addEventListener("click", closeSidebar);
  dom.scrim.addEventListener("click", closeSidebar);
  for (const button of document.querySelectorAll("[data-mobile]")) {
    button.addEventListener("click", closeSheet, true);
  }
}

function bindControls() {
  dom.boardSelect.addEventListener("change", () => changeBoard(dom.boardSelect.value));
  $("btnTemplate").addEventListener("click", loadTemplate);
  $("btnRotate").addEventListener("click", rotateSelected);
  $("btnDuplicate").addEventListener("click", duplicateSelected);
  $("btnClear").addEventListener("click", clearBoard);
  $("btnSave").addEventListener("click", () => saveLocal(false));
  $("btnLoad").addEventListener("click", () => {
    const doc = loadLocal();
    if (!doc) {
      dom.saveStatus.textContent = "No hay ningún circuito guardado en este navegador.";
      return;
    }
    state.doc = doc;
    state.selected = null;
    state.selectedWire = null;
    state.pending = null;
    state.pressed.clear();
    state.motion.clear();
    state.light = {};
    state.pot = {};
    fitView();
    refresh();
    resetHistory();
    closeSidebar();
    dom.saveStatus.textContent = "Circuito guardado cargado.";
  });
  $("btnExportJson").addEventListener("click", exportJson);
  $("btnImportJson").addEventListener("click", () => dom.importFile.click());
  dom.importFile.addEventListener("change", () => importJson(dom.importFile.files?.[0]));
  $("btnExportPng").addEventListener("click", exportPng);
  $("btnRun").addEventListener("click", () => runSimulation(true));
  $("btnStop").addEventListener("click", () => {
    state.running = false;
    refresh();
    dom.checkSummary.textContent = "Simulación detenida. Los LEDs y salidas quedan apagados.";
  });
  dom.wireColor.addEventListener("input", () => { state.wireColor = dom.wireColor.value; });
  for (const button of document.querySelectorAll("[data-tool]")) {
    button.addEventListener("click", () => setTool(button.dataset.tool));
  }
  document.addEventListener("keydown", (event) => {
    const tag = event.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === "z") {
      event.preventDefault();
      if (event.shiftKey) redo(); else undo();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && key === "y") {
      event.preventDefault();
      redo();
      return;
    }
    if (event.key === "Escape") {
      closeSheet();
      closePinCard();
      state.pending = null;
      state.placing = null;
      dom.canvas.classList.remove("placing");
      renderBoard();
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && state.selected) {
      event.preventDefault();
      removeNode(state.selected);
      return;
    }
    if (event.key === "+" || event.key === "=") zoomBy(1.15);
    if (event.key === "-") zoomBy(0.87);
  });
}

/* -------------------------------------------------------------------------
   Inicio
   ------------------------------------------------------------------------- */

function init() {
  initThree();
  buildPalette();
  buildTemplates();
  bindViewActions();
  bindMobileBar();
  bindLayoutControls();
  bindMoreSheet();
  bindModalControls();
  bindPinCard();
  bindControls();

  state.doc = loadLocal() || freshDoc();
  state.doc.gpio = state.doc.gpio || {};
  if (!state.doc.nodes.some((node) => TYPES[node.type]?.kind === "board")) {
    add(state.doc, BOARDS[state.doc.board] ? state.doc.board : "esp32", 60, 110, {}, "b1");
  }
  state.labels = true;
  fitView();
  setTool("select");
  refresh();
  resetHistory();
  dom.saveStatus.textContent = "Se guarda en este navegador. Usa Deshacer si te equivocas.";
  if (!localStorage.getItem(WELCOME_KEY)) openWelcome();
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }
}

init();
