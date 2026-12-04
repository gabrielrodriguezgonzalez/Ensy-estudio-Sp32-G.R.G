import {
  BOARDS, TYPES, TEMPLATES, newDoc, add, wire, pinPosition, nodeBounds,
  normalizeDoc, simulate, parseResistance,
} from "./builder-model.js";

const $ = (id) => document.getElementById(id);
const SVG_NS = "http://www.w3.org/2000/svg";
const STORAGE_KEY = "ensy-sp32:builder";
const W = 1200, H = 760;
const LED_HEX = { red: "#e0473a", green: "#3fae62", blue: "#3f6fd8", yellow: "#e8b83a", white: "#f4f0e6" };
const ROLE_COLOR = {
  "3v3": "#e05a47", vin: "#d9773f", gnd: "#8d979b", gpio: "#e0b45c",
  adc: "#6aa7d8", reset: "#c9c2b5", other: "#b9b0a3",
};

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

export function nodeName(node) {
  if (!node) return "?";
  const def = TYPES[node.type];
  if (def?.kind === "board") return def.label;
  return String(node.props?.label || def?.label || node.type);
}

export function pinDefinition(node, pinId) {
  return TYPES[node?.type]?.pins.find((pin) => pin.id === pinId) || null;
}

function terminalKey(nodeId, pinId) {
  return `${nodeId}:${pinId}`;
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
};

const dom = {
  svg: $("board"),
  wires: $("wiresLayer"),
  parts: $("partsLayer"),
  draw: $("drawLayer"),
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
};

/* -------------------------------------------------------------------------
   Arranque / persistencia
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
    if (!quiet) {
      dom.saveStatus.textContent = `Guardado en este navegador · ${time()}`;
    } else {
      dom.saveStatus.textContent = `Guardado automático · ${time()}`;
    }
  } catch {
    dom.saveStatus.textContent = "No se pudo guardar: almacenamiento no disponible.";
  }
}

function scheduleSave() {
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => saveLocal(true), 600);
}

function time() {
  return new Date().toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
}

/* -------------------------------------------------------------------------
   Simulación y refresco
   ------------------------------------------------------------------------- */

function refresh() {
  state.sim = simulate(state.doc, {
    gpio: state.doc.gpio || {},
    pressed: state.pressed,
    motion: state.motion,
    light: state.light,
    pot: state.pot,
    power: state.running,
  });
  renderBoard();
  const keepInspector = document.activeElement && dom.inspector.contains(document.activeElement);
  renderPanels({ keepInspector });
  scheduleSave();
}

function runSimulation(showMessage = false) {
  state.running = true;
  state.sim = simulate(state.doc, {
    gpio: state.doc.gpio || {},
    pressed: state.pressed,
    motion: state.motion,
    light: state.light,
    pot: state.pot,
    power: true,
  });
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
   Dibujo del tablero
   ------------------------------------------------------------------------- */

function roleColor(role) {
  return ROLE_COLOR[role] || ROLE_COLOR.other;
}

function wirePath(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const sag = Math.min(54, length * 0.16);
  const cx = mx - (dy / length) * sag;
  const cy = my + (dx / length) * sag;
  return `M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
}

function wireColorOf(item) {
  if (item.color) return item.color;
  const root = state.sim?.terminalNets.get(terminalKey(item.a.node, item.a.pin));
  return (root != null && state.sim?.netColors.get(root)) || "#8c7a64";
}

function renderBoard() {
  dom.wires.replaceChildren();
  dom.parts.replaceChildren();
  dom.draw.replaceChildren();

  const byId = new Map(state.doc.nodes.map((node) => [node.id, node]));

  for (const item of state.doc.wires) {
    const aNode = byId.get(item.a.node), bNode = byId.get(item.b.node);
    if (!aNode || !bNode) continue;
    const a = pinPosition(aNode, item.a.pin), b = pinPosition(bNode, item.b.pin);
    if (!a || !b) continue;
    const d = wirePath(a, b);
    const color = wireColorOf(item);
    const hit = svgEl("path", {
      d, fill: "none", stroke: "transparent", "stroke-width": 16,
      "data-wire": item.id, class: "wire-hit", style: "cursor:pointer",
    });
    const path = svgEl("path", {
      d, fill: "none", stroke: color, "stroke-width": state.selectedWire === item.id ? 4.5 : 3,
      "stroke-linecap": "round", "stroke-linejoin": "round", "data-wire": item.id,
      class: `wire${state.selectedWire === item.id ? " selected" : ""}`,
    });
    dom.wires.append(hit, path);
    dom.wires.append(svgEl("circle", { cx: a.x, cy: a.y, r: 3.4, fill: color, "pointer-events": "none" }));
    dom.wires.append(svgEl("circle", { cx: b.x, cy: b.y, r: 3.4, fill: color, "pointer-events": "none" }));
  }

  for (const node of state.doc.nodes) {
    const group = drawNode(node);
    if (group) dom.parts.append(group);
  }

  if (state.pending) {
    const node = byId.get(state.pending.node);
    const pin = node && pinPosition(node, state.pending.pin);
    if (pin) {
      dom.draw.append(svgEl("circle", {
        cx: pin.x, cy: pin.y, r: 8, fill: "none", stroke: "#b5652e", "stroke-width": 2.5,
      }));
    }
  }
  drawTempWire();
}

function partGroup(node) {
  const def = TYPES[node.type];
  const g = svgEl("g", { class: "svg-part", "data-node": node.id });
  g.setAttribute("transform", `translate(${node.x} ${node.y}) rotate(${node.rot || 0} ${def.w / 2} ${def.h / 2})`);
  if (state.selected === node.id) g.classList.add("selected");
  return g;
}

function pinDot(node, pin) {
  const circle = svgEl("circle", {
    cx: pin.x, cy: pin.y, r: 5.2, class: "pin-dot",
    fill: roleColor(pin.role), stroke: "#5c4a33", "stroke-width": 1.3,
    "data-node": node.id, "data-pin": pin.id,
  });
  circle.append(svgEl("title", {}, `${nodeName(node)} · ${pin.label}${pin.gpio != null ? ` (GPIO ${pin.gpio})` : ""}`));
  return circle;
}

function pinLabelText(node, pin) {
  const left = pin.side === "left" || pin.x <= 1;
  return svgEl("text", {
    x: left ? 13 : TYPES[node.type].w - 13,
    y: pin.y + 3.4,
    "text-anchor": left ? "start" : "end",
    class: "pin-label",
  }, pin.label);
}

function drawNode(node) {
  const def = TYPES[node.type];
  if (!def) return null;
  const g = partGroup(node);
  const sim = state.sim;

  if (def.kind === "board") {
    g.append(svgEl("rect", {
      x: 0, y: 0, width: def.w, height: def.h, rx: 12,
      fill: "#33414a", stroke: "#1e2a31", "stroke-width": 2.5, class: "part-body",
    }));
    g.append(svgEl("rect", {
      x: 10, y: 9, width: def.w - 20, height: 34, rx: 7,
      fill: "#26323a", stroke: "#4a5a63", "stroke-width": 1,
    }));
    g.append(svgEl("text", {
      x: def.w / 2, y: 24, "text-anchor": "middle",
      style: "font:800 15px Barlow,system-ui,sans-serif;fill:#f4ede1;letter-spacing:.05em",
    }, node.type === "esp8266" ? "NodeMCU" : node.type === "esp32s3" ? "ESP32-S3" : "ESP32"));
    g.append(svgEl("text", {
      x: def.w / 2, y: 36, "text-anchor": "middle",
      style: "font:600 8px ui-monospace,monospace;fill:#9fb0b9;letter-spacing:.14em",
    }, "DEVKIT · 3V3"));
    g.append(svgEl("rect", {
      x: 20, y: 44, width: def.w - 40, height: def.h - 54, rx: 5,
      fill: "#3c4a53", stroke: "#4f6069", "stroke-width": 1,
    }));
    g.append(svgEl("text", {
      x: def.w / 2, y: def.h / 2 + 4, "text-anchor": "middle",
      style: "font:700 10px ui-monospace,monospace;fill:#7f929c;letter-spacing:.2em",
    }, "EN H 0 1"));
    for (const pin of def.pins) {
      g.append(pinLabelText(node, pin));
      g.append(pinDot(node, pin));
    }
    return g;
  }

  const w = def.w, h = def.h;
  const ledOn = sim?.leds?.get(node.id)?.on;
  const color = LED_HEX[node.props.color] || LED_HEX.red;

  if (node.type === "led") {
    if (ledOn) {
      g.append(svgEl("circle", {
        cx: 32, cy: 25, r: 27, fill: color, opacity: 0.28, filter: "url(#glow)", "pointer-events": "none",
      }));
    }
    g.append(svgEl("line", { x1: 0, y1: 25, x2: 14, y2: 25, stroke: "#8a7358", "stroke-width": 2 }));
    g.append(svgEl("line", { x1: 50, y1: 25, x2: w, y2: 25, stroke: "#8a7358", "stroke-width": 2 }));
    g.append(svgEl("circle", {
      cx: 32, cy: 25, r: 18, fill: ledOn ? color : "#e8ded0",
      stroke: ledOn ? color : "#8a7358", "stroke-width": 2, "fill-opacity": ledOn ? 0.95 : 1,
      class: "part-body", filter: ledOn ? "url(#glow)" : null,
    }));
    g.append(svgEl("circle", { cx: 26, cy: 19, r: 5, fill: "#fff", opacity: 0.5, "pointer-events": "none" }));
    g.append(svgEl("text", { x: 32, y: 49, "text-anchor": "middle" }, node.props.label || "LED"));
  } else if (node.type === "resistor") {
    g.append(svgEl("line", { x1: 0, y1: 15, x2: 18, y2: 15, stroke: "#8a7358", "stroke-width": 2.4 }));
    g.append(svgEl("line", { x1: 68, y1: 15, x2: w, y2: 15, stroke: "#8a7358", "stroke-width": 2.4 }));
    g.append(svgEl("rect", {
      x: 18, y: 6, width: 50, height: 18, rx: 3, fill: "#eadfc8", stroke: "#8a7358",
      "stroke-width": 2, class: "part-body",
    }));
    for (const [x, c] of [[25, "#b4552d"], [32, "#2f6f9f"], [39, "#3f7d4e"], [46, "#a1781f"]]) {
      g.append(svgEl("rect", { x, y: 7, width: 4, height: 16, fill: c, opacity: 0.8 }));
    }
    g.append(svgEl("text", { x: 43, y: 30, "text-anchor": "middle" }, `${node.props.value} Ω`));
  } else if (node.type === "button") {
    const down = state.pressed.has(node.id);
    g.append(svgEl("rect", {
      x: 5, y: 7, width: w - 10, height: h - 14, rx: 8,
      fill: "#d9cbb4", stroke: "#7a6444", "stroke-width": 2, class: "part-body",
    }));
    g.append(svgEl("circle", {
      cx: 33, cy: down ? 28 : 25, r: 11,
      fill: down ? "#b5652e" : "#9a8464", stroke: "#5c4a33", "stroke-width": 1.6,
    }));
    g.append(svgEl("text", { x: 33, y: h - 4, "text-anchor": "middle" }, node.props.label || "Pulsador"));
  } else if (node.type === "buzzer") {
    const on = sim?.buzzers?.get(node.id)?.on;
    g.append(svgEl("circle", {
      cx: 29, cy: 27, r: 20, fill: on ? "#f3cf8a" : "#e4d7c4",
      stroke: "#7a6444", "stroke-width": 2, class: "part-body",
    }));
    g.append(svgEl("circle", { cx: 29, cy: 27, r: 8, fill: "#5c4a33", opacity: 0.75 }));
    for (const r of [13, 17]) {
      g.append(svgEl("path", {
        d: `M${29 - r} 27a${r} ${r} 0 0 1 ${r * 2} 0`, fill: "none",
        stroke: "#7a6444", "stroke-width": 1.4, opacity: 0.6, "pointer-events": "none",
      }));
    }
    g.append(svgEl("text", { x: 29, y: h - 2, "text-anchor": "middle" }, node.props.label || "Zumbador"));
  } else if (node.type === "ldr") {
    g.append(svgEl("circle", {
      cx: 29, cy: 25, r: 18, fill: "#efe3c8", stroke: "#8a7358",
      "stroke-width": 2, class: "part-body",
    }));
    g.append(svgEl("path", {
      d: "M19 32l5-14 5 14 5-14 5 14", fill: "none", stroke: "#b4552d", "stroke-width": 2,
      "pointer-events": "none",
    }));
    for (const dx of [0, 5]) {
      g.append(svgEl("path", {
        d: `M${43 + dx} ${8 + dx}l7-6M${46 + dx} ${13 + dx}l7-6`, stroke: "#d9a441",
        "stroke-width": 1.6, "stroke-linecap": "round", "pointer-events": "none",
      }));
    }
    g.append(svgEl("text", { x: 29, y: h - 2, "text-anchor": "middle" }, node.props.label || "LDR"));
  } else if (node.type === "pir") {
    const motion = state.motion.has(node.id);
    g.append(svgEl("rect", {
      x: 6, y: 6, width: w - 12, height: h - 20, rx: 9,
      fill: "#e7dcc8", stroke: "#7a6444", "stroke-width": 2, class: "part-body",
    }));
    g.append(svgEl("circle", {
      cx: 39, cy: 30, r: 16, fill: motion ? "#e8a24a" : "#f6f0e4", stroke: "#7a6444", "stroke-width": 1.5,
    }));
    g.append(svgEl("circle", { cx: 39, cy: 30, r: 4, fill: "#5c4a33" }));
    g.append(svgEl("text", { x: 39, y: h - 3, "text-anchor": "middle" }, node.props.label || "PIR"));
  } else if (node.type === "servo") {
    const angle = sim?.servos?.get(node.id)?.angle || 0;
    g.append(svgEl("rect", {
      x: 6, y: 8, width: w - 12, height: h - 20, rx: 7,
      fill: "#c6d6df", stroke: "#4f6069", "stroke-width": 2, class: "part-body",
    }));
    g.append(svgEl("circle", { cx: 43, cy: 33, r: 13, fill: "#e9eef1", stroke: "#4f6069", "stroke-width": 1.5 }));
    g.append(svgEl("line", {
      x1: 43, y1: 33, x2: 43 + Math.cos((angle - 90) * Math.PI / 180) * 16,
      y2: 33 + Math.sin((angle - 90) * Math.PI / 180) * 16,
      stroke: "#e0473a", "stroke-width": 3, "stroke-linecap": "round",
    }));
    g.append(svgEl("text", { x: 43, y: h - 3, "text-anchor": "middle" }, node.props.label || "Servo"));
  } else if (node.type === "pot") {
    const value = clamp(Number(state.pot[node.id] ?? node.props.value ?? 50), 0, 100);
    g.append(svgEl("rect", {
      x: 8, y: 10, width: w - 16, height: h - 20, rx: 7,
      fill: "#e2d5be", stroke: "#7a6444", "stroke-width": 2, class: "part-body",
    }));
    g.append(svgEl("circle", { cx: 33, cy: 42, r: 14, fill: "#f5ecda", stroke: "#7a6444", "stroke-width": 1.6 }));
    g.append(svgEl("line", {
      x1: 33, y1: 42, x2: 33 + Math.cos((value / 100 * 300 - 150 - 90) * Math.PI / 180) * 11,
      y2: 42 + Math.sin((value / 100 * 300 - 150 - 90) * Math.PI / 180) * 11,
      stroke: "#b4552d", "stroke-width": 2.5, "stroke-linecap": "round",
    }));
    g.append(svgEl("text", { x: 33, y: h - 3, "text-anchor": "middle" }, `${Math.round(value)}%`));
  } else if (node.type === "oled") {
    g.append(svgEl("rect", {
      x: 3, y: 3, width: w - 6, height: h - 6, rx: 6,
      fill: "#2f3a42", stroke: "#1e2a31", "stroke-width": 2, class: "part-body",
    }));
    g.append(svgEl("rect", { x: 9, y: 9, width: w - 18, height: 54, rx: 2, fill: "#12262c" }));
    g.append(svgEl("text", {
      x: w / 2, y: 31, "text-anchor": "middle",
      style: "font:700 11px ui-monospace,monospace;fill:#65d9d1",
    }, "OLED"));
    g.append(svgEl("text", {
      x: w / 2, y: 46, "text-anchor": "middle",
      style: "font:600 8px ui-monospace,monospace;fill:#8fc8c2",
    }, "SSD1306 · I2C"));
    g.append(svgEl("text", { x: w / 2, y: h - 4, "text-anchor": "middle" }, "OLED"));
  } else {
    g.append(svgEl("rect", {
      x: 2, y: 2, width: w - 4, height: h - 12, rx: 6,
      fill: "#f2e8d7", stroke: "#7a6444", "stroke-width": 1.6, class: "part-body",
    }));
    g.append(svgEl("text", { x: w / 2, y: h / 2, "text-anchor": "middle" }, def.label));
  }

  for (const pin of def.pins) g.append(pinDot(node, pin));
  return g;
}

function drawTempWire() {
  dom.draw.querySelectorAll(".temp-wire").forEach((node) => node.remove());
  if (!state.pending || !state.tempPoint) return;
  const node = state.doc.nodes.find((n) => n.id === state.pending.node);
  const from = node && pinPosition(node, state.pending.pin);
  if (!from) return;
  dom.draw.append(svgEl("path", {
    d: wirePath(from, state.tempPoint), class: "temp-wire",
    fill: "none", stroke: state.wireColor, "stroke-width": 2.4, "stroke-dasharray": "7 5",
    "pointer-events": "none",
  }));
}

/* -------------------------------------------------------------------------
   Puntero
   ------------------------------------------------------------------------- */

function pointFromEvent(event) {
  const point = dom.svg.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;
  const ctm = dom.svg.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };
  const local = point.matrixTransform(ctm.inverse());
  return { x: clamp(local.x, 0, W), y: clamp(local.y, 0, H) };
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
  for (const button of document.querySelectorAll("[data-tool]")) {
    button.classList.toggle("active", button.dataset.tool === tool);
  }
  const names = { select: "Seleccionar", wire: "Cablear", delete: "Borrar" };
  dom.toolStatus.textContent = `Herramienta: ${names[tool]}`;
  dom.svg.style.cursor = tool === "wire" ? "crosshair" : tool === "delete" ? "not-allowed" : "default";
  renderBoard();
}

function handlePin(nodeId, pinId) {
  if (state.tool === "delete") {
    removeNode(nodeId);
    return;
  }
  if (!state.pending) {
    state.pending = { node: nodeId, pin: pinId };
    state.selected = nodeId;
    state.selectedWire = null;
    dom.toolStatus.textContent = "Cablear: toca el segundo pin (Esc cancela)";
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
    dom.toolStatus.textContent = "Cable creado";
  } else {
    dom.toolStatus.textContent = "Ese cable ya existe";
  }
  refresh();
}

dom.svg.addEventListener("pointerdown", (event) => {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  const point = pointFromEvent(event);
  const target = event.target;

  if (state.placing) {
    event.preventDefault();
    placePart(state.placing, point);
    return;
  }

  const pinEl = target.closest?.("[data-pin]");
  if (pinEl) {
    event.preventDefault();
    handlePin(pinEl.dataset.node, pinEl.dataset.pin);
    return;
  }

  const wireEl = target.closest?.("[data-wire]");
  const partEl = target.closest?.(".svg-part");

  if (state.tool === "delete") {
    if (partEl) removeNode(partEl.dataset.node);
    else if (wireEl) removeWire(wireEl.dataset.wire);
    return;
  }

  if (partEl) {
    const id = partEl.dataset.node;
    selectNode(id);
    const node = state.doc.nodes.find((n) => n.id === id);
    if (node && TYPES[node.type].kind !== "board") {
      state.drag = { id, dx: point.x - node.x, dy: point.y - node.y };
      dom.svg.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    }
    return;
  }

  if (wireEl) {
    state.selected = null;
    state.selectedWire = wireEl.dataset.wire;
    renderBoard();
    renderPanels({});
    return;
  }

  state.selected = null;
  state.selectedWire = null;
  state.pending = null;
  renderBoard();
  renderPanels({});
});

dom.svg.addEventListener("pointermove", (event) => {
  const point = pointFromEvent(event);
  dom.cursorStatus.textContent = `x: ${Math.round(point.x)} · y: ${Math.round(point.y)}`;

  if (state.drag) {
    const node = state.doc.nodes.find((n) => n.id === state.drag.id);
    if (!node) return;
    const bounds = nodeBounds(node);
    node.x = clamp(Math.round(point.x - state.drag.dx), 0, W - bounds.w);
    node.y = clamp(Math.round(point.y - state.drag.dy), 0, H - bounds.h);
    renderBoard();
    return;
  }

  if (state.pending) {
    state.tempPoint = point;
    drawTempWire();
  }
});

function endPointer() {
  if (!state.drag) return;
  state.drag = null;
  scheduleSave();
  renderPanels({});
}
dom.svg.addEventListener("pointerup", endPointer);
dom.svg.addEventListener("pointercancel", endPointer);

dom.svg.addEventListener("pointerleave", () => {
  if (state.pending && state.tempPoint) {
    state.tempPoint = null;
    drawTempWire();
  }
});

dom.svg.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    state.pending = null;
    state.placing = null;
    dom.svg.classList.remove("placing");
    dom.toolStatus.textContent = "Herramienta: Seleccionar";
    renderBoard();
  }
});
dom.svg.setAttribute("tabindex", "0");

/* -------------------------------------------------------------------------
   Acciones sobre el documento
   ------------------------------------------------------------------------- */

function placePart(type, point) {
  const def = TYPES[type];
  if (!def || def.kind !== "part") return;
  const x = clamp(point.x - def.w / 2, 0, W - def.w);
  const y = clamp(point.y - def.h / 2, 0, H - def.h);
  const node = add(state.doc, type, x, y);
  state.placing = null;
  state.selected = node.id;
  state.selectedWire = null;
  dom.svg.classList.remove("placing");
  dom.toolStatus.textContent = "Herramienta: Seleccionar";
  refresh();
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
  refresh();
}

function removeWire(id) {
  state.doc.wires = state.doc.wires.filter((item) => item.id !== id);
  if (state.selectedWire === id) state.selectedWire = null;
  refresh();
}

function duplicateSelected() {
  const node = state.doc.nodes.find((n) => n.id === state.selected);
  if (!node || TYPES[node.type].kind === "board") return;
  const copy = add(state.doc, node.type, node.x + 30, node.y + 30,
    JSON.parse(JSON.stringify(node.props || {})));
  copy.rot = node.rot || 0;
  state.selected = copy.id;
  refresh();
}

function rotateSelected() {
  const node = state.doc.nodes.find((n) => n.id === state.selected);
  if (!node) return;
  if (TYPES[node.type].kind === "board") {
    dom.saveStatus.textContent = "La placa no se puede rotar.";
    return;
  }
  node.rot = ((Number(node.rot) || 0) + 90) % 360;
  refresh();
}

function clearBoard() {
  if (!state.doc.nodes.length && !state.doc.wires.length) return;
  if (!window.confirm("¿Vaciar el tablero? Se perderán los componentes y cables actuales.")) return;
  state.doc = newDoc(state.doc.name, state.doc.board);
  add(state.doc, state.doc.board, 60, 110, {}, "b1");
  state.selected = null;
  state.selectedWire = null;
  state.pending = null;
  state.pressed.clear();
  state.motion.clear();
  state.light = {};
  state.pot = {};
  refresh();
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
  refresh();
}

/* -------------------------------------------------------------------------
   Paneles
   ------------------------------------------------------------------------- */

function boardDescription(id) {
  if (id === "esp32s3") {
    return "ESP32-S3 DevKitC-1 · 20 pines por lado · Wi-Fi + BLE 5 · ADC de 12 bits · USB OTG.";
  }
  if (id === "esp8266") {
    return "ESP8266 NodeMCU · Wi-Fi · ADC A0 de 0–1 V y 10 bits · 3,3 V en todos los GPIO.";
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
    if (pin.role === "gpio" && state.doc.gpio?.[key] === true) chip.classList.add("high");
    chip.textContent = pin.label;
    chip.title = pin.gpio != null
      ? `${pin.label} · GPIO ${pin.gpio}${used.has(key) ? " · conectado" : ""}`
      : `${pin.label} · ${pin.role}${used.has(key) ? " · conectado" : ""}`;
    chip.addEventListener("click", () => {
      if (pin.role !== "gpio") {
        dom.pinHelp.textContent = `${pin.label} es ${pin.role === "gnd" ? "GND" : pin.role === "3v3" ? "alimentación de 3,3 V" : pin.role}. No se conmuta como GPIO.`;
        return;
      }
      const current = state.doc.gpio?.[key];
      state.doc.gpio[key] = current === true ? false : true;
      dom.pinHelp.textContent = `${pin.label}: ${state.doc.gpio[key] ? "HIGH (3,3 V)" : "LOW (0 V)"}.`;
      refresh();
    });
    dom.pinout.append(chip);
  }
  dom.pinHelp.textContent = "Toca un GPIO para ponerlo en HIGH o LOW.";
}

function usedGpio(terminal) {
  return state.doc.wires.some((item) =>
    terminalKey(item.a.node, item.a.pin) === terminal || terminalKey(item.b.node, item.b.pin) === terminal);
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
    dom.inspector.innerHTML = "Selecciona un componente para ver sus pines y ajustar sus valores.";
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
    return `<div class="insp-pin"><span class="dot ${connected ? "on" : ""}"></span><b>${esc(pin.label)}</b>
      <small>${esc(pin.role)}${pin.gpio != null ? ` · GPIO ${pin.gpio}` : ""}</small>
      <em>${connected ? "conectado" : "libre"}</em></div>`;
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
  if (node.type === "led") output = sim?.leds.get(node.id)?.on ? "Encendido" : "Apagado";
  if (node.type === "buzzer") output = sim?.buzzers.get(node.id)?.on ? "Sonando" : "En silencio";
  if (node.type === "servo") output = sim?.servos.get(node.id)?.supply ? "Alimentado" : "Sin alimentación";
  if (node.type === "oled") output = sim?.oleds.get(node.id)?.supply ? "Alimentado" : "Sin alimentación";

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
    </div>`;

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
      state.sim = simulate(state.doc, {
        gpio: state.doc.gpio || {}, pressed: state.pressed, motion: state.motion,
        light: state.light, pot: state.pot, power: state.running,
      });
      renderBoard();
      renderCheck();
      if (kind === "light" || kind === "pot") {
        const field = input.closest(".insp-field");
        if (field) field.firstChild.textContent = `${kind === "light" ? "Luz simulada" : "Giro"}: ${input.value}%`;
      }
    });
  });

  dom.inspector.querySelectorAll("[data-prop]").forEach((input) => {
    input.addEventListener("input", () => {
      const key = input.dataset.prop;
      if (key === "value") node.props.value = input.value.slice(0, 8) || "330";
      if (key === "label") node.props.label = input.value.slice(0, 40);
      if (key === "color") node.props.color = input.value;
      state.sim = simulate(state.doc, {
        gpio: state.doc.gpio || {}, pressed: state.pressed, motion: state.motion,
        light: state.light, pot: state.pot, power: state.running,
      });
      renderBoard();
      renderCheck();
      renderNetlist();
      scheduleSave();
    });
  });

  dom.inspector.querySelectorAll("[data-action]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.action === "duplicate") duplicateSelected();
      if (button.dataset.action === "rotate") rotateSelected();
      if (button.dataset.action === "delete") removeNode(node.id);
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
    text.textContent = `${nodeName(aNode)} · ${item.a.pin} → ${nodeName(bNode)} · ${item.b.pin}`;
    text.addEventListener("click", () => {
      state.selected = null;
      state.selectedWire = item.id;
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
    refresh();
    dom.saveStatus.textContent = `Circuito importado: ${doc.nodes.length} componentes.`;
  } catch (error) {
    dom.saveStatus.textContent = `No se pudo importar: ${error.message}`;
  } finally {
    dom.importFile.value = "";
  }
}

function exportPng() {
  const clone = dom.svg.cloneNode(true);
  clone.setAttribute("xmlns", SVG_NS);
  clone.setAttribute("width", String(W));
  clone.setAttribute("height", String(H));
  const style = document.createElementNS(SVG_NS, "style");
  style.textContent = `
    .svg-part text{font:600 11px Barlow,system-ui,sans-serif;fill:#3f3428;pointer-events:none}
    .svg-part .pin-label{font:600 8px ui-monospace,monospace;fill:#7a6c5c}
    .svg-part .term{font:700 9px ui-monospace,monospace;fill:#7a5b2e}
    .pin-dot{stroke:#5c4a33;stroke-width:1.3}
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
   Controles fijos
   ------------------------------------------------------------------------- */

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
    small.textContent = type === "led" ? "5 mm" : type === "resistor" ? "330 Ω" :
      type === "button" ? "NA" : type === "buzzer" ? "5 V" : type === "ldr" ? "LDR" :
      type === "pir" ? "HC-SR501" : type === "servo" ? "SG90" : type === "pot" ? "10 kΩ" : "I2C";
    button.append(strong, small);
    button.addEventListener("click", () => {
      state.placing = type;
      state.pending = null;
      dom.svg.classList.add("placing");
      dom.toolStatus.textContent = `Colocar ${def.label}: toca el tablero`;
      for (const other of dom.palette.querySelectorAll(".part-btn")) {
        other.classList.toggle("active", other === button);
      }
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

function loadTemplate() {
  const id = dom.templates.value;
  const template = TEMPLATES.find((item) => item.id === id);
  if (!template) {
    dom.saveStatus.textContent = "Elige una plantilla de la lista.";
    return;
  }
  if ((state.doc.nodes.length > 1 || state.doc.wires.length) &&
    !window.confirm(`¿Cargar "${template.name}"? Se reemplazará el tablero actual.`)) return;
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
  refresh();
  dom.saveStatus.textContent = `Plantilla cargada: ${template.name}. ${template.description}`;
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
    refresh();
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
    if (event.key === "Escape") {
      state.pending = null;
      state.placing = null;
      dom.svg.classList.remove("placing");
      renderBoard();
    }
    if ((event.key === "Delete" || event.key === "Backspace") && state.selected) {
      event.preventDefault();
      removeNode(state.selected);
    }
  });
  $("open-circuit-builder")?.addEventListener("click", () => { location.href = "./builder.html"; });
}

/* -------------------------------------------------------------------------
   Inicio
   ------------------------------------------------------------------------- */

function init() {
  buildPalette();
  buildTemplates();
  bindControls();
  state.doc = loadLocal() || freshDoc();
  state.doc.gpio = state.doc.gpio || {};
  dom.svg.classList.remove("placing");
  setTool("select");
  refresh();
  dom.saveStatus.textContent = "Se guarda en este navegador.";
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }
}

init();
