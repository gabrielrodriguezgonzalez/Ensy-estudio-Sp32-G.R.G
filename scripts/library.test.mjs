import test from "node:test";
import assert from "node:assert/strict";
import { createModel, recordsToCSV, LOG_KEY, MAX_RECORDS } from "../site/library/simulations.js";
import { newLessons } from "../site/library/lessons.js";
import { renderLibrarySchematic } from "../site/library/schematics.js";
import { readFileSync } from "node:fs";

function fixture(kind, overrides = {}, storage) {
  const lesson = newLessons.find(lesson => lesson.id === kind);
  const params = { ...Object.fromEntries(lesson.params.map(param => [param.key, param.value])), ...overrides };
  const messages = [], inputs = {}, saved = new Map();
  storage ??= { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  const model = createModel(kind, { params, inputs, storage,
    epoch: Date.UTC(2026, 0, 1), out: message => messages.push(message) });
  return { model, params, inputs, messages, storage };
}

test("climate calibration, shared addresses and stop", () => {
  const { model, params } = fixture("climate", { temperature: 20, offset: -1.5 });
  assert.equal(model.state.temperature, 18.5);
  params.address = "0x77"; params.humidity = 60;
  model.update(1000);
  assert.equal(model.state.address, "0x77");
  assert.equal(model.state.humidity, 60);
  assert.equal(model.state.samples, 2);
  model.stop(); model.update(1000);
  assert.equal(model.state.samples, 2);
});
test("MQTT pauses telemetry and applies retained commands only after reconnect", () => {
  const { model, params } = fixture("mqtt");
  model.update(10);
  assert.equal(model.state.published, 1);
  params.online = false; model.update(1000);
  params.lamp = true; model.update(1000);
  assert.equal(model.state.lamp, false);
  assert.equal(model.state.published, 1);
  params.online = true; model.update(1);
  assert.equal(model.state.phase, "reconnecting");
  model.update(1999); assert.equal(model.state.phase, "reconnecting");
  model.update(1);
  assert.equal(model.state.phase, "connected");
  assert.equal(model.state.lamp, true);
  assert.equal(model.state.received, 2);
});
test("ADC stays within 2.1 V, freezes during sleep and resamples on GPIO/timer wake", () => {
  const { model, params, inputs } = fixture("battery", { voltage: 4.2, sleepSeconds: 5 });
  assert.equal(model.state.adcMv, 2100);
  model.update(1000); assert.equal(model.state.phase, "sleeping");
  params.voltage = 3; model.update(100);
  assert.equal(model.state.adcMv, 2100);
  inputs.wake = true; model.update(1);
  assert.equal(model.state.wakeCause, "GPIO 33");
  assert.equal(model.state.adcMv, 1500);
  model.update(1000); model.update(5000);
  assert.equal(model.state.wakeCause, "timer");
  assert.equal(model.state.cycles, 2);
  assert(Math.abs(model.state.averageMa - 80.1 / 6) < .001);
});
test("virtual CSV persists, exports UTC records and rejects absent-card writes", () => {
  const { model, params, inputs, storage } = fixture("sdlogger");
  model.update(10);
  assert.equal(model.state.records.length, 1);
  assert.match(recordsToCSV(model.state.records), /^timestamp_utc,temperature_c\n2026-01-01T00:00:00.010Z,22.0\n$/);
  params.inserted = false; inputs.record = true; model.update(10);
  assert.equal(model.state.records.length, 1);
  assert.match(model.state.error, /Card absent/);
  params.inserted = true; inputs.record = true; model.update(10);
  assert.equal(model.state.records.length, 2);
  assert.equal(fixture("sdlogger", {}, storage).model.state.records.length, 2);
});
test("quota failures and corrupted files never claim successful writes", () => {
  const storage = { getItem: () => null, setItem: () => { throw new Error("Quota exceeded"); } };
  const { model, messages } = fixture("sdlogger", {}, storage);
  model.update(1);
  assert.equal(model.state.records.length, 0);
  assert.equal(model.state.storageBlocked, true);
  assert(!messages.some(message => message.includes("APPEND")));
  const bad = fixture("sdlogger", {}, { getItem: () => "invalid json", setItem: () => {} });
  assert(bad.model.state.storageBlocked);
  bad.inputs.format = true; bad.model.update(1);
  assert.equal(bad.model.state.storageBlocked, false);
  assert.equal(bad.model.state.records.length, 0);
  bad.model.update(2000);
  assert.equal(bad.model.state.records.length, 1);
});
test("unmounted clear preserves records; mounted clear at a due tick delays the next sample", () => {
  const { model, params, inputs, storage } = fixture("sdlogger");
  model.update(1);
  const saved = storage.getItem(LOG_KEY);
  params.inserted = false; inputs.format = true; model.update(2000);
  assert.equal(model.state.records.length, 1);
  assert.equal(storage.getItem(LOG_KEY), saved);
  assert.match(model.state.error, /not cleared/);
  params.inserted = true; inputs.format = true; model.update(2000);
  assert.equal(model.state.records.length, 0);
  assert.equal(storage.getItem(LOG_KEY), "[]");
  model.update(1999); assert.equal(model.state.records.length, 0);
  model.update(1); assert.equal(model.state.records.length, 1);
});
test("200-record limit is bounded and explicit", () => {
  const records = Array.from({ length: MAX_RECORDS }, () =>
    ({ timestamp: "2026-01-01T00:00:00.000Z", temperature: 22 }));
  const { model, messages } = fixture("sdlogger", {}, {
    getItem: key => key === LOG_KEY ? JSON.stringify(records) : null,
    setItem: () => { throw new Error("Must not append"); },
  });
  model.update(1);
  assert.equal(model.state.records.length, 200);
  assert.match(model.state.error, /limit 200/);
  assert(!messages.some(message => message.includes("APPEND")));
});
test("hallway requires darkness and motion; pulses retrigger a full off-delay", () => {
  const { model, params, inputs, messages } = fixture("hallway", { offDelay: 2, lightLevel: 80 });
  inputs.motion = true; model.update(1);
  assert.equal(model.state.lightOn, false);
  params.lightLevel = 20; model.update(1);
  assert.equal(model.state.lightOn, false, "Darkness alone must not trigger");
  inputs.motion = true; model.update(1);
  assert.equal(model.state.lightOn, true);
  model.update(1500);
  inputs.motion = true; model.update(1);
  assert.equal(model.state.remainingSeconds, 2);
  model.update(1999); assert.equal(model.state.lightOn, true);
  model.update(1); assert.equal(model.state.lightOn, false);
  assert(messages.some(message => message.includes("retrigger")));
  params.motion = true; model.update(1); model.update(4000);
  assert.equal(model.state.lightOn, true, "Held motion keeps the timer alive");
  params.motion = false; model.update(1999); assert.equal(model.state.lightOn, true);
  model.update(1); assert.equal(model.state.lightOn, false);
  inputs.motion = true; model.update(1);
  params.lightLevel = params.darkThreshold; model.update(1);
  assert.equal(model.state.lightOn, false, "Threshold is not darkness; daylight cancels the timer");
  params.lightLevel = 20; inputs.motion = true; model.update(1);
  model.stop(); model.update(1);
  assert.equal(model.state.lightOn, false);
});
test("fan uses inclusive hysteresis boundaries and does not chatter inside the band", () => {
  const { model, params, messages } = fixture("ventilation");
  for (const humidity of [51, 69, 60, 69]) {
    params.humidity = humidity; model.update(1);
    assert.equal(model.state.fanOn, false);
  }
  params.humidity = 70; model.update(1);
  assert.equal(model.state.fanOn, true);
  for (const humidity of [69, 51, 60, 51]) {
    params.humidity = humidity; model.update(1);
    assert.equal(model.state.fanOn, true);
  }
  params.humidity = 50; model.update(1);
  assert.equal(model.state.fanOn, false);
  assert.equal(model.state.switches, 2);
  params.humidity = 90; params.onThreshold = 80; params.offThreshold = 40; model.update(1);
  assert.equal(model.state.fanOn, true);
  params.offThreshold = 80; model.update(1);
  assert.equal(model.state.fanOn, false);
  assert.match(model.state.error, /OFF threshold/);
  assert(messages.some(message => message.includes("ERROR")));
  params.offThreshold = 40; model.update(1);
  assert.equal(model.state.error, null);
  assert.equal(model.state.fanOn, true);
  model.stop(); model.update(1);
  assert.equal(model.state.fanOn, false);
});
test("wetness latches; dry alone cannot clear, and active wet resets are refused", () => {
  const { model, params, inputs, messages } = fixture("leak");
  params.wet = true; inputs.reset = true; model.update(1);
  assert.equal(model.state.latched, true);
  assert.equal(model.state.rejectedResets, 1);
  assert.match(model.state.error, /still wet/);
  inputs.reset = true; assert.equal(model.update(1), true, "Rejected reset must refresh visible feedback");
  assert.equal(model.state.rejectedResets, 2);
  params.wet = false; model.update(1);
  assert.equal(model.state.latched, true);
  assert.equal(model.state.error, null);
  inputs.reset = true; model.update(1);
  assert.equal(model.state.latched, false);
  assert.equal(model.state.resets, 1);
  params.wet = true; model.update(1);
  assert.equal(model.state.latched, true);
  model.stop(); params.wet = false; inputs.reset = true; model.update(1);
  assert.equal(model.state.latched, true, "Stopped controller freezes the latch");
  assert.equal(fixture("leak", { wet: true }).model.state.latched, true);
  assert.equal(fixture("leak", { wet: false }).model.state.latched, false);
  assert(messages.some(message => message.includes("DRY RESET accepted")));
});
test("all supported lesson schematics have safe wiring notes", () => {
  for (const lesson of newLessons) {
    assert(lesson.callouts.every(callout => Number.isFinite(callout.at) &&
      Number.isFinite(callout.leg)), "Native callout routes require explicit attachment and leg");
    const { params } = fixture(lesson.id);
    const schematic = renderLibrarySchematic(lesson, params);
    assert(schematic.svg.includes('role="img"'));
    assert.equal(schematic.notes.length, 2);
    assert(!lesson.code.includes("getLocalTime("), "Local time must not be labelled UTC");
  }
});
test("gas alarm waits for warm-up and releases below the lower threshold", () => {
  const { model, params } = fixture("gas");
  assert.equal(model.state.phase, "warming up");
  model.update(6000);
  params.gas = 500; model.update(1);
  assert.equal(model.state.alarm, true);
  params.gas = 380; model.update(1);
  assert.equal(model.state.alarm, true, "Hysteresis keeps the alarm on near the threshold");
  params.gas = 350; model.update(1);
  assert.equal(model.state.alarm, false);
  assert.equal(model.state.cycles, 2);
  model.stop(); model.update(1);
  assert.equal(model.state.alarm, false);
});
test("watering pump uses hysteresis and stops on the maximum run timer", () => {
  const { model, params } = fixture("soil");
  assert.equal(model.state.pumpOn, true);
  params.moisture = 60; model.update(1);
  assert.equal(model.state.pumpOn, false);
  params.moisture = 20; model.update(1);
  assert.equal(model.state.pumpOn, true);
  model.update(10000);
  assert.equal(model.state.pumpOn, false);
  assert.equal(model.state.blocked, true);
  params.moisture = 60; model.update(1);
  assert.equal(model.state.blocked, false);
  params.moisture = 20; model.update(1);
  assert.equal(model.state.pumpOn, true);
  model.stop(); model.update(1);
  assert.equal(model.state.pumpOn, false);
});
test("NeoPixel pattern renders eight pixels and stop blanks the strip", () => {
  const { model, params } = fixture("neopixel", { brightness: 50 });
  model.update(1);
  assert.equal(model.state.pixels.length, 8);
  assert(model.state.pixels.every(pixel => pixel.length === 3 &&
    pixel.every(value => value >= 0 && value <= 128)));
  params.pattern = "off"; model.update(1);
  assert(model.state.pixels.every(pixel => pixel.every(value => value === 0)));
  model.stop();
  assert(model.state.pixels.every(pixel => pixel.every(value => value === 0)));
});
test("DHT22 derives dew point and heat index from the simulated readings", () => {
  const { model, params } = fixture("dht");
  model.update(1);
  assert.equal(model.state.temperature, 24);
  assert.equal(model.state.humidity, 55);
  assert.equal(model.state.dewPoint, 15);
  params.temperature = 40; params.humidity = 90; model.update(1);
  assert(model.state.heatIndex > 40);
  assert.match(model.state.phase, /humid|hot/);
  model.stop(); model.update(1);
  assert.equal(model.state.temperature, 40);
});
test("motor speed and direction update rpm and current without driving a GPIO", () => {
  const { model, params } = fixture("motor-driver", { speed: 50, direction: "forward" });
  model.update(1);
  assert.equal(model.state.rpm, 1500);
  assert.equal(model.state.current, 1.52);
  params.direction = "reverse"; model.update(1);
  assert.equal(model.state.direction, "reverse");
  assert.equal(model.state.phase, "reverse");
  params.speed = 0; model.update(1);
  assert.equal(model.state.rpm, 0);
  assert.equal(model.state.phase, "coasting");
  model.stop();
  assert.equal(model.state.phase, "stopped");
});

test("library scenes only wire board pins that exist on the ESP32", () => {
  // Pin keys exposed by the 3D stage (kit pin resolver). "5V" is not one of
  // them: the DevKit 5 V input is labelled VIN.
  const valid = new Set([
    "EN", "G36", "G39", "G34", "G35", "G32", "G33", "G25", "G26", "G27",
    "G14", "G12", "G13", "GND2", "VIN", "G23", "G22", "TX", "RX", "G21",
    "G19", "G18", "G5", "G17", "G16", "G4", "G2", "G15", "GND", "3V3",
  ]);
  const source = readFileSync(new URL("../site/library/scenes.js", import.meta.url), "utf8");
  const used = [];
  for (const match of source.matchAll(/connections\("[^"]*",\s*[^,]+,\s*\[(.*?)\]\)/gs)) {
    for (const pin of match[1].matchAll(/\["([^"]+)"/g)) used.push(pin[1]);
  }
  for (const match of source.matchAll(/wire\("[^"]*",\s*"([^"]+)"/g)) used.push(match[1]);
  assert.ok(used.length > 40, "scene wiring was found");
  assert.deepEqual([...new Set(used.filter(pin => !valid.has(pin)))].sort(), []);
});

test("new lesson ids are unique", () => {
  const ids = newLessons.map(lesson => lesson.id);
  assert.equal(new Set(ids).size, ids.length);
  assert(!ids.includes("motor"), "the built-in motor lesson keeps its id");
});
