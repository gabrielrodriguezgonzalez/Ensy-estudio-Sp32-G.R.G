import {
  BOARDS, TYPES, TEMPLATES, newDoc, add, wire, pinPosition, nodeBounds,
  normalizeDoc, simulate, pinInfo, componentHelp, roleLabel,
} from "./builder-model.js";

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
  svg: $("board"),
  ground: $("groundLayer"),
  wires: $("wiresLayer"),
  parts: $("partsLayer"),
  draw: $("drawLayer"),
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
   Proyección 3D
   ------------------------------------------------------------------------- */

function pxScale() {
  const rect = dom.svg.getBoundingClientRect();
  return Math.min(rect.width / W, rect.height / H) || 1;
}

function toViewBox(clientX, clientY) {
  const rect = dom.svg.getBoundingClientRect();
  const scale = Math.min(rect.width / W, rect.height / H) || 1;
  const ox = (rect.width - W * scale) / 2;
  const oy = (rect.height - H * scale) / 2;
  return {
    x: (clientX - rect.left - ox) / scale,
    y: (clientY - rect.top - oy) / scale,
  };
}

function project(wx, wy, wz = 0) {
  const view = state.view;
  const dx = wx - view.cx, dy = wy - view.cy;
  const cos = Math.cos(view.yaw), sin = Math.sin(view.yaw);
  const rx = dx * cos - dy * sin;
  const ry = dx * sin + dy * cos;
  const scale = view.scale * view.zoom;
  return {
    x: W / 2 + view.panX + rx * scale,
    y: H / 2 + view.panY + (ry * view.tilt - wz * 0.98) * scale,
  };
}

function unproject(sx, sy) {
  const view = state.view;
  const scale = view.scale * view.zoom || 1;
  const u = (sx - W / 2 - view.panX) / scale;
  const v = (sy - H / 2 - view.panY) / scale / view.tilt;
  const cos = Math.cos(view.yaw), sin = Math.sin(view.yaw);
  return {
    x: view.cx + u * cos + v * sin,
    y: view.cy - u * sin + v * cos,
  };
}

function worldFromEvent(event) {
  const point = toViewBox(event.clientX, event.clientY);
  return unproject(point.x, point.y);
}

function fitView() {
  const bounds = contentBoundsForView();
  const view = state.view;
  view.cx = bounds.x + bounds.w / 2;
  view.cy = bounds.y + bounds.h / 2;
  const cos = Math.cos(view.yaw), sin = Math.sin(view.yaw);
  const halfW = bounds.w / 2, halfH = bounds.h / 2;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [dx, dy] of [[-halfW, -halfH], [halfW, -halfH], [-halfW, halfH], [halfW, halfH]]) {
    const rx = dx * cos - dy * sin;
    const ry = (dx * sin + dy * cos) * view.tilt;
    minX = Math.min(minX, rx); maxX = Math.max(maxX, rx);
    minY = Math.min(minY, ry); maxY = Math.max(maxY, ry);
  }
  const scale = Math.min((W - 150) / Math.max(80, maxX - minX), (H - 170) / Math.max(80, maxY - minY));
  view.scale = clamp(scale, 0.35, 2.1);
  view.zoom = 1;
  view.panX = 0;
  view.panY = 12;
}

function contentBoundsForView() {
  if (!state.doc?.nodes?.length) return { x: 0, y: 0, w: WORLD_W, h: WORLD_H };
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const node of state.doc.nodes) {
    const b = nodeBounds(node);
    x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y);
    x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h);
  }
  const padX = 90, padY = 120;
  return {
    x: x1 - padX, y: y1 - padY,
    w: Math.max(320, x2 - x1 + padX * 2), h: Math.max(260, y2 - y1 + padY * 2),
  };
}

function zoomAt(worldPoint, nextZoom, viewPoint) {
  const view = state.view;
  const dx = worldPoint.x - view.cx, dy = worldPoint.y - view.cy;
  const cos = Math.cos(view.yaw), sin = Math.sin(view.yaw);
  const rx = dx * cos - dy * sin;
  const ry = dx * sin + dy * cos;
  view.zoom = clamp(nextZoom, 0.45, 3.2);
  const scale = view.scale * view.zoom;
  view.panX = viewPoint.x - W / 2 - rx * scale;
  view.panY = viewPoint.y - H / 2 - ry * view.tilt * scale;
}

/* -------------------------------------------------------------------------
   Piezas SVG del visor 3D
   ------------------------------------------------------------------------- */

function poly(parent, points, attrs = {}) {
  const d = points.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  const node = svgEl("path", { d, ...attrs });
  parent.append(node);
  return node;
}

function nodePoint(node, lx, ly, z) {
  const def = TYPES[node.type];
  const local = rotatePoint(lx, ly, def.w / 2, def.h / 2, node.rot || 0);
  return project(node.x + local.x, node.y + local.y, z);
}

function rectPoly(node, lx, ly, w, h, z, inset = 0) {
  const a = inset, b = inset;
  return [
    nodePoint(node, lx + a, ly + b, z),
    nodePoint(node, lx + w - a, ly + b, z),
    nodePoint(node, lx + w - a, ly + h - b, z),
    nodePoint(node, lx + a, ly + h - b, z),
  ];
}

function footprint(node, z = 0, inset = 0) {
  const def = TYPES[node.type];
  return rectPoly(node, 0, 0, def.w, def.h, z, inset);
}

function flatRect(parent, node, lx, ly, w, h, z, fill, attrs = {}) {
  return poly(parent, rectPoly(node, lx, ly, w, h, z), { fill, stroke: "none", ...attrs });
}

function localBox(parent, node, lx, ly, w, h, z0, z1, topFill, sideFill, stroke = "rgba(0,0,0,.18)") {
  const bottom = rectPoly(node, lx, ly, w, h, z0);
  const top = rectPoly(node, lx, ly, w, h, z1);
  const sides = [];
  for (let i = 0; i < 4; i += 1) {
    const j = (i + 1) % 4;
    const quad = [bottom[i], bottom[j], top[j], top[i]];
    const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4;
    sides.push({ quad, cy, i });
  }
  sides.sort((a, b) => a.cy - b.cy);
  sides.forEach((side, index) => {
    poly(parent, side.quad, {
      fill: shade(sideFill, index * 0.025), stroke, "stroke-width": 0.7, "stroke-linejoin": "round",
    });
  });
  poly(parent, top, { fill: topFill, stroke, "stroke-width": 0.8, "stroke-linejoin": "round" });
  return top;
}

function discPoints(node, cx, cy, radius, z, steps = 22) {
  const points = [];
  for (let i = 0; i < steps; i += 1) {
    const a = (i / steps) * TAU;
    points.push(nodePoint(node, cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, z));
  }
  return points;
}

function disc(parent, node, cx, cy, radius, z, fill, opacity = 1, attrs = {}) {
  return poly(parent, discPoints(node, cx, cy, radius, z), {
    fill, opacity, stroke: "none", ...attrs,
  });
}

function cylinder(parent, node, cx, cy, radius, z0, z1, topFill, sideFill, stroke = "rgba(0,0,0,.22)") {
  const bottom = discPoints(node, cx, cy, radius, z0);
  const top = discPoints(node, cx, cy, radius, z1);
  const leftBottom = bottom.reduce((a, b) => (b.x < a.x ? b : a));
  const rightBottom = bottom.reduce((a, b) => (b.x > a.x ? b : a));
  const leftTop = top.reduce((a, b) => (b.x < a.x ? b : a));
  const rightTop = top.reduce((a, b) => (b.x > a.x ? b : a));
  poly(parent, [leftBottom, leftTop, rightTop, rightBottom], {
    fill: sideFill, stroke, "stroke-width": 0.7,
  });
  poly(parent, bottom, { fill: shade(sideFill, 0.08), stroke, "stroke-width": 0.6 });
  poly(parent, top, { fill: topFill, stroke, "stroke-width": 0.8 });
  return top;
}

function text3d(parent, point, text, options = {}) {
  const el = svgEl("text", {
    x: point.x,
    y: point.y,
    class: options.className || "part-label",
    "text-anchor": options.anchor || "middle",
    "font-size": options.size || 9,
    fill: options.fill || null,
    "pointer-events": "none",
  });
  el.textContent = text;
  parent.append(el);
  return el;
}

/* -------------------------------------------------------------------------
   Dibujo del tablero
   ------------------------------------------------------------------------- */

function renderBoard() {
  if (!dom.wires || !state.doc) return;
  dom.wires.replaceChildren();
  dom.parts.replaceChildren();
  dom.draw.replaceChildren();
  renderGround();
  renderWires();

  const nodes = [...state.doc.nodes].sort((a, b) => {
    const aBoard = TYPES[a.type]?.kind === "board";
    const bBoard = TYPES[b.type]?.kind === "board";
    if (aBoard && !bBoard) return -1;
    if (bBoard && !aBoard) return 1;
    if (aBoard && bBoard) return 0;
    return depthOf(a) - depthOf(b);
  });
  for (const node of nodes) {
    const group = drawNode(node);
    if (group) dom.parts.append(group);
  }

  drawPending();
  dom.svg.classList.toggle("orbit", state.tool === "select" && !state.placing);
  dom.svg.classList.toggle("placing", Boolean(state.placing));
}

function depthOf(node) {
  const def = TYPES[node.type];
  const p = project(node.x + def.w / 2, node.y + def.h / 2, 0);
  return p.y;
}

function renderGround() {
  const view = state.view;
  const corners = [
    project(0, 0, 0), project(WORLD_W, 0, 0),
    project(WORLD_W, WORLD_H, 0), project(0, WORLD_H, 0),
  ];
  poly(dom.ground, corners, { fill: "#f7efe1", stroke: "none", opacity: 0.65 });
  const grid = svgEl("g", { stroke: "#dccab1", "stroke-width": 1, opacity: 0.55, fill: "none" });
  for (let x = 0; x <= WORLD_W; x += 80) {
    const a = project(x, 0, 0), b = project(x, WORLD_H, 0);
    grid.append(svgEl("path", { d: `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}` }));
  }
  for (let y = 0; y <= WORLD_H; y += 80) {
    const a = project(0, y, 0), b = project(WORLD_W, y, 0);
    grid.append(svgEl("path", { d: `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}` }));
  }
  dom.ground.append(grid);
  const border = svgEl("path", {
    d: corners.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ") + "Z",
    fill: "none", stroke: "#d7c3a6", "stroke-width": 1.4, opacity: 0.7,
  });
  dom.ground.append(border);
  if (view.zoom > 1.4) {
    dom.ground.setAttribute("opacity", "0.55");
  } else {
    dom.ground.removeAttribute("opacity");
  }
}

function wireGeometry(aWorld, bWorld) {
  const a = project(aWorld.x, aWorld.y, aWorld.z ?? 4);
  const b = project(bWorld.x, bWorld.y, bWorld.z ?? 4);
  const dx = bWorld.x - aWorld.x, dy = bWorld.y - aWorld.y;
  const dist = hypot(dx, dy);
  const lift = 28 + Math.min(120, dist * 0.2);
  const c1w = { x: aWorld.x + dx * 0.32, y: aWorld.y + dy * 0.32 };
  const c2w = { x: aWorld.x + dx * 0.68, y: aWorld.y + dy * 0.68 };
  const c1 = project(c1w.x, c1w.y, lift);
  const c2 = project(c2w.x, c2w.y, lift);
  return {
    d: `M${a.x.toFixed(1)} ${a.y.toFixed(1)} C${c1.x.toFixed(1)} ${c1.y.toFixed(1)} ${c2.x.toFixed(1)} ${c2.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`,
    a, b,
  };
}

function wireColorOf(item) {
  if (item.color) return item.color;
  const root = state.sim?.terminalNets.get(terminalKey(item.a.node, item.a.pin));
  return (root != null && state.sim?.netColors.get(root)) || "#8c7a64";
}

function renderWires() {
  const byId = new Map(state.doc.nodes.map((node) => [node.id, node]));
  for (const item of state.doc.wires) {
    const aNode = byId.get(item.a.node), bNode = byId.get(item.b.node);
    if (!aNode || !bNode) continue;
    const aPos = pinPosition(aNode, item.a.pin), bPos = pinPosition(bNode, item.b.pin);
    if (!aPos || !bPos) continue;
    const geo = wireGeometry(
      { x: aPos.x, y: aPos.y, z: pinZ(aNode) },
      { x: bPos.x, y: bPos.y, z: pinZ(bNode) },
    );
    const color = wireColorOf(item);
    const selected = state.selectedWire === item.id;
    dom.wires.append(svgEl("path", {
      d: geo.d, fill: "none", stroke: "#3f3428", "stroke-opacity": 0.12,
      "stroke-width": selected ? 8 : 6, "stroke-linecap": "round", transform: "translate(0 4)",
      "pointer-events": "none",
    }));
    dom.wires.append(svgEl("path", {
      d: geo.d, fill: "none", stroke: color,
      "stroke-width": selected ? 4.6 : 3.1,
      "stroke-linecap": "round", "stroke-linejoin": "round",
      "stroke-dasharray": selected ? "8 5" : null,
      class: "wire", "pointer-events": "none",
    }));
    dom.wires.append(svgEl("path", {
      d: geo.d, fill: "none", stroke: "transparent", "stroke-width": 24,
      "data-wire": item.id, class: "wire-hit", style: "cursor:pointer",
    }));
    dom.wires.append(svgEl("circle", { cx: geo.a.x, cy: geo.a.y, r: 3.4, fill: color, "pointer-events": "none" }));
    dom.wires.append(svgEl("circle", { cx: geo.b.x, cy: geo.b.y, r: 3.4, fill: color, "pointer-events": "none" }));
  }
}

function drawPending() {
  if (!state.pending) return;
  const node = state.doc.nodes.find((n) => n.id === state.pending.node);
  if (!node) return;
  const pos = pinPosition(node, state.pending.pin);
  if (!pos) return;
  const p = project(pos.x, pos.y, pinZ(node));
  dom.draw.append(svgEl("circle", {
    cx: p.x, cy: p.y, r: 11, fill: "none", stroke: "#b5652e", "stroke-width": 2.6,
    "pointer-events": "none",
  }));
  dom.draw.append(svgEl("circle", {
    cx: p.x, cy: p.y, r: 5, fill: "#b5652e", "pointer-events": "none",
  }));
  drawTempWire();
}

function drawTempWire() {
  dom.draw.querySelectorAll(".temp-wire").forEach((node) => node.remove());
  if (!state.pending || !state.tempPoint) return;
  const node = state.doc.nodes.find((n) => n.id === state.pending.node);
  const from = node && pinPosition(node, state.pending.pin);
  if (!from) return;
  const geo = wireGeometry(
    { x: from.x, y: from.y, z: pinZ(node) },
    { x: state.tempPoint.x, y: state.tempPoint.y, z: 8 },
  );
  dom.draw.append(svgEl("path", {
    d: geo.d, class: "temp-wire", fill: "none", stroke: state.wireColor,
    "stroke-width": 2.4, "stroke-dasharray": "7 5", "pointer-events": "none",
  }));
}

function drawNode(node) {
  const def = TYPES[node.type];
  if (!def) return null;
  const g = svgEl("g", { class: "svg-part", "data-node": node.id });
  if (state.selected === node.id) g.classList.add("selected");
  if (def.kind === "board") drawBoard(g, node, def);
  else drawPart(g, node, def);
  for (const pin of def.pins) drawPin(g, node, pin);
  return g;
}

function drawBoard(g, node, def) {
  const theme = THEME[node.type] || THEME.esp32;
  const z = 16;
  poly(g, footprint(node, -0.5, -2), {
    fill: "#6b5a45", opacity: 0.16, filter: "url(#soft)", "pointer-events": "none",
  });
  localBox(g, node, 0, 0, def.w, def.h, 0, z, theme.top, theme.side, "rgba(10,18,20,.45)");
  localBox(g, node, 10, 8, def.w - 20, 32, z + 0.2, z + 9, "#1d2a30", "#152026", "rgba(0,0,0,.4)");
  text3d(g, nodePoint(node, def.w / 2, 27, z + 9.4), theme.label, {
    className: "board-label", size: 13,
  });
  text3d(g, nodePoint(node, def.w / 2, 37, z + 9.4), "DEVKIT · 3V3", {
    className: "board-sub", size: 6.5,
  });
  // Módulo metálico y antena.
  localBox(g, node, 24, 54, def.w - 48, 60, z + 0.2, z + 8, "#73848c", "#4c5b62", "rgba(0,0,0,.35)");
  for (let i = 0; i < 4; i += 1) {
    flatRect(g, node, 34 + i * 13, 62 + i * 4, 5, 46, z + 8.4, "#9aa8ae", { opacity: 0.65 });
  }
  text3d(g, nodePoint(node, def.w / 2, def.h / 2 + 16, z + 0.6), "EN H 0 1", {
    size: 6, fill: "#93a8ae", className: "board-sub",
  });
  // Conector USB en el borde inferior.
  localBox(g, node, def.w / 2 - 21, def.h - 18, 42, 18, z, z + 9, "#c6ccd1", "#8d979c", "rgba(0,0,0,.32)");
  // Pequeñas pistas doradas.
  const trace = svgEl("g", { stroke: "#c9a95c", "stroke-width": 1.2, fill: "none", opacity: 0.55 });
  for (const side of [-1, 1]) {
    const x = side < 0 ? 8 : def.w - 8;
    trace.append(svgEl("path", {
      d: `M${nodePoint(node, x, 50, z).x} ${nodePoint(node, x, 50, z).y}L${nodePoint(node, x, def.h - 30, z).x} ${nodePoint(node, x, def.h - 30, z).y}`,
    }));
  }
  g.append(trace);
}

function drawPart(g, node, def) {
  const height = PART_HEIGHT[node.type] || 12;
  const sim = state.sim;
  poly(g, footprint(node, -0.4, -1), {
    fill: "#6b5a45", opacity: 0.15, filter: "url(#soft)", "pointer-events": "none",
  });
  const w = def.w, h = def.h, cx = w / 2, cy = h / 2;

  if (node.type === "led" || node.type === "rgb") {
    const on = Boolean(sim?.leds?.get(node.id)?.on);
    const color = node.type === "rgb" ? "#e5dccb" : (LED_HEX[node.props.color] || LED_HEX.red);
    const radius = Math.min(w, h) / 2 - 2;
    if (on && node.type === "led") {
      disc(g, node, cx, cy, radius * 2.1, 3, color, 0.35, { filter: "url(#glow)" });
    }
    cylinder(g, node, cx, cy, radius, 0, height, on && node.type === "led" ? color : color, shade(color, 0.28));
    if (node.type === "rgb") {
      const colors = ["#e0473a", "#3fae62", "#3f6fd8"];
      colors.forEach((c, i) => {
        const a = -Math.PI / 2 + (i - 1) * 1.4;
        disc(g, node, cx + Math.cos(a) * radius * 0.42, cy + Math.sin(a) * radius * 0.42, radius * 0.24, height + 0.4, c);
      });
    } else {
      disc(g, node, cx - radius * 0.24, cy - radius * 0.2, radius * 0.34, height + 0.4, "#fff", 0.5);
    }
  } else if (node.type === "resistor") {
    localBox(g, node, 0, 0, w, h, 0, height, "#ead9b8", "#c9b48d");
    const bands = ["#b4552d", "#2f6f9f", "#3f7d4e", "#a1781f"];
    bands.forEach((color, i) => {
      flatRect(g, node, 20 + i * 9, 1, 5, h - 2, height + 0.3, color, { opacity: 0.9 });
    });
    text3d(g, nodePoint(node, cx, cy + h / 2 + 10, 0), `${node.props.value} Ω`, { size: 8.5 });
  } else if (node.type === "button") {
    localBox(g, node, 0, 0, w, h, 0, height - 4, "#d4c6b0", "#ae9e85");
    const down = state.pressed.has(node.id);
    cylinder(g, node, cx, cy, 13, height - 4, height + (down ? 1 : 4), down ? "#b5652e" : "#8f7b5d", "#6f5d42");
  } else if (node.type === "buzzer") {
    cylinder(g, node, cx, cy, Math.min(w, h) / 2 - 3, 0, height, "#e3d5bf", "#b8a88e");
    cylinder(g, node, cx, cy, 6, height, height + 1.4, "#4d3f2d", "#3c3123");
  } else if (node.type === "ldr") {
    localBox(g, node, 0, 0, w, h, 0, height, "#efe3c8", "#c9b48d");
    const zig = [];
    for (let i = 0; i <= 8; i += 1) {
      zig.push(nodePoint(node, 8 + i * (w - 16) / 8, cy + (i % 2 ? -h * 0.26 : h * 0.26), height + 0.4));
    }
    g.append(svgEl("path", {
      d: zig.map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join(" "),
      fill: "none", stroke: "#b4552d", "stroke-width": 2, "pointer-events": "none",
    }));
  } else if (node.type === "pir") {
    localBox(g, node, 0, 0, w, h, 0, height - 4, "#ece4d5", "#c9bfae");
    const motion = state.motion.has(node.id);
    disc(g, node, cx, cy - 2, 16, height - 4, motion ? "#f0bd6a" : "#f8f4e9", 1, { stroke: "#8d7f68", "stroke-width": 1.4 });
    disc(g, node, cx, cy - 2, 5, height + 0.2, "#6b5c47");
  } else if (node.type === "servo") {
    localBox(g, node, 0, 0, w, h, 0, height - 6, "#4a7fb5", "#35618d");
    const angle = sim?.servos?.get(node.id)?.angle || 0;
    disc(g, node, cx, cy, 10, height - 6, "#eef2f5", 1, { stroke: "#5d7280", "stroke-width": 1.2 });
    const tip = nodePoint(node, cx + Math.cos((angle - 90) * Math.PI / 180) * 18,
      cy + Math.sin((angle - 90) * Math.PI / 180) * 18, height - 4);
    const center = nodePoint(node, cx, cy, height - 4);
    g.append(svgEl("line", {
      x1: center.x, y1: center.y, x2: tip.x, y2: tip.y,
      stroke: "#e0473a", "stroke-width": 3, "stroke-linecap": "round", "pointer-events": "none",
    }));
  } else if (node.type === "pot") {
    localBox(g, node, 0, 0, w, h, 0, height - 6, "#b7a98f", "#8e816b");
    const value = clamp(Number(state.pot[node.id] ?? node.props.value ?? 50), 0, 100);
    cylinder(g, node, cx, cy, 13, height - 6, height + 2, "#efe4cf", "#b8a88e");
    const angle = (value / 100 * 300 - 150 - 90) * Math.PI / 180;
    const a = nodePoint(node, cx, cy, height + 2.4);
    const b = nodePoint(node, cx + Math.cos(angle) * 10, cy + Math.sin(angle) * 10, height + 2.4);
    g.append(svgEl("line", {
      x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: "#b4552d", "stroke-width": 2.4, "pointer-events": "none",
    }));
  } else if (node.type === "oled") {
    localBox(g, node, 0, 0, w, h, 0, height + 2, "#2f3a42", "#202a30");
    flatRect(g, node, 6, 6, w - 12, h - 20, height + 2.3, "#102a30", { stroke: "#4b6068", "stroke-width": 0.8 });
    const supply = Boolean(sim?.oleds?.get(node.id)?.supply);
    text3d(g, nodePoint(node, cx, h / 2 - 4, height + 2.4), supply ? "OLED ON" : "OLED", {
      size: 9, fill: supply ? "#78e6dc" : "#3f7773",
    });
    text3d(g, nodePoint(node, cx, h / 2 + 8, height + 2.4), "SSD1306 · I2C", {
      size: 5.6, fill: "#8fc8c2",
    });
  } else if (node.type === "diode") {
    localBox(g, node, 0, 0, w, h, 0, height, "#2c2c30", "#1d1d20");
    flatRect(g, node, w - 14, 1, 8, h - 2, height + 0.3, "#d9d4c8");
  } else if (node.type === "capacitor") {
    cylinder(g, node, cx, cy, Math.min(w, h) / 2 - 1, 0, height, "#315f9a", "#264b7b");
    flatRect(g, node, cx - 9, 2, 5, h - 4, height + 0.4, "#d9d4c8", { opacity: 0.85 });
  } else if (node.type === "transistor") {
    localBox(g, node, 6, 4, w - 12, h - 8, 0, height, "#34343a", "#242429");
    disc(g, node, cx, cy, 10, height + 0.3, "#242429", 1, { stroke: "#4a4a52", "stroke-width": 1 });
  } else if (node.type === "relay") {
    localBox(g, node, 0, 0, w, h, 0, height - 4, "#2f5f9e", "#244a7c");
    localBox(g, node, 10, 8, w - 20, h - 16, height - 4, height + 6, "#3f78c0", "#2b5a93");
    flatRect(g, node, 16, 14, w - 32, 8, height + 6.3, "#d9e4ef", { opacity: 0.75 });
  } else if (node.type === "dht") {
    localBox(g, node, 0, 0, w, h, 0, height, "#3f6fa8", "#2f5583");
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 2; col += 1) {
        flatRect(g, node, 8 + col * 18, 8 + row * 18, 14, 14, height + 0.3, "#dce9f4", { opacity: 0.8 });
      }
    }
  } else if (node.type === "ultrasonic") {
    localBox(g, node, 0, 0, w, h, 0, 9, "#2f6f9e", "#245579");
    cylinder(g, node, 24, cy, 13, 9, 16, "#c9d2d7", "#8d979c");
    cylinder(g, node, w - 24, cy, 13, 9, 16, "#c9d2d7", "#8d979c");
    disc(g, node, 24, cy, 8, 16.4, "#5d686e");
    disc(g, node, w - 24, cy, 8, 16.4, "#5d686e");
  } else if (node.type === "gas") {
    localBox(g, node, 0, 0, w, h, 0, height - 4, "#2f5a86", "#244768");
    cylinder(g, node, cx, cy, 17, height - 4, height + 3, "#8a9498", "#6f797d");
    disc(g, node, cx, cy, 10, height + 3.4, "#5f696d");
    for (let i = 0; i < 4; i += 1) {
      flatRect(g, node, cx - 1, cy - 13 + i * 7, 2, 2, height + 3.6, "#c8cdd0");
    }
  } else if (node.type === "soil") {
    localBox(g, node, 0, 0, w, h, 0, height, "#3f6f4f", "#2f553c");
    for (const dx of [-10, 10]) {
      const a = nodePoint(node, cx + dx, h - 4, 1);
      const b = nodePoint(node, cx + dx, h + 18, 1);
      g.append(svgEl("line", {
        x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: "#c3c9cc", "stroke-width": 3, "stroke-linecap": "round",
      }));
    }
  } else if (node.type === "neopixel") {
    localBox(g, node, 0, 0, w, h, 0, height, "#26262a", "#1a1a1d");
    const colors = ["#e0473a", "#e8b83a", "#3fae62", "#3f6fd8", "#b4558e", "#f4f0e6"];
    colors.forEach((color, i) => {
      flatRect(g, node, 8 + i * 15, 12, 10, 14, height + 0.35, color, {
        opacity: Boolean(sim?.leds?.get(node.id)?.on) ? 1 : 0.55,
      });
    });
  } else {
    localBox(g, node, 0, 0, w, h, 0, height, "#f2e8d7", "#c9b48d");
    text3d(g, nodePoint(node, cx, cy, height + 0.4), def.label, { size: 8 });
  }

  if (state.labels) {
    text3d(g, nodePoint(node, cx, h + 11, 0), nodeName(node), { size: 8.5 });
  }
}

function drawPin(g, node, pin) {
  const def = TYPES[node.type];
  const pos = pinPosition(node, pin.id);
  if (!pos) return;
  const z = pinZ(node);
  const p = project(pos.x, pos.y, z);
  const isBoard = def.kind === "board";
  const radius = isBoard ? 3.8 : 3.3;
  const focused = state.pinFocus?.node === node.id && state.pinFocus?.pin === pin.id;
  if (focused) {
    g.append(svgEl("circle", {
      cx: p.x, cy: p.y, r: radius + 5.5, fill: "none", stroke: "#b5652e",
      "stroke-width": 2.2, "pointer-events": "none",
    }));
  }
  const dot = svgEl("circle", {
    cx: p.x, cy: p.y, r: radius + (isBoard ? 1.3 : 1),
    fill: roleColor(pin.role), stroke: "#4b3d2c", "stroke-width": isBoard ? 1 : 0.8,
    class: "pin-dot", "data-node": node.id, "data-pin": pin.id,
  });
  dot.append(svgEl("title", {}, `${nodeName(node)} · ${pin.label}${pin.gpio != null ? ` (GPIO ${pin.gpio})` : ""}`));
  g.append(dot);
  g.append(svgEl("circle", {
    cx: p.x, cy: p.y, r: isBoard ? 7 : 8, fill: "transparent",
    class: "pin-hit", "data-node": node.id, "data-pin": pin.id,
  }));
  if (!state.labels) return;
  let dx = 0, dy = 0;
  if (pin.x <= 1) dx = -9;
  else if (pin.x >= def.w - 1) dx = 9;
  else if (pin.y <= 1) dy = -9;
  else dy = 9;
  if (!dx && !dy) dx = 9;
  const lp = nodePoint(node, pin.x + dx, pin.y + dy, z);
  text3d(g, lp, pin.label, {
    className: "pin-label",
    size: isBoard ? 6.6 : 6.2,
    anchor: lp.x < p.x ? "end" : "start",
  });
}

function drawTempPinHint() {
  dom.draw.querySelectorAll(".temp-pin").forEach((node) => node.remove());
}

/* -------------------------------------------------------------------------
   Interacción con el visor
   ------------------------------------------------------------------------- */

const pointers = new Map();
let gesture = null;
let toastEl = null;
let toastTimer = null;

function nearestPin(event, maxPx = 28) {
  if (!state.doc) return null;
  const rect = dom.svg.getBoundingClientRect();
  const scale = Math.min(rect.width / W, rect.height / H) || 1;
  const ox = rect.width / 2 - (W * scale) / 2;
  const oy = rect.height / 2 - (H * scale) / 2;
  let best = null;
  let bestDistance = maxPx;
  for (const node of state.doc.nodes) {
    const def = TYPES[node.type];
    if (!def) continue;
    for (const pin of def.pins) {
      const pos = pinPosition(node, pin.id);
      if (!pos) continue;
      const p = project(pos.x, pos.y, pinZ(node));
      const sx = rect.left + ox + p.x * scale;
      const sy = rect.top + oy + p.y * scale;
      const d = hypot(sx - event.clientX, sy - event.clientY);
      if (d < bestDistance) {
        bestDistance = d;
        best = { node: node.id, pin: pin.id };
      }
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
  dom.svg.style.cursor = tool === "wire" ? "crosshair" : tool === "delete" ? "not-allowed" : "default";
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
    showPinToast(nodeId, pinId, "Primer pin");
    renderBoard();
    renderPanels({});
    return;
  }
  const first = state.pending;
  state.pending = null;
  if (first.node === nodeId && first.pin === pinId) {
    dom.toolStatus.textContent = "Herramienta: Cablear";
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

function startPinch(event) {
  const pts = [...pointers.values()].slice(0, 2);
  const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
  const dist = Math.max(8, hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
  const viewPoint = toViewBox(mid.x, mid.y);
  gesture = {
    kind: "pinch",
    dist,
    zoom: state.view.zoom,
    world: unproject(viewPoint.x, viewPoint.y),
  };
  state.drag = null;
  event.preventDefault();
}

function updatePinch() {
  const pts = [...pointers.values()].slice(0, 2);
  if (pts.length < 2) return;
  const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
  const dist = Math.max(8, hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
  const next = clamp(gesture.zoom * dist / gesture.dist, 0.45, 3.2);
  zoomAt(gesture.world, next, toViewBox(mid.x, mid.y));
  renderBoard();
}

// Safari/WebView can reject pointer capture for synthetic or already-released
// pointers; it must never abort the drag/orbit handler.
function capturePointer(id) {
  try { dom.svg.setPointerCapture?.(id); } catch { /* ignore */ }
}

dom.svg.addEventListener("pointerdown", (event) => {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pointers.size === 2) {
    startPinch(event);
    return;
  }
  if (pointers.size > 2) return;

  const target = event.target;
  const point = worldFromEvent(event);
  if (state.placing) {
    event.preventDefault();
    placePart(state.placing, point);
    return;
  }

  const pinHit = nearestPin(event, 30);
  if (pinHit) {
    event.preventDefault();
    handlePin(pinHit.node, pinHit.pin);
    return;
  }

  if (state.tool === "delete") {
    const partEl = target.closest?.(".svg-part");
    const wireEl = target.closest?.("[data-wire]");
    if (partEl) removeNode(partEl.dataset.node);
    else if (wireEl) removeWire(wireEl.dataset.wire);
    return;
  }

  const partEl = target.closest?.(".svg-part");
  if (partEl) {
    const id = partEl.dataset.node;
    const node = state.doc.nodes.find((item) => item.id === id);
    selectNode(id);
    if (node && TYPES[node.type].kind !== "board" && state.tool === "select") {
      state.drag = { id, dx: point.x - node.x, dy: point.y - node.y, moved: false };
      gesture = { kind: "drag", startX: event.clientX, startY: event.clientY, moved: 0 };
      capturePointer(event.pointerId);
      event.preventDefault();
    }
    return;
  }

  const wireEl = target.closest?.("[data-wire]");
  if (wireEl) {
    state.selected = null;
    state.selectedWire = wireEl.dataset.wire;
    closePinCard(true);
    renderBoard();
    renderPanels({});
    return;
  }

  state.selected = null;
  state.selectedWire = null;
  state.pending = null;
  closePinCard(true);
  renderBoard();
  renderPanels({});
  gesture = {
    kind: "orbit",
    startX: event.clientX,
    startY: event.clientY,
    yaw: state.view.yaw,
    tilt: state.view.tilt,
    moved: 0,
  };
  capturePointer(event.pointerId);
});

dom.svg.addEventListener("pointermove", (event) => {
  const tracked = pointers.get(event.pointerId);
  if (tracked) {
    tracked.x = event.clientX;
    tracked.y = event.clientY;
  }
  if (pointers.size >= 2 && gesture?.kind === "pinch") {
    event.preventDefault();
    updatePinch();
    return;
  }
  if (gesture?.kind === "orbit") {
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    gesture.moved = Math.max(gesture.moved, hypot(dx, dy));
    state.view.yaw = gesture.yaw + dx * 0.006;
    state.view.tilt = clamp(gesture.tilt - dy * 0.0022, 0.36, 0.92);
    renderBoard();
    return;
  }
  if (gesture?.kind === "drag" && state.drag) {
    const node = state.doc.nodes.find((item) => item.id === state.drag.id);
    if (!node) return;
    const world = worldFromEvent(event);
    const bounds = nodeBounds(node);
    node.x = clamp(Math.round(world.x - state.drag.dx), 0, WORLD_W - bounds.w);
    node.y = clamp(Math.round(world.y - state.drag.dy), 0, WORLD_H - bounds.h);
    gesture.moved = Math.max(gesture.moved, hypot(
      event.clientX - gesture.startX, event.clientY - gesture.startY));
    renderBoard();
    return;
  }
  if (state.pending) {
    state.tempPoint = worldFromEvent(event);
    drawTempWire();
    if (event.pointerType === "mouse") {
      const hit = nearestPin(event, 22);
      if (hit) {
        const target = state.doc.nodes.find((item) => item.id === hit.node);
        const info = target && pinInfo(target, hit.pin);
        if (info) dom.cursorStatus.textContent = `${info.label} · ${info.roleLabel}. ${info.connection}`;
      }
    }
  } else if (event.pointerType === "mouse") {
    const hit = nearestPin(event, 18);
    if (hit) {
      const target = state.doc.nodes.find((item) => item.id === hit.node);
      const info = target && pinInfo(target, hit.pin);
      if (info) dom.cursorStatus.textContent = `${info.label} · ${info.roleLabel}`;
    } else {
      dom.cursorStatus.textContent = "Toca un pin para ver su ayuda";
    }
  }
});

function endPointer(event) {
  pointers.delete(event.pointerId);
  if (gesture?.kind === "pinch") {
    if (pointers.size < 2) gesture = null;
    return;
  }
  if (gesture?.kind === "drag") {
    const moved = gesture.moved > 2;
    state.drag = null;
    gesture = null;
    if (moved) {
      refresh();
      commit();
    } else {
      renderPanels({});
    }
    return;
  }
  if (gesture?.kind === "orbit") {
    if (gesture.moved < 5) {
      state.selected = null;
      state.selectedWire = null;
      state.pending = null;
      closePinCard();
      renderBoard();
      renderPanels({});
    }
    gesture = null;
  }
}

dom.svg.addEventListener("pointerup", endPointer);
dom.svg.addEventListener("pointercancel", endPointer);
dom.svg.addEventListener("pointerleave", (event) => {
  if (event.pointerType === "mouse" && state.pending && state.tempPoint) {
    state.tempPoint = null;
    drawTempWire();
  }
});

dom.svg.addEventListener("wheel", (event) => {
  event.preventDefault();
  const vp = toViewBox(event.clientX, event.clientY);
  const world = unproject(vp.x, vp.y);
  zoomAt(world, state.view.zoom * (event.deltaY < 0 ? 1.12 : 0.9), vp);
  renderBoard();
}, { passive: false });

dom.svg.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    state.pending = null;
    state.placing = null;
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
  dom.svg.classList.remove("placing");
  dom.toolStatus.textContent = "Herramienta: Seleccionar";
  refresh();
  commit();
  if (!state.welcomeOpen) maybeComponentHelp(type);
}

function removeNode(id) {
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

function zoomBy(factor) {
  const viewPoint = { x: W / 2, y: H / 2 };
  const world = unproject(viewPoint.x, viewPoint.y);
  zoomAt(world, state.view.zoom * factor, viewPoint);
  renderBoard();
}

function resetView() {
  fitView();
  renderBoard();
}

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
  const clone = dom.svg.cloneNode(true);
  clone.querySelectorAll(".temp-wire").forEach((node) => node.remove());
  clone.setAttribute("xmlns", SVG_NS);
  clone.setAttribute("width", String(W));
  clone.setAttribute("height", String(H));
  const style = document.createElementNS(SVG_NS, "style");
  style.textContent = `
    text{font-family:Barlow,system-ui,-apple-system,sans-serif}
    .part-label{font:700 9px Barlow,system-ui,sans-serif;fill:#4a3c2d;paint-order:stroke;stroke:#fbf5ea;stroke-width:3px;stroke-linejoin:round}
    .pin-label{font:600 6.5px ui-monospace,monospace;fill:#5c4a33;paint-order:stroke;stroke:#fbf5ea;stroke-width:2.4px;stroke-linejoin:round}
    .board-label{font:800 13px Barlow,system-ui,sans-serif;fill:#f4ede1;letter-spacing:.04em}
    .board-sub{font:600 6.5px ui-monospace,monospace;fill:#9fb0b9;letter-spacing:.12em}
    .temp-wire{display:none}
  `;
  clone.insertBefore(style, clone.firstChild);
  const xml = new XMLSerializer().serializeToString(clone);
  const svgBlob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(svgBlob);
  const image = new Image();
  image.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const context = canvas.getContext("2d");
    context.fillStyle = "#fbf5ea";
    context.fillRect(0, 0, W, H);
    context.drawImage(image, 0, 0, W, H);
    canvas.toBlob((blob) => {
      if (blob) download(blob, `${safeName()}.png`);
      dom.saveStatus.textContent = "Imagen exportada.";
    }, "image/png");
    URL.revokeObjectURL(url);
  };
  image.onerror = () => {
    URL.revokeObjectURL(url);
    dom.saveStatus.textContent = "No se pudo exportar la imagen.";
  };
  image.src = url;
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
      dom.svg.classList.add("placing");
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
    "rotate-left": () => { state.view.yaw -= Math.PI / 12; renderBoard(); },
    "rotate-right": () => { state.view.yaw += Math.PI / 12; renderBoard(); },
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
      dom.svg.classList.remove("placing");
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
