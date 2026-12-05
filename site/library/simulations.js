export const LOG_KEY = "learn-esp32:library:sd-records";
export const MAX_RECORDS = 200;

export function createModel(kind, {
  params, out, storage, epoch = Date.now(), onDisplay = () => {}, inputs = {},
}) {
  const state = { kind, simulated: true, phase: "running" };
  let elapsed = 0;
  let next = 0;
  let stopped = false;
  const emit = message => out(`SIM: ${message}`);
  const display = lines => onDisplay(lines);
  const failure = message => { state.error = message; emit(`ERROR: ${message}`); };
  emit("Educational model only; no firmware, network or physical storage connection.");

  if (kind === "climate") {
    const sample = () => {
      state.temperature = Number(params.temperature) + Number(params.offset);
      state.humidity = Number(params.humidity);
      state.pressure = Number(params.pressure);
      state.address = params.address;
      state.samples = (state.samples ?? 0) + 1;
      display(["BME280 + OLED", `${state.temperature.toFixed(1)} C`,
        `${state.humidity.toFixed(0)} % RH`, `${state.pressure.toFixed(1)} hPa`]);
      emit(`I2C ${state.address} / OLED 0x3C | ${state.temperature.toFixed(1)} C, ${state.humidity.toFixed(0)} % RH, ${state.pressure.toFixed(1)} hPa`);
    };
    sample();
    next = 1000;
    return model(dt => {
      if (elapsed >= next) { next = elapsed + 1000; sample(); return true; }
      return false;
    });
  }

  if (kind === "mqtt") {
    Object.assign(state, { phase: params.online ? "connected" : "offline",
      published: 0, received: 0, lamp: false, temperature: null, topics: [] });
    let reconnectAt = null;
    let command = null;
    const connect = () => {
      state.phase = "connected";
      command = null;
      state.topics = ["esp32/climate/temperature", "esp32/lamp/set", "esp32/status",
        "homeassistant/sensor/learn_esp32/config"];
      emit("CONNECTED: simulated broker; subscribe esp32/lamp/set");
      emit("PUBLISH esp32/status: online (retained)");
      emit("DISCOVERY: homeassistant/sensor/learn_esp32/config");
    };
    if (params.online) connect();
    return model(() => {
      let changed = false;
      if (!params.online) {
        if (state.phase !== "offline") emit("DISCONNECTED: telemetry paused; dashboard retains its command");
        changed = state.phase !== "offline";
        state.phase = "offline";
        reconnectAt = null;
      } else if (state.phase === "offline") {
        state.phase = "reconnecting";
        reconnectAt = elapsed + 2000;
        emit("RECONNECT: waiting 2 seconds");
        changed = true;
      } else if (state.phase === "reconnecting" && elapsed >= reconnectAt) {
        connect();
        changed = true;
      }
      if (state.phase === "connected") {
        if (command !== params.lamp) {
          command = Boolean(params.lamp);
          state.lamp = command;
          state.received++;
          emit(`RECEIVE esp32/lamp/set: ${command ? "ON" : "OFF"} (retained)`);
          changed = true;
        }
        if (elapsed >= next) {
          next = elapsed + 1000;
          state.temperature = Number(params.temperature);
          state.published++;
          emit(`PUBLISH esp32/climate/temperature: ${state.temperature.toFixed(1)}`);
          changed = true;
        }
      }
      display(["MQTT DEMO", state.phase.toUpperCase(),
        `${state.temperature ?? "--"} C`, `Lamp: ${state.lamp ? "ON" : "OFF"}`]);
      return changed;
    });
  }

  if (kind === "battery") {
    Object.assign(state, { phase: "awake", wakeCause: "power-on", cycles: 0 });
    let deadline = 1000;
    const measure = () => {
      if (state.phase === "awake") {
        state.voltage = Number(params.voltage);
        state.adcMv = Math.round(state.voltage * 500);
      }
      state.dividerUa = state.voltage / 94000 * 1e6;
      state.averageMa = (80 + .02 * Number(params.sleepSeconds)) /
        (1 + Number(params.sleepSeconds));
      display(["BATTERY DEMO", `${state.voltage.toFixed(2)} V`,
        `${state.adcMv} mV ADC`, state.phase.toUpperCase()]);
    };
    const wake = cause => {
      state.phase = "awake";
      state.wakeCause = cause;
      state.cycles++;
      deadline = elapsed + 1000;
      emit(`WAKE: ${cause}; setup restarts`);
    };
    measure();
    emit(`ADC ${state.adcMv} mV -> battery ${state.voltage.toFixed(2)} V; USB powers DevKit`);
    return model(() => {
      let changed = false;
      if (inputs.wake) {
        inputs.wake = false;
        if (state.phase === "sleeping") { wake("GPIO 33"); changed = true; }
      }
      if (elapsed >= deadline) {
        if (state.phase === "awake") {
          state.phase = "sleeping";
          deadline = elapsed + Number(params.sleepSeconds) * 1000;
          emit(`DEEP SLEEP: timer ${params.sleepSeconds} s; GPIO 33 can wake early`);
        } else wake("timer");
        changed = true;
      }
      const old = state.voltage;
      measure();
      if (old !== state.voltage && state.phase === "awake") {
        emit(`ADC ${state.adcMv} mV -> battery ${state.voltage.toFixed(2)} V`);
        changed = true;
      }
      return changed;
    });
  }

  if (kind === "sdlogger") {
    Object.assign(state, { records: [], phase: params.inserted ? "mounted" : "card absent",
      storageBlocked: false });
    let inserted = Boolean(params.inserted);
    const valid = records => Array.isArray(records) && records.length <= MAX_RECORDS &&
      records.every(record => record && typeof record.timestamp === "string" &&
        /^\d{4}-\d{2}-\d{2}T/.test(record.timestamp) &&
        Number.isFinite(Date.parse(record.timestamp)) &&
        typeof record.temperature === "number" && Number.isFinite(record.temperature) &&
        record.temperature >= 0 && record.temperature <= 50);
    try {
      const saved = storage.getItem(LOG_KEY);
      if (saved !== null) {
        const records = JSON.parse(saved);
        if (!valid(records)) throw new Error("Virtual file contains invalid records");
        state.records = records;
      }
    } catch (error) {
      state.storageBlocked = true;
      failure(`Cannot load virtual file: ${error.message}. Clear the simulated file to recover.`);
    }
    const persist = records => {
      try { storage.setItem(LOG_KEY, JSON.stringify(records)); return true; }
      catch (error) {
        state.storageBlocked = true;
        failure(`Virtual file not saved: ${error.message}`);
        return false;
      }
    };
    const append = () => {
      if (!params.inserted) { failure("Card absent; no record written"); return; }
      if (state.storageBlocked) { failure("Virtual storage blocked; no record written"); return; }
      if (state.records.length >= MAX_RECORDS) {
        failure(`Virtual file limit ${MAX_RECORDS} reached; export or clear it`);
        return;
      }
      const record = {
        timestamp: new Date(epoch + elapsed).toISOString(),
        temperature: Number(params.temperature),
      };
      const records = [...state.records, record];
      if (!persist(records)) return;
      state.records = records;
      state.error = null;
      emit(`APPEND /readings.csv: ${record.timestamp},${record.temperature.toFixed(1)} (${records.length} records)`);
    };
    emit(`Virtual /readings.csv: ${state.records.length} saved records`);
    return model(() => {
      let changed = false;
      if (inserted !== Boolean(params.inserted)) {
        changed = true;
        inserted = Boolean(params.inserted);
        state.phase = inserted ? "mounted" : "card absent";
        emit(inserted ? "CARD MOUNTED: virtual file ready" : "CARD REMOVED: writes stopped");
      }
      const clearing = Boolean(inputs.format);
      if (clearing) {
        changed = true;
        inputs.format = false;
        inputs.record = false;
        if (!params.inserted) {
          failure("Card absent; virtual file not cleared");
        } else if (persist([])) {
          state.records = [];
          state.storageBlocked = false;
          state.error = null;
          next = elapsed + Number(params.interval) * 1000;
          emit("Virtual file cleared");
        }
      }
      if (!clearing && (inputs.record || elapsed >= next)) {
        inputs.record = false;
        next = elapsed + Number(params.interval) * 1000;
        append();
        changed = true;
      }
      display(["microSD DEMO", state.phase.toUpperCase(),
        `${state.records.length} records`, state.error ? "WRITE ERROR" : "CSV ready"]);
      return changed;
    });
  }
  if (kind === "hallway") {
    Object.assign(state, { lightOn: false, remainingSeconds: 0, activations: 0 });
    let deadline = null, lastMotion = false, lastReading = "";
    const step = () => {
      const pulse = Boolean(inputs.motion);
      inputs.motion = false;
      const motion = Boolean(params.motion) || pulse;
      const dark = Number(params.lightLevel) < Number(params.darkThreshold);
      const previous = JSON.stringify([state.lightOn, state.remainingSeconds, state.phase]);
      if (!dark) {
        deadline = null;
        if (state.lightOn) emit("DAYLIGHT: hallway LED OFF; timer cancelled");
        state.lightOn = false;
        if (pulse || (motion && !lastMotion)) emit("MOTION ignored: hallway is not dark");
      } else if (motion) {
        deadline = elapsed + Number(params.offDelay) * 1000;
        if (!state.lightOn) {
          state.lightOn = true;
          state.activations++;
          emit(`DARK + MOTION: LED ON; off-delay ${params.offDelay} s`);
        } else if (pulse || !lastMotion) emit(`MOTION retrigger: full ${params.offDelay} s off-delay`);
      } else if (state.lightOn && elapsed >= deadline) {
        state.lightOn = false;
        deadline = null;
        emit("OFF-DELAY expired: hallway LED OFF");
      }
      lastMotion = Boolean(params.motion);
      state.dark = dark;
      state.lightLevel = Number(params.lightLevel);
      state.motion = motion;
      state.remainingSeconds = state.lightOn ? Math.max(0, Math.ceil((deadline - elapsed) / 1000)) : 0;
      state.phase = !dark ? "daylight" : state.lightOn ? "light on" : "waiting for motion";
      const reading = `${params.lightLevel}/${params.darkThreshold}`;
      if (reading !== lastReading) {
        emit(`LIGHT ${params.lightLevel}% / dark below ${params.darkThreshold}%: ${dark ? "dark" : "bright"}`);
        lastReading = reading;
      }
      display(["HALLWAY DEMO", state.lightOn ? "LED ON" : "LED OFF",
        dark ? "DARK" : "DAYLIGHT", `${state.remainingSeconds} s left`]);
      return previous !== JSON.stringify([state.lightOn, state.remainingSeconds, state.phase]);
    };
    step();
    return model(step, () => {
      state.lightOn = false;
      state.remainingSeconds = 0;
      display(["HALLWAY DEMO", "STOPPED", "LED OFF"]);
      emit("STOP: tabletop LED OFF; Run starts a fresh demo timer");
    });
  }
  if (kind === "ventilation") {
    Object.assign(state, { fanOn: false, switches: 0 });
    let lastReading = "";
    const step = () => {
      const humidity = Number(params.humidity);
      const on = Number(params.onThreshold), off = Number(params.offThreshold);
      const previous = state.fanOn;
      const reading = `${humidity}/${on}/${off}`;
      state.humidity = humidity;
      state.onThreshold = on;
      state.offThreshold = off;
      if (!Number.isFinite(humidity) || !Number.isFinite(on) || !Number.isFinite(off) || off >= on) {
        const error = "OFF threshold must be below ON, with finite humidity readings";
        if (state.error !== error) failure(error);
        state.fanOn = false;
        state.phase = "invalid thresholds";
      } else {
        state.error = null;
        if (!state.fanOn && humidity >= on) state.fanOn = true;
        else if (state.fanOn && humidity <= off) state.fanOn = false;
        state.phase = state.fanOn ? "fan on" : "fan off";
      }
      if (previous !== state.fanOn) {
        state.switches++;
        emit(`FAN ${state.fanOn ? "ON" : "OFF"}: ${humidity}% RH; ON >= ${on}%, OFF <= ${off}%`);
      }
      if (reading !== lastReading) {
        emit(`HUMIDITY ${humidity}% RH | hysteresis ${off}-${on}% | fan ${state.fanOn ? "ON" : "OFF"}`);
        lastReading = reading;
        display(["VENTILATION DEMO", `${humidity}% RH`, `ON ${on} / OFF ${off}`,
          state.error ? "INPUT ERROR" : state.fanOn ? "FAN ON" : "FAN OFF"]);
        return true;
      }
      return previous !== state.fanOn;
    };
    step();
    return model(step, () => {
      state.fanOn = false;
      display(["VENTILATION DEMO", "STOPPED", "FAN OFF"]);
      emit("STOP: tabletop motor OFF");
    });
  }
  if (kind === "leak") {
    Object.assign(state, { latched: false, wet: false, resets: 0, rejectedResets: 0 });
    const step = () => {
      const previous = JSON.stringify([state.wet, state.latched, state.phase, state.error, state.rejectedResets]);
      state.wet = Boolean(params.wet);
      if (state.wet && !state.latched) {
        state.latched = true;
        emit("WET PROBE: local alert LATCHED (educational model, not a safety system)");
      }
      if (!state.wet) state.error = null;
      if (inputs.reset) {
        inputs.reset = false;
        if (state.wet) {
          state.rejectedResets++;
          failure("Reset refused: probe is still wet; alert remains latched");
        } else if (state.latched) {
          state.latched = false;
          state.resets++;
          emit("DRY RESET accepted: local alert cleared");
        } else emit("RESET: already dry and clear");
      }
      state.phase = state.latched ? (state.wet ? "wet: alert latched" : "dry: reset required") : "dry: clear";
      display(["LEAK DEMO", state.wet ? "WET" : "DRY",
        state.latched ? "ALERT LATCHED" : "CLEAR", "NOT A SAFETY SYSTEM"]);
      return previous !== JSON.stringify([state.wet, state.latched, state.phase, state.error, state.rejectedResets]);
    };
    step();
    return model(step, () => {
      display(["LEAK DEMO", "STOPPED", state.latched ? "ALERT LATCHED" : "CLEAR"]);
      emit("STOP: latch frozen; Run starts a fresh simulated controller");
    });
  }
  if (kind === "gas") {
    Object.assign(state, { alarm: false, warmupMs: 6000, cycles: 0 });
    let last = "";
    const step = dt => {
      const ppm = Number(params.gas), threshold = Number(params.threshold);
      state.ppm = ppm;
      state.threshold = threshold;
      if (!Number.isFinite(ppm) || !Number.isFinite(threshold)) {
        failure("Gas level and threshold must be finite numbers");
        state.alarm = false;
        state.phase = "invalid input";
      } else if (state.warmupMs > 0) {
        state.warmupMs = Math.max(0, state.warmupMs - dt);
        state.phase = "warming up";
      } else {
        const previous = state.alarm;
        if (!state.alarm && ppm >= threshold) state.alarm = true;
        else if (state.alarm && ppm <= threshold - 40) state.alarm = false;
        state.phase = state.alarm ? "alarm" : "normal";
        if (previous !== state.alarm) {
          state.cycles++;
          emit(`ALARM ${state.alarm ? "ON" : "OFF"}: ${ppm} ppm, threshold ${threshold} ppm`);
        }
      }
      display(["MQ-2 DEMO", state.warmupMs > 0 ? "WARMING UP" :
        state.alarm ? "ALARM" : "NORMAL", `${ppm} ppm`, `limit ${threshold} ppm`]);
      const reading = `${ppm}/${threshold}/${state.phase}/${state.alarm}`;
      const changed = reading !== last;
      last = reading;
      return changed;
    };
    step(0);
    return model(step, () => {
      state.alarm = false;
      display(["MQ-2 DEMO", "STOPPED", "ALARM OFF", "NOT CERTIFIED"]);
      emit("STOP: alarm output OFF; Run starts a fresh warm-up period");
    });
  }

  if (kind === "soil") {
    Object.assign(state, { pumpOn: false, runtime: 0, cycles: 0, blocked: false });
    let last = "";
    const step = dt => {
      const moisture = Number(params.moisture);
      const on = Number(params.onBelow), off = Number(params.offAbove);
      const max = Number(params.maxSeconds);
      state.moisture = moisture;
      state.onBelow = on;
      state.offAbove = off;
      if (!Number.isFinite(moisture) || !Number.isFinite(on) ||
          !Number.isFinite(off) || !Number.isFinite(max) || off <= on) {
        failure("The stop threshold must be above the start threshold");
        state.pumpOn = false;
        state.phase = "invalid thresholds";
      } else {
        state.error = null;
        if (state.blocked && moisture >= off) {
          state.blocked = false;
          emit("FAULT CLEARED: moisture reached the stop threshold");
        }
        if (!state.blocked && !state.pumpOn && moisture <= on) {
          state.pumpOn = true;
          state.runtime = 0;
          state.cycles++;
          emit(`PUMP ON: ${moisture}% <= ${on}% start threshold`);
        }
        if (state.pumpOn && moisture >= off) {
          state.pumpOn = false;
          state.runtime = 0;
          emit(`PUMP OFF: ${moisture}% >= ${off}% stop threshold`);
        }
        if (state.pumpOn) {
          state.runtime += Math.max(0, dt) / 1000;
          if (state.runtime >= max) {
            state.pumpOn = false;
            state.blocked = true;
            failure(`Pump stopped by the ${max} s maximum run timer; add water above ${off}% to clear`);
          }
        }
        state.phase = state.blocked ? "fault: check probe" : state.pumpOn ? "pump on" : "pump off";
      }
      display(["WATERING DEMO", `${moisture}% SOIL`, state.pumpOn ? "PUMP ON" : "PUMP OFF",
        state.blocked ? "FAULT" : `run ${state.runtime.toFixed(1)} s`]);
      const reading = `${moisture}/${on}/${off}/${state.pumpOn}/${state.blocked}/${state.runtime.toFixed(1)}`;
      const changed = reading !== last;
      last = reading;
      return changed;
    };
    step(0);
    return model(step, () => {
      state.pumpOn = false;
      display(["WATERING DEMO", "STOPPED", "PUMP OFF", "LOW VOLTAGE ONLY"]);
      emit("STOP: pump output OFF; Run starts a fresh controller");
    });
  }

  if (kind === "neopixel") {
    const palette = ["#ff2d2d", "#ff9f1a", "#ffe94a", "#39d353",
      "#2ec5ff", "#5a6bff", "#b45cff", "#ff4fd8"];
    const solid = { warm: "#ffd6a0", red: "#ff2020", green: "#20ff60", blue: "#2060ff" };
    const rgb = hex => [parseInt(hex.slice(1, 3), 16),
      parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    Object.assign(state, { pattern: "rainbow", brightness: 60, color: "warm", pixels: [] });
    const step = () => {
      const pattern = String(params.pattern);
      const brightness = Math.max(0, Math.min(100, Number(params.brightness))) / 100;
      const base = solid[params.color] ?? solid.warm;
      const frame = Math.floor(elapsed / 120);
      state.pattern = pattern;
      state.brightness = Math.round(brightness * 100);
      state.color = params.color;
      state.pixels = Array.from({ length: 8 }, (_, index) => {
        let colour = "#000000";
        if (pattern === "solid") colour = base;
        else if (pattern === "chase") colour = (index + frame) % 8 === 0 ? base : "#000000";
        else if (pattern === "rainbow") colour = palette[(index + frame) % palette.length];
        return rgb(colour).map(value => Math.round(value * brightness));
      });
      display(["NEOPIXEL", pattern.toUpperCase(), `${state.brightness}%`,
        pattern === "solid" ? String(params.color).toUpperCase() : "8 PIXELS"]);
      return true;
    };
    step();
    return model(step, () => {
      state.pixels = Array.from({ length: 8 }, () => [0, 0, 0]);
      display(["NEOPIXEL", "STOPPED", "OFF", "8 PIXELS"]);
      emit("STOP: simulated strip pixels OFF");
    });
  }

  if (kind === "dht") {
    const step = () => {
      const temperature = Number(params.temperature);
      const humidity = Math.max(0, Math.min(100, Number(params.humidity)));
      state.temperature = temperature;
      state.humidity = humidity;
      state.dewPoint = temperature - (100 - humidity) / 5;
      const f = temperature * 9 / 5 + 32;
      let heatF = f;
      if (f >= 80 && humidity >= 40) {
        heatF = -42.379 + 2.04901523 * f + 10.14333127 * humidity -
          .22475541 * f * humidity - .00683783 * f * f -
          .05481717 * humidity * humidity + .00122874 * f * f * humidity +
          .00085282 * f * humidity * humidity - .00000199 * f * f * humidity * humidity;
      }
      state.heatIndex = (heatF - 32) * 5 / 9;
      state.phase = humidity > 80 ? "humid" : temperature > 30 ? "hot" : "comfortable";
      display(["DHT22 DEMO", `${temperature.toFixed(1)} C`, `${humidity.toFixed(0)} % RH`,
        `dew ${state.dewPoint.toFixed(1)} C`]);
      const reading = `${temperature}/${humidity}`;
      const changed = reading !== state.__reading;
      state.__reading = reading;
      return changed;
    };
    step();
    return model(step, () => {
      display(["DHT22 DEMO", "STOPPED", "NO SENSOR", "SIMULATED"]);
      emit("STOP: simulated readings frozen");
    });
  }

  if (kind === "motor") {
    Object.assign(state, { rpm: 0, current: 0, direction: "forward", voltage: 12 });
    let last = "";
    const step = () => {
      const speed = Math.max(0, Math.min(100, Number(params.speed)));
      const direction = params.direction === "reverse" ? "reverse" : "forward";
      state.speed = Math.round(speed);
      state.direction = direction;
      state.rpm = Math.round(speed * 30);
      state.current = Number((.12 + speed * .028).toFixed(2));
      state.phase = speed === 0 ? "coasting" : direction;
      display(["L298N DEMO", direction.toUpperCase(), `${state.rpm} rpm`,
        `${state.current.toFixed(2)} A`]);
      const reading = `${speed}/${direction}`;
      const changed = reading !== last;
      last = reading;
      return changed;
    };
    step();
    return model(step, () => {
      display(["L298N DEMO", "STOPPED", "0 rpm", "0.00 A"]);
      emit("STOP: simulated motor output OFF");
    });
  }

  throw new Error(`Unsupported library simulation: ${kind}`);

  function model(step, onStop) {
    return {
      state,
      update(dt) {
        if (stopped) return false;
        elapsed += Math.max(0, dt);
        return step(dt);
      },
      stop() { stopped = true; state.phase = "stopped"; onStop?.(); },
    };
  }
}

export function recordsToCSV(records) {
  return "timestamp_utc,temperature_c\n" +
    records.map(record => `${record.timestamp},${record.temperature.toFixed(1)}`).join("\n") +
    (records.length ? "\n" : "");
}

export function createLibrarySimulation(mode, context) {
  const kind = mode.slice("library:".length);
  const screens = { climate: "climate-display", mqtt: "mqtt-dashboard",
    battery: "battery-divider", sdlogger: "sd-display", hallway: "hallway-light",
    ventilation: "vent-fan", leak: "leak-alert", gas: "gas-sensor",
    soil: "soil-display", neopixel: "neopixel-display", dht: "dht-display",
    motor: "motor-display" };
  const model = createModel(kind, {
    params: context.params, out: context.out, storage: {
      getItem: key => window.localStorage.getItem(key),
      setItem: (key, value) => window.localStorage.setItem(key, value),
    },
    inputs: context.inputs,
    onDisplay: lines => context.parts.get(screens[kind])?.group.userData.display?.(lines),
  });
  return {
    state: model.state,
    update(now, dt) {
      let changed = model.update(dt);
      applyOutputs();
      if (kind === "ventilation" && model.state.fanOn &&
          !document.documentElement.classList.contains("reduce-motion")) {
        context.parts.get("vent-fan").group.userData.rotor.rotation.y += dt * .004;
        changed = true;
      }
      if (kind === "mqtt" && context.leds.LED) {
        const led = context.leds.LED;
        led.userData.baseEmissive ??= led.emissive.clone();
        led.emissive.set(model.state.lamp ? "#4bb7f0" : "#102432");
        led.emissiveIntensity = model.state.lamp ? 1.62 : .12;
        if (led.userData.glow) led.userData.glow.material.opacity = model.state.lamp ? .75 : 0;
      }
      if (kind === "soil" && model.state.pumpOn &&
          !document.documentElement.classList.contains("reduce-motion")) {
        const rotor = context.parts.get("soil-pump")?.group.userData.rotor;
        if (rotor) { rotor.rotation.y += dt * .005; changed = true; }
      }
      if (kind === "motor" && model.state.speed > 0 &&
          !document.documentElement.classList.contains("reduce-motion")) {
        const rotor = context.parts.get("motor-unit")?.group.userData.rotor;
        if (rotor) {
          const direction = model.state.direction === "reverse" ? -1 : 1;
          rotor.rotation.x += direction * dt * .005 * (model.state.speed / 100);
          changed = true;
        }
      }
      return changed;
    },
    stop() { model.stop(); applyOutputs(); },
  };
  function applyOutputs() {
    if (kind === "hallway") context.parts.get("hallway-light").group.userData.setOn(model.state.lightOn);
    if (kind === "ventilation") context.parts.get("vent-fan").group.userData.setOn(model.state.fanOn);
    if (kind === "leak") context.parts.get("leak-alert").group.userData.setOn(model.state.latched);
    if (kind === "gas") context.parts.get("gas-alert")?.group.userData.setOn(model.state.alarm);
    if (kind === "soil") {
      context.parts.get("soil-relay")?.group.userData.setOn(model.state.pumpOn);
      context.parts.get("soil-pump")?.group.userData.setOn(model.state.pumpOn);
    }
    if (kind === "neopixel") {
      const pixels = context.parts.get("neopixel-strip")?.group.userData.pixels ?? [];
      model.state.pixels?.forEach((rgb, index) => {
        const mesh = pixels[index];
        if (!mesh) return;
        const red = rgb[0] / 255, green = rgb[1] / 255, blue = rgb[2] / 255;
        mesh.material.color.setRGB(red, green, blue);
        mesh.material.emissive.setRGB(red, green, blue);
        mesh.material.emissiveIntensity = 1.1;
      });
    }
    if (kind === "motor") {
      context.parts.get("motor-unit")?.group.userData.setOn(model.state.speed > 0);
    }
  }
}
