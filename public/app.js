"use strict";
const el = (id) => document.getElementById(id);
const api = "/plugins/signalk-diesel-heater/heaters";
let selected = null,
  choices = "",
  device = null,
  spec = null,
  library = null,
  dirty = false,
  canWrite = false,
  busy = false,
  samplesHistory = [],
  scheduledHistory = [],
  ticks = 0,
  loading = 0;
let fleet = [];
let alertHeater = null;
let targetDraft = false;
let gearDraft = false;
const views = ["overview", "schedule", "history", "maintenance", "diagnostics"];
function selectView(name) {
  if (!views.includes(name)) name = "overview";
  for (const view of views) el("view-" + view).hidden = view !== name;
  for (const button of document.querySelectorAll(".view-nav button")) {
    if (button.dataset.view === name)
      button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  if (location.hash !== "#" + name) history.replaceState(null, "", "#" + name);
  if (name === "history") requestAnimationFrame(charts);
}
for (const button of document.querySelectorAll("[data-view]"))
  button.addEventListener("click", () => {
    if (
      button.closest("#maintenanceAlert") &&
      alertHeater &&
      alertHeater !== selected &&
      !busy
    ) {
      clearSelection(alertHeater);
      el("device").value = alertHeater;
    }
    selectView(button.dataset.view);
  });
window.addEventListener("hashchange", () => selectView(location.hash.slice(1)));
selectView(location.hash.slice(1));
function connection(state, label) {
  const badge = el("connectionBadge");
  badge.dataset.state = state;
  badge.lastElementChild.textContent = label;
  el("dial").dataset.state = state;
}
function resetOverview() {
  for (const key of [
    "heaterState",
    "heaterMode",
    "targetReading",
    "ambientReading",
    "profilePreview",
  ])
    el(key).textContent = "—";
  el("dialLabel").textContent = "Target temperature";
  el("dial").style.setProperty("--progress", "0%");
  el("controlAvailability").textContent = "Waiting for heater";
  connection("waiting", "Awaiting data");
}
function updateAdjusters() {
  const field = el("temperature");
  const target = el("actions").querySelector('[data-op="targetTemperature"]');
  const disabled = el("actions").disabled || target.disabled;
  el("targetDown").disabled =
    disabled || field.valueAsNumber <= Number(field.min);
  el("targetUp").disabled =
    disabled || field.valueAsNumber >= Number(field.max);
}
function adjustTarget(delta) {
  if (el("actions").disabled) return;
  const input = el("temperature");
  const value = Number.isFinite(input.valueAsNumber)
    ? input.valueAsNumber
    : device?.targetC;
  if (!Number.isFinite(value)) return;
  input.value = String(
    Math.min(Number(input.max), Math.max(Number(input.min), value + delta)),
  );
  targetDraft = true;
  updateAdjusters();
}
el("temperature").addEventListener("input", () => {
  targetDraft = true;
  updateAdjusters();
});
el("level").addEventListener("change", () => {
  gearDraft = true;
});
el("targetDown").onclick = () => adjustTarget(-1);
el("targetUp").onclick = () => adjustTarget(1);
const gear = (n) => (n === 10 ? "HH10" : String(n));
function node(tag, text) {
  const x = document.createElement(tag);
  x.textContent = text;
  return x;
}
async function get(url, opts = {}) {
  const res = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(14000),
    ...opts,
  });
  if (!res.ok)
    throw Object.assign(Error("Server returned " + res.status), {
      status: res.status,
    });
  return res.json();
}
function controls() {
  cycleControls();
  el("actions").disabled = busy || !canWrite;
  el("profile").disabled = busy || !canWrite || !spec;
  el("device").disabled = busy;
  const chosen = el("profileChoice").value;
  el("profileChoice").disabled = busy || !library;
  for (const key of [
    "activateProfile",
    "deleteProfile",
    "newProfile",
    "copyProfile",
    "newName",
  ])
    el(key).disabled =
      busy ||
      !library ||
      !canWrite ||
      ((key === "activateProfile" || key === "deleteProfile") &&
        chosen === library.active);
  el("reload").disabled = busy || !device;
  const ops = device?.capabilities.operations || [];
  for (const b of el("actions").querySelectorAll("button[data-op]")) {
    const key = b.dataset.op;
    const action =
      {
        mode: "setMode",
        targetTemperature: "setTargetC",
        gear: "setGear",
        autoStartStop: "setAutoStartStop",
      }[key] || key;
    b.disabled =
      !ops.includes(action) ||
      (key === "gear" && device.mode !== "gear") ||
      (key === "targetTemperature" && device.mode === "gear");
    if (key === "mode")
      b.setAttribute("aria-pressed", String(device?.mode === b.value));
    if (key === "autoStartStop")
      b.setAttribute(
        "aria-pressed",
        String(
          device?.autoStartStop != null &&
            device.autoStartStop === (b.value === "on"),
        ),
      );
  }
  updateAdjusters();
}
let settingsKey;
function resetCycleForm() {
  el("attended").checked = false;
  settingsKey = null;
  el("cycleResult").textContent = "";
}

function cycleControls() {
  const d = device,
    m = d?.maintenance;
  const idle = m?.phase === "idle";
  const cycles = fleet.filter(
    (h) => h.maintenance && !["idle", "finished"].includes(h.maintenance.phase),
  );
  const active = cycles.find((h) => h.heaterId === selected) || cycles[0];
  alertHeater = active?.heaterId || null;
  el("maintenanceAlert").hidden = !active;
  el("maintenanceAlert").querySelector("button").disabled = busy;
  const label = active?.displayName || active?.heaterId || "";
  el("maintenanceAlertText").textContent = !active
    ? ""
    : (cycles.length > 1
        ? cycles.length + " heaters have active cleaning cycles. "
        : "") +
      (active.maintenance.phase === "check" ||
      !active.connected ||
      el("link").textContent.startsWith("Offline") ||
      el("link").textContent.startsWith("Authentication required")
        ? label +
          " · Check the physical heater. Maximum power may still be active."
        : label +
          " · Supervised cleaning cycle in progress. Stay beside the heater.");
  if (!canWrite || !idle) el("attended").checked = false;
  const operations = d?.capabilities.operations || [];
  const running =
    d?.state === "running" &&
    d.fault == null &&
    d.capabilities.gearRange?.[1] === 10 &&
    operations.includes("setGear");
  const thermostat = d?.mode === "thermostat";
  const thermostatEligible =
    thermostat &&
    m?.thermostatStart === true &&
    Number.isInteger(d.targetC) &&
    operations.includes("setMode") &&
    operations.includes("setTargetC") &&
    (!d.capabilities.autoStartStop || typeof d.autoStartStop === "boolean") &&
    (d.autoStartStop == null || operations.includes("setAutoStartStop"));
  const stoppedEligible =
    d?.state === "off" &&
    d.fault == null &&
    m?.offStart === true &&
    d.capabilities.gearRange?.[1] === 10 &&
    ["start", "stop", "setGear", "setMode", "setTargetC"].every((op) =>
      operations.includes(op),
    ) &&
    (!d.capabilities.autoStartStop || operations.includes("setAutoStartStop"));
  const eligible =
    stoppedEligible ||
    (running &&
      ((d.mode === "gear" && d.gear >= 1 && d.gear < 10) ||
        thermostatEligible));
  const returnTo = m?.returnOff
    ? "off"
    : m?.previousMode === "thermostat"
      ? m.phase === "finished"
        ? "thermostat at " +
          (m.restoredTargetC ?? m.previousTargetC) +
          " °C" +
          (m.restoredScheduleEnabled ? " on the active schedule" : "")
        : m.previousScheduleEnabled
          ? "thermostat and active schedule"
          : "thermostat at " + m.previousTargetC + " °C"
      : "gear " + m?.previousGear;
  el("cycle").disabled = busy || !canWrite || !m;
  const supported =
    Number.isInteger(m?.intervalHours) && Number.isInteger(m?.durationMinutes);
  const key = supported ? d.heaterId + "/" + m.revision : null;
  if (settingsKey !== key) {
    settingsKey = key;
    el("minutes").value = m?.durationMinutes ?? "";
    el("interval").value = m?.intervalHours ?? "";
    el("attended").checked = false;
  }
  const dirty =
    el("minutes").valueAsNumber !== m?.durationMinutes ||
    el("interval").valueAsNumber !== m?.intervalHours;
  el("reminder").classList.toggle("caution", !!m?.reminderDue);
  const remaining = supported
    ? Math.ceil((m.intervalHours * 3600 - m.runningSeconds) / 60)
    : 0;
  el("reminder").textContent = !supported
    ? m
      ? "Update the controller to configure reminders."
      : ""
    : (m.reminderDue
        ? "Cleaning due"
        : "Next reminder in " +
          Math.floor(remaining / 60) +
          " h " +
          (remaining % 60) +
          " min") +
      " · Every " +
      m.intervalHours +
      " operating hours · Reminder only";
  el("beginOptions").hidden =
    el("presence").hidden =
    el("begin").hidden =
      !idle || !supported;
  el("saveCycle").disabled = !dirty;
  el("attended").disabled = dirty;
  el("begin").disabled =
    dirty ||
    !eligible ||
    !el("attended").checked ||
    !el("minutes").validity.valid;
  el("end").hidden = !["warming", "running"].includes(m?.phase);
  el("complete").hidden = m?.phase !== "finished";
  el("dismiss").hidden = !["check", "finished"].includes(m?.phase);
  if (!m) {
    el("runtime").textContent = d
      ? "Update the controller to track maintenance."
      : "Waiting for heater…";
    el("cleaned").textContent = el("cycleState").textContent = "";
    return;
  }
  const secs = m.runningSeconds;
  el("runtime").textContent =
    Math.floor(secs / 3600) +
    " h " +
    Math.floor((secs % 3600) / 60) +
    " min " +
    (m.lastCleanedAt ? "since confirmed cleaning" : "since tracking began");
  el("cleaned").textContent =
    (m.lastCleanedAt
      ? "Last confirmed cleaning · "
      : "No cleaning recorded · Tracking since ") +
    new Date(m.lastCleanedAt || m.trackingSince).toLocaleString() +
    " · Observed running time only";
  const warn =
    m.phase === "check" ||
    (!idle && (!d.connected || el("link").textContent.startsWith("Offline")));
  el("cycleState").classList.toggle("caution", warn);
  el("cycleState").textContent = warn
    ? (m.issue ? m.issue + " · " : "") +
      "Check the physical heater now. HH10 may still be active. Lower power locally if needed."
    : {
        idle: stoppedEligible
          ? "Ready · Start, warm up for 5 min, run HH10 and shut down"
          : eligible
            ? "Ready · Return to " +
              (thermostat
                ? "thermostat at " + d.targetC + " °C"
                : "gear " + d.gear)
            : d.state === "off" && !m.offStart
              ? "Update the controller to start cleaning from off."
              : thermostat && !m.thermostatStart
                ? "Update the controller to start cleaning from thermostat mode."
                : "Requires an available heater with HH10 control and restorable settings.",
        starting: "Waiting for heater command confirmation…",
        warming: m.warmupStartedAt
          ? "Warm-up · " +
            Math.ceil(m.remainingSeconds / 60) +
            " min remaining before HH10"
          : "Starting heater · Waiting for confirmed running state",
        running:
          "HH10 · " +
          Math.floor(m.remainingSeconds / 60) +
          " min " +
          (m.remainingSeconds % 60) +
          " s remaining · Return to " +
          returnTo,
        restoring: "Verifying return to " + returnTo + "…",
        cooling: "Stopping · Waiting for the heater to finish cooling…",
        finished:
          (m.returnOff
            ? "Heater shut down."
            : returnTo.charAt(0).toUpperCase() +
              returnTo.slice(1) +
              " restored.") +
          " Confirm only if you supervised the complete run.",
      }[m.phase];
}
el("attended").onchange = cycleControls;
el("minutes").oninput = el("interval").oninput = () => {
  el("attended").checked = false;
  el("cycleResult").textContent = "";
  cycleControls();
};
el("tbPreset").onclick = () => {
  el("minutes").value = "20";
  el("interval").value = "100";
  el("minutes").oninput();
};
el("saveCycle").onclick = () => {
  if (!el("minutes").reportValidity() || !el("interval").reportValidity())
    return;
  put(
    "maintenance",
    {
      action: "configure",
      revision: device.maintenance.revision,
      durationMinutes: el("minutes").valueAsNumber,
      intervalHours: el("interval").valueAsNumber,
    },
    el("cycleResult"),
  );
};
for (const action of ["begin", "end", "complete", "dismiss"]) {
  el(action).onclick = () => {
    if (!canWrite || busy || !device?.maintenance) return;
    const value = {
      action,
      revision: device.maintenance.revision,
      onSite: true,
    };
    if (action === "begin") {
      if (!el("attended").checked || !el("minutes").reportValidity()) return;
      value.minutes = el("minutes").valueAsNumber;
      value.previousGear = device.gear ?? null;
      value.observedAt = device.observedAt;
      if (device.state === "off") {
        value.previousState = "off";
      } else if (device.mode === "thermostat") {
        value.previousMode = "thermostat";
        value.previousTargetC = device.targetC;
        value.previousAutoStartStop = device.autoStartStop ?? null;
      }
    }
    const message = {
      begin:
        "Do not run remotely. Stay beside the heater. " +
        (value.previousState === "off"
          ? "Start, warm up for 5 min, run HH10 for " +
            value.minutes +
            " min, restore operating settings and shut down"
          : "Run HH10 for " +
            value.minutes +
            " min, then restore " +
            (value.previousMode === "thermostat"
              ? "thermostat settings and resume any active schedule"
              : "gear " + value.previousGear)) +
        "? If the connection fails, lower the gear locally.",
      complete:
        "I supervised this whole run and confirmed the heater left HH10. Reset observed running hours?",
      dismiss:
        "I checked the physical heater and confirmed it left HH10. Keep the existing hours and clear this record?",
    }[action];
    if (message && !confirm(selected + " · " + message)) return;
    resetCycleForm();
    put("maintenance", value, el("cycleResult"));
  };
}
function display() {
  const d = device;
  const h = d.health;
  el("healthPanel").hidden = !h;
  el("healthUnavailable").hidden = !!h;
  const summary = el("healthSummary");
  summary.replaceChildren();
  if (h) {
    const counters = node("div", "");
    counters.className = "health-counters";
    for (const [label, number] of [
      ["Controller restarts", h.controllerRestarts],
      ["Bluetooth restarts", h.bluetoothRestarts],
      ["Reconnections", h.reconnections],
    ]) {
      const block = node("div", "");
      block.append(
        node("small", label + " "),
        node("strong", String(number ?? "—")),
      );
      counters.append(block);
    }
    summary.append(
      counters,
      node("p", "Bluetooth service · " + (h.bluetoothState ?? "unmonitored")),
      node(
        "p",
        "Controller started · " +
          new Date(h.controllerStartedAt).toLocaleString(),
      ),
      node(
        "p",
        h.lastIssue
          ? "Last issue · " +
              h.lastIssue.replaceAll("_", " ") +
              " · " +
              new Date(h.lastIssueAt).toLocaleString()
          : "No connection issues recorded",
      ),
    );
  }
  const show = (n, u = "") => (n == null ? "—" : n + u);
  el("link").textContent = [
    d.capabilities.simulated ? "Simulator" : "Physical heater",
    canWrite ? "Controls available" : "Read only",
    ...(!d.connected
      ? [(d.linkMessage || "Disconnected") + " · stale readings"]
      : []),
    ...(!d.connected &&
    d.consecutiveFailures &&
    d.linkMessage !== "Controller disconnected"
      ? ["Failed attempts: " + d.consecutiveFailures]
      : []),
    d.observedAt
      ? d.connected
        ? "Updated " +
          new Date(d.observedAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })
        : "Last reading " + new Date(d.observedAt).toLocaleString()
      : "Awaiting data",
  ].join(" · ");
  const gearMode = d.mode === "gear";
  const live = d.connected;
  const state = String(d.state || "Unknown").replaceAll("_", " ");
  el("heaterState").textContent =
    (live ? "" : "Last seen · ") +
    state.charAt(0).toUpperCase() +
    state.slice(1);
  el("heaterMode").textContent = gearMode
    ? "Fixed output"
    : d.mode === "thermostat"
      ? "Thermostat"
      : d.state === "off"
        ? "Standby"
        : "Unknown mode";
  el("controlAvailability").textContent = canWrite ? "" : "Read only";
  el("dialLabel").textContent = gearMode ? "Power level" : "Target temperature";
  el("targetReading").textContent = gearMode
    ? d.gear
      ? gear(d.gear)
      : "—"
    : show(d.targetC, " °C");
  el("ambientReading").textContent = "Cabin " + show(d.ambientC, " °C");
  el("profilePreview").textContent = d.activeProfile || "—";
  el("targetControl").hidden = gearMode;
  el("gearControl").hidden = !gearMode;
  const [min, max] = d.capabilities.targetRangeC || [0, 40];
  el("temperature").min = min;
  el("temperature").max = max;
  const [minGear, maxGear] = d.capabilities.gearRange || [1, 1];
  const value = gearMode ? d.gear : d.targetC;
  const fraction = gearMode
    ? (value - minGear) / (maxGear - minGear || 1)
    : (value - min) / (max - min || 1);
  el("dial").style.setProperty(
    "--progress",
    (Number.isFinite(value) ? Math.max(0, Math.min(1, fraction)) * 75 : 0) +
      "%",
  );
  connection(
    live
      ? d.fault != null
        ? "fault"
        : d.state === "running"
          ? "heating"
          : "ready"
      : "offline",
    live ? (d.fault != null ? "Heater fault" : "Connected") : "Disconnected",
  );
  if (!targetDraft && !busy && document.activeElement !== el("temperature"))
    el("temperature").value = d.targetC ?? "";
  if (
    !gearDraft &&
    !busy &&
    d.gear != null &&
    document.activeElement !== el("level")
  )
    el("level").value = String(d.gear);
  el("measurements").replaceChildren();
  for (const [key, value, detail] of [
    ["Supply voltage", show(d.supplyV, " V"), "Electrical supply"],
    ["Heater body", show(d.bodyC, " °C"), "Heat exchanger"],
    ["Fault", d.fault == null ? "None" : String(d.fault), "Heater reported"],
  ]) {
    const item = node("div", "");
    item.append(
      node("small", key),
      node("strong", value),
      node("span", detail),
    );
    el("measurements").append(item);
  }
}
async function refresh() {
  try {
    const state = await get(api);
    fleet = state.heaters;
    if (selected === null && state.heaters.length)
      selected = state.heaters[0].heaterId;
    const next = state.heaters.find((d) => d.heaterId === selected);
    if (!next && selected) clearSelection("");
    const labels = state.heaters.map(({ heaterId, displayName }) => [
      heaterId,
      displayName ? displayName + " (" + heaterId + ")" : heaterId,
    ]);
    if (!next) labels.unshift(["", "Select a heater"]);
    const list = JSON.stringify(labels);
    if (list !== choices) {
      const options = document.createDocumentFragment();
      for (const [id, label] of labels) options.append(new Option(label, id));
      el("device").replaceChildren(options);
      choices = list;
    }
    el("device").value = selected || "";
    if (!next) {
      resetOverview();
      el("healthUnavailable").hidden = false;
      el("link").textContent = !state.healthy
        ? "Controller unavailable · awaiting connection"
        : state.heaters.length
          ? "Select a heater"
          : "No heaters available";
      return;
    }
    const reset = !device;
    device = next;
    canWrite = state.healthy && state.writable && device.connected;
    display();
    if (reset) load();
    else if (
      library &&
      next.activeProfile &&
      library.active !== next.activeProfile &&
      !busy
    ) {
      el("activeProfile").textContent =
        "Active profile · " + next.activeProfile;
      if (!dirty) profile();
      else
        el("saved").textContent =
          "Active profile changed. Reload saved before editing again.";
    }
    if (++ticks % 5 === 0) readHistory();
  } catch (e) {
    canWrite = false;
    connection("offline", "Offline");
    if (device && !el("heaterState").textContent.startsWith("Last seen"))
      el("heaterState").textContent =
        "Last seen · " + el("heaterState").textContent;
    el("controlAvailability").textContent = "Read only";
    if (e.status === 401) {
      const signIn = node("a", "Sign in to Signal K");
      signIn.href =
        "/admin/#/login?redirect=" +
        encodeURIComponent(location.pathname + location.search);
      el("link").replaceChildren(
        "Authentication required · readings stale · ",
        signIn,
      );
    } else el("link").textContent = "Offline · readings stale · " + e.message;
  } finally {
    controls();
    setTimeout(refresh, 2000);
  }
}
async function put(field, value, out) {
  if (!canWrite || busy || device?.heaterId !== selected) return;
  const id = selected;
  if (
    field !== "maintenance" &&
    !device.capabilities.simulated &&
    !confirm(
      id +
        " · " +
        field +
        " → " +
        (field === "profiles"
          ? value.action +
            " " +
            value.name +
            " (scheduled ignition and shutdown may change)"
          : field === "profile"
            ? value.enabled && value.entries.some((e) => e.action === "start")
              ? "enable scheduled ignition"
              : "save profile"
            : field === "targetTemperature"
              ? Math.round(value - 273.15) + " °C"
              : value) +
        "? This can change heating.",
    )
  )
    return;
  busy = true;
  controls();
  out.textContent = "Awaiting confirmation…";
  try {
    let r = await get(
      "/signalk/v1/api/vessels/self/environment/heaters/" + id + "/" + field,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value }),
        ...(field === "maintenance"
          ? { signal: AbortSignal.timeout(45000) }
          : {}),
      },
    );
    for (
      let i = 0;
      r.state === "PENDING" && i < (field === "maintenance" ? 80 : 24);
      i++
    ) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const url = new URL(
        r.href ||
          r.action?.href ||
          "/signalk/v1/requests/" + encodeURIComponent(r.requestId),
        location.origin,
      );
      if (url.origin !== location.origin) throw Error("Unexpected response");
      r = await get(url);
    }
    if (r.state !== "COMPLETED" || r.statusCode !== 200)
      throw Object.assign(Error(r.message || "Unconfirmed"), {
        status: r.statusCode,
      });
    if (id !== selected) return;
    if (field === "maintenance") {
      out.textContent =
        value.action === "configure"
          ? "Settings saved. Heating unchanged."
          : "";
      return;
    }
    if (field === "targetTemperature") targetDraft = false;
    if (field === "gear") gearDraft = false;
    if (field === "profile") await profile();
    if (field === "profiles")
      await profile(value.action === "delete" ? null : value.name);
    if (id !== selected) return;
    out.textContent =
      id +
      " · " +
      (field === "profiles"
        ? {
            create: "Profile created",
            activate: "Profile activated",
            delete: "Profile deleted",
            save: "Profile saved",
          }[value.action]
        : field === "profile"
          ? "Profile saved"
          : "Verified " + field);
  } catch (e) {
    if (id !== selected) return;
    out.textContent =
      field === "maintenance"
        ? value.action === "configure"
          ? "Settings not confirmed. Reload before editing."
          : "Unconfirmed. Check the physical heater now."
        : ["profile", "profiles"].includes(field) && e.status === 409
          ? "Profile changed. Reload saved before editing again."
          : e.message + " · Check the reported state before retrying.";
  } finally {
    busy = false;
    controls();
    readHistory();
  }
}
el("control").onsubmit = (e) => {
  e.preventDefault();
  const b = e.submitter;
  if (!b) return;
  const op = b.dataset.op;
  if (
    op === "targetTemperature" &&
    (!el("temperature").reportValidity() ||
      !Number.isInteger(el("temperature").valueAsNumber))
  )
    return;
  const value = {
    targetTemperature: el("temperature").valueAsNumber + 273.15,
    gear: Number(el("level").value),
    mode: b.value,
    autoStartStop: b.value === "on",
    start: true,
    stop: true,
  }[op];
  put(op, value, el("result"));
};
const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const zoneSelect = el("zone");
const zones = new Set([
  localZone,
  "UTC",
  ...(Intl.supportedValuesOf?.("timeZone") ?? []),
]);
for (const zone of zones) {
  zoneSelect.add(
    new Option(zone === localZone ? "Local · " + zone : zone, zone),
  );
}

let profileZone;
function wallTime(ms, zone) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    dateStyle: "short",
    timeStyle: "medium",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(ms).map(({ type, value }) => [type, value]),
  );
  const { year, month, day, hour, minute, second } = parts;
  return [year, month, day].join("-") + "T" + [hour, minute, second].join(":");
}

function showInstant(input, instant) {
  const wall = instant ? wallTime(Date.parse(instant), profileZone) : "";
  input.step = wall && !wall.endsWith(":00") ? "1" : "60";
  input.value = wall;
  // Keep the original offset and precision, including during a repeated hour.
  input.original = { value: input.value, instant };
}

function readInstant(input) {
  if (input.validity.badInput)
    throw Error("Complete the date and time before changing zones.");
  if (!input.value) return null;
  if (input.value === input.original.value) return input.original.instant;
  const wall = input.valueAsNumber;
  // Sample both sides of any clock change, then verify each possible instant.
  const matches = new Set();
  for (const delta of [-86400000, 0, 86400000]) {
    const sample = wall + delta;
    const offset = Date.parse(wallTime(sample, profileZone) + "Z") - sample;
    const candidate = wall - offset;
    if (Date.parse(wallTime(candidate, profileZone) + "Z") === wall)
      matches.add(candidate);
  }
  if (matches.size !== 1) {
    const issue = matches.size ? "occurs twice" : "does not exist";
    throw Error(
      "This time " +
        issue +
        " in " +
        profileZone +
        ". Choose another time, or clear this field and switch to UTC.",
    );
  }
  return new Date([...matches][0]).toISOString();
}

zoneSelect.onchange = () => {
  const inputs = [
    ...document.querySelectorAll(
      "#editor .at, #editor .until, #editor .through, #pause",
    ),
  ];
  try {
    const instants = inputs.map(readInstant);
    profileZone = zoneSelect.value;
    inputs.forEach((input, i) => showInstant(input, instants[i]));
    el("saved").textContent = "Time zone changed · Save profile to apply";
  } catch (e) {
    zoneSelect.value = profileZone;
    el("saved").textContent = e.message;
  }
};

let editOrder = 0;
function row(list, data) {
  const r = node("div", "");
  r.className = "entry";
  r.order = ++editOrder;
  r.oninput = () => {
    r.order = ++editOrder;
  };
  if (data.every) data = { ...data, through: data.through || "" };
  const fields = {};
  if (list === "entries" && "targetC" in data) {
    const endKey = data.days ? "end" : "until";
    data = { ...data, [endKey]: data[endKey] || "" };
  }
  for (const [k, v] of Object.entries(data)) {
    const label = node(
      "label",
      {
        targetC: "°C",
        days: "Days",
        at: "Date and time",
        time: "Time",
        start: "Start",
        end: list === "entries" ? "End (optional)" : "End",
        until: "End date and time (optional)",
        action: "Action",
        every: "Repeat every",
        unit: "Unit",
        through: "Repeat through (optional)",
      }[k],
    );
    const f = node(["action", "unit"].includes(k) ? "select" : "input", "");
    f.className = k;
    if (k === "unit") {
      for (const unit of ["minutes", "hours", "days", "weeks", "months"])
        f.add(new Option(unit, unit));
      f.value = v;
    } else if (k === "action") {
      f.add(new Option("Start", "start"));
      f.add(new Option("Stop", "stop"));
      f.value = v;
    } else {
      f.required = !(
        list !== "windows" && ["end", "until", "through"].includes(k)
      );
      f.type = ["targetC", "every"].includes(k)
        ? "number"
        : ["time", "start", "end"].includes(k)
          ? "time"
          : "text";
      if (["at", "until", "through"].includes(k)) {
        f.type = "datetime-local";
        showInstant(f, v);
      } else f.value = String(v);
      if (k === "days") f.pattern = "[0-6](,[0-6])*";
    }
    if (k === "every") {
      f.min = "1";
      f.max = "999999";
    }
    fields[k] = f;
    label.append(f);
    r.append(label);
  }
  r.read = () =>
    Object.fromEntries(
      Object.entries(fields)
        .filter(([, f]) => f.required || f.value)
        .map(([k, f]) => [
          k,
          k === "days"
            ? f.value.split(",").map(Number)
            : ["targetC", "every"].includes(k)
              ? f.valueAsNumber
              : ["at", "until", "through"].includes(k)
                ? readInstant(f)
                : f.value,
        ]),
    );
  const remove = node("button", "Remove");
  remove.type = "button";
  remove.onclick = () => {
    dirty = true;
    r.remove();
  };
  r.append(remove);
  el(list).append(r);
  dirty = true;
  return r;
}
const week = [0, 1, 2, 3, 4, 5, 6];
el("add").onclick = () =>
  row("entries", { days: week, time: "07:00", targetC: 20 });
el("once").onclick = () => row("entries", { at: "", targetC: 20 });
el("weeklyPower").onclick = () =>
  row("entries", { days: week, time: "07:00", action: "stop" });
el("oncePower").onclick = () => row("entries", { at: "", action: "stop" });
el("repeatPower").onclick = () =>
  row("entries", { at: "", action: "stop", every: 1, unit: "weeks" });
el("runPeriod").onclick = () => {
  const start = row("entries", { at: "", action: "start" });
  start.stopRow = row("entries", { at: "", action: "stop" });
};
el("addWindow").onclick = () =>
  row("windows", { days: week, start: "07:00", end: "12:00" });
el("activateWeekly").onclick = () =>
  row("calendar", { days: week, time: "07:00" });
el("activateDate").onclick = () => row("calendar", { at: "" });
el("activateRepeat").onclick = () =>
  row("calendar", { at: "", every: 1, unit: "weeks" });
el("editor").oninput = () => {
  dirty = true;
};
function renderProfile(p, calendar = []) {
  new Intl.DateTimeFormat("en", { timeZone: p.zone });
  if (!zones.has(p.zone)) {
    zones.add(p.zone);
    zoneSelect.add(new Option(p.zone, p.zone));
  }
  profileZone = zoneSelect.value = p.zone;
  el("enabled").checked = p.enabled;
  showInstant(el("pause"), p.overrideUntil);
  for (const k of ["entries", "windows", "calendar"]) {
    el(k).replaceChildren();
    (k === "calendar" ? calendar : p[k]).forEach((v) => row(k, v));
  }
  spec = p;
  dirty = false;
  el("saved").textContent = "Revision " + (library?.revision ?? p.revision);
  controls();
}
function editProfile(name) {
  const item = library.items.find((i) => i.name === name);
  editing = name;
  el("profileChoice").value = name;
  renderProfile(item.profile, item.calendar);
}
async function profile(name = null) {
  const id = selected,
    version = ++loading,
    named = !!device?.activeProfile;
  spec = null;
  library = null;
  controls();
  try {
    const p = await get(api + "/" + id + (named ? "/profiles" : "/profile"));
    if (version !== loading || id !== selected) return;
    el("library").hidden = el("activationSection").hidden = !named;
    if (named) {
      library = p;
      el("profileChoice").replaceChildren(
        ...p.items.map(
          (i) =>
            new Option(
              i.name + (i.name === p.active ? " (active)" : ""),
              i.name,
            ),
        ),
      );
      el("activeProfile").textContent = "Active profile · " + p.active;
      el("newName").value = "";
      editProfile(name || p.active);
      savedTrace(p.items.find((i) => i.name === p.active).profile);
    } else {
      renderProfile(p);
      savedTrace(p);
    }
  } catch {
    if (version !== loading || id !== selected) return;
    el("plan").textContent = "Saved schedule unavailable";
    el("saved").textContent = "Profile unavailable";
  }
  controls();
}
let editing = "";
el("profileChoice").onchange = () => {
  if (dirty && !confirm("Discard unsaved changes?")) {
    el("profileChoice").value = editing;
    return;
  }
  editProfile(el("profileChoice").value);
};
function libraryCommand(action, extra = {}) {
  if (!library) return;
  put(
    "profiles",
    {
      revision: library.revision,
      action,
      name: el("profileChoice").value,
      ...extra,
    },
    el("saved"),
  );
}
el("activateProfile").onclick = () => {
  if (dirty) {
    el("saved").textContent = "Save or reload your changes before activating.";
    return;
  }
  libraryCommand("activate");
};
el("deleteProfile").onclick = () => {
  if (confirm("Delete " + editing + " and its activation calendar?"))
    libraryCommand("delete");
};
function createProfile(profile) {
  const name = el("newName").value.trim();
  if (
    !name ||
    library.items.some((i) => i.name.toLowerCase() === name.toLowerCase())
  ) {
    el("saved").textContent = "Choose a unique profile name.";
    return;
  }
  libraryCommand("create", { name, profile, calendar: [] });
}
el("newProfile").onclick = () => {
  if (!dirty || confirm("Discard unsaved changes?"))
    createProfile({
      revision: 0,
      zone: profileZone,
      enabled: false,
      entries: [],
      windows: [],
      overrideUntil: null,
    });
};

el("editor").onsubmit = (e) => {
  e.preventDefault();
  if (!spec) return;
  const values = (k) =>
    [...el(k).children].sort((a, b) => a.order - b.order).map((r) => r.read());
  try {
    for (const r of el("entries").children) {
      if (
        r.stopRow &&
        (!r.stopRow.isConnected ||
          r.read().action !== "start" ||
          r.stopRow.read().action !== "stop" ||
          Date.parse(r.stopRow.read().at) <= Date.parse(r.read().at))
      )
        throw Error("Choose a stop after the start for the dated run.");
    }
    const entries = values("entries");
    for (const e of [...entries, ...values("calendar")]) {
      if (
        (e.through && Date.parse(e.through) < Date.parse(e.at)) ||
        (e.until && Date.parse(e.until) <= Date.parse(e.at)) ||
        (e.end && e.end === e.time)
      )
        throw Error("Choose a valid end after the start.");
      if (
        e.action &&
        el("enabled").checked &&
        !device.capabilities.operations.includes(e.action)
      )
        throw Error("This heater does not permit " + e.action + ".");
    }
    const updated = {
      revision: spec.revision,
      zone: el("zone").value,
      enabled: el("enabled").checked,
      entries,
      windows: values("windows"),
      overrideUntil: readInstant(el("pause")),
    };
    if (!library) put("profile", updated, el("saved"));
    else if (e.submitter === el("copyProfile")) createProfile(updated);
    else
      libraryCommand("save", {
        profile: updated,
        calendar: values("calendar"),
      });
  } catch (e) {
    el("saved").textContent = e.message;
  }
};
el("reload").onclick = () => profile();
function savedTrace(p) {
  const plan = el("plan");
  plan.replaceChildren(
    node(
      "h3",
      "Saved schedule · " +
        (p.enabled ? "Enabled" : "Disabled") +
        " · " +
        p.zone,
    ),
  );
  if (!p.entries.length) {
    plan.append(node("small", "No saved changes"));
    return;
  }
  plan.append(
    node(
      "small",
      "Planned settings only. Check recent commands for execution.",
    ),
  );
  if (p.overrideUntil && Date.parse(p.overrideUntil) > Date.now())
    plan.append(
      node(
        "p",
        "Paused until " +
          wallTime(Date.parse(p.overrideUntil), p.zone).replace("T", " "),
      ),
    );
  if (p.windows.length)
    plan.append(
      node("p", "Schedule windows apply. Changes outside them are skipped."),
    );
  const label = (e) =>
    e.action ? (e.action === "start" ? "Start" : "Stop") : e.targetC + " °C";
  const date = (t) => wallTime(Date.parse(t), p.zone).replace("T", " ");
  const periods = p.entries.filter((e) => e.days && (e.action || e.end));
  if (periods.length) plan.append(node("h4", "Weekly periods and power"));
  for (const e of periods)
    plan.append(
      node(
        "div",
        e.days
          .map((i) => ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][i])
          .join(", ") +
          " · " +
          e.time +
          (e.end ? " – " + e.end + (e.end < e.time ? " (+1 day)" : "") : "") +
          " · " +
          label(e),
      ),
    );
  const weekly = p.entries
    .filter((e) => e.days && !e.action && !e.end)
    .sort((a, b) => a.time.localeCompare(b.time));
  const groups = new Map();
  for (const day of week) {
    const changes = weekly.filter((e) => e.days.includes(day));
    if (!changes.length) continue;
    const key = JSON.stringify(changes.map((e) => [e.time, e.targetC]));
    if (!groups.has(key)) groups.set(key, { changes, days: [] });
    groups
      .get(key)
      .days.push(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][day]);
  }
  for (const { changes, days } of groups.values()) {
    const label = days.length === 7 ? "Every day" : days.join(", ");
    const description = changes
      .map((e) => e.time + " · " + e.targetC + " °C")
      .join("   /   ");
    plan.append(node("h4", label));
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 720 90");
    svg.setAttribute("aria-hidden", "true");
    const values = changes.map((e) => e.targetC);
    const low = Math.min(...values),
      high = Math.max(...values);
    let path = "";
    for (const change of changes) {
      const [hour, minute] = change.time.split(":").map(Number);
      const x = hour * 30 + minute / 2;
      const y =
        high === low ? 45 : 8 + ((high - change.targetC) * 74) / (high - low);
      path += path ? " H" + x + " V" + y : "M" + x + " " + y;
    }
    const line = document.createElementNS(svg.namespaceURI, "path");
    line.setAttribute("d", path + " H720");
    line.setAttribute("vector-effect", "non-scaling-stroke");
    svg.append(line);
    const axis = node("div", "");
    for (const time of ["00:00", "06:00", "12:00", "18:00", "24:00"])
      axis.append(node("small", time));
    plan.append(svg, axis, node("p", description));
  }
  const once = p.entries
    .filter((e) => e.at)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  if (once.length) plan.append(node("h4", "Dated changes"));
  for (const e of once)
    plan.append(
      node(
        "div",
        date(e.at) +
          (e.until ? " – " + date(e.until) : "") +
          " · " +
          label(e) +
          (e.every
            ? " · Every " +
              (e.every === 1 ? e.unit.slice(0, -1) : e.every + " " + e.unit) +
              (e.through ? " through " + date(e.through) : "")
            : ""),
      ),
    );
}
function scheduledCommand(d) {
  return d.requestId?.startsWith("sched_" + selected + "_");
}
function commandTime(d) {
  // A missed command can be recorded hours after its scheduled time.
  return scheduledCommand(d)
    ? Date.parse(d.expiresAt) - 60000
    : Date.parse(d.finishedAt);
}
function charts() {
  if (el("view-history").hidden) return;
  el("charts").replaceChildren();
  const start = Date.parse(samplesHistory.at(0)?.observedAt),
    end = Date.parse(samplesHistory.at(-1)?.observedAt);
  el("range").textContent = isFinite(start)
    ? new Date(start).toLocaleString() +
      " – " +
      new Date(end).toLocaleTimeString()
    : "No samples";
  for (const [key, name] of Object.entries({
    targetC: "Target °C",
    gear: "Gear",
    bodyC: "Body °C",
    ambientC: "Ambient °C",
    supplyV: "Supply V",
  })) {
    const samples = samplesHistory.filter((s) => Number.isFinite(s[key]));
    const points =
      key === "targetC"
        ? scheduledHistory.filter(
            (d) => commandTime(d) >= start && commandTime(d) <= end,
          )
        : [];
    if (!samples.length && !points.length) continue;
    const values = [
        ...samples.map((s) => s[key]),
        ...points.map((d) => d.value),
      ],
      lo = Math.min(...values),
      hi = Math.max(...values);
    const fmt = key === "gear" ? gear : String;
    const observed = samples.map((s) => s[key]);
    const label =
      name +
      " · " +
      (observed.length
        ? fmt(Math.min(...observed)) + " – " + fmt(Math.max(...observed))
        : "No readings");
    const c = node("canvas", "");
    c.setAttribute("aria-label", label);
    el("charts").append(node("small", label), c);
    const w = c.clientWidth,
      h = 94;
    c.width = w * 2;
    c.height = h * 2;
    const ctx = c.getContext("2d");
    ctx.scale(2, 2);
    ctx.strokeStyle = "#7be5d2";
    ctx.lineWidth = 2;
    let last = 0,
      prev = 0;
    for (const s of samplesHistory) {
      const t = Date.parse(s.observedAt),
        x = ((t - start) / (end - start || 1)) * (w - 3) + 1,
        y = hi === lo ? h / 2 : 8 + ((hi - s[key]) / (hi - lo)) * (h - 16);
      if (!Number.isFinite(s[key])) {
        last = 0;
        continue;
      }
      if (!last || t - last > 7000) {
        ctx.moveTo(x, y);
        ctx.lineTo(x + 1, y);
      } else {
        ctx.lineTo(x, prev);
        ctx.lineTo(x, y);
      }
      last = t;
      prev = y;
    }
    ctx.stroke();
    if (points.length) {
      for (const d of points) {
        const x = ((commandTime(d) - start) / (end - start || 1)) * (w - 3) + 1;
        const y =
          hi === lo ? h / 2 : 8 + ((hi - d.value) / (hi - lo)) * (h - 16);
        ctx.fillStyle = d.status === "verified" ? "#ffda9a" : "#ff8989";
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      el("charts").append(
        node(
          "small",
          "Scheduled changes · Gold = verified · Red = unverified or missed",
        ),
      );
    }
  }
}
async function readHealth(id) {
  try {
    const events = await get(api + "/" + id + "/health");
    if (id !== selected) return;
    el("healthLog").replaceChildren(
      ...events
        .slice(0, 8)
        .map((e) =>
          node(
            "li",
            new Date(e.at).toLocaleString() +
              " · " +
              e.event.replaceAll("_", " "),
          ),
        ),
    );
  } catch {
    if (id === selected)
      el("healthLog").replaceChildren(node("li", "Health history unavailable"));
  }
}
async function readHistory() {
  if (!selected) return;
  const id = selected;
  if (device?.health) readHealth(id);
  try {
    const logs = await get(api + "/" + id + "/history");
    if (id !== selected) return;
    scheduledHistory = logs
      .filter(
        (e) =>
          e.type === "command" &&
          e.data.operation === "setTargetC" &&
          scheduledCommand(e.data) &&
          e.data.status !== "pending",
      )
      .map((e) => e.data);
    samplesHistory = logs
      .filter((e) => e.type === "snapshot" && e.data.connected)
      .map((e) => e.data);
    charts();
    el("log").replaceChildren(
      ...logs
        .filter((e) => e.type === "command" && e.data.status !== "pending")
        .reverse()
        .slice(0, 8)
        .map(({ data: d }) =>
          node(
            "li",
            (scheduledCommand(d)
              ? "Scheduled · " + new Date(commandTime(d)).toLocaleString()
              : d.finishedAt) +
              " · " +
              d.operation +
              " " +
              d.value +
              " · " +
              d.status +
              " · " +
              d.reason,
          ),
        ),
    );
  } catch {
    if (id === selected) el("range").textContent = "History unavailable";
  }
}
function load() {
  el("temperature").value = device.targetC ?? "";
  const [min, max] = device.capabilities.gearRange || [1, 1];
  el("level").replaceChildren(
    ...Array.from(
      { length: max - min + 1 },
      (_, i) => new Option(gear(min + i), String(min + i)),
    ),
  );
  el("level").value = String(device.gear || min);
  el("result").textContent = "";
  el("log").replaceChildren();
  scheduledHistory = [];
  samplesHistory = [];
  charts();
  profile();
  readHistory();
}
function clearSelection(id) {
  targetDraft = gearDraft = false;
  resetOverview();
  el("healthUnavailable").hidden = false;
  el("healthPanel").hidden = true;
  el("healthLog").replaceChildren();
  resetCycleForm();
  selected = id;
  canWrite = false;
  device = spec = library = null;
  dirty = false;
  el("library").hidden = el("activationSection").hidden = true;
  el("calendar").replaceChildren();
  loading++;
  scheduledHistory = [];
  samplesHistory = [];
  charts();
  for (const key of [
    "log",
    "plan",
    "measurements",
    "level",
    "entries",
    "windows",
    "saved",
    "result",
  ])
    el(key).replaceChildren();
  for (const key of ["temperature", "zone", "pause"]) el(key).value = "";
  el("enabled").checked = false;
  el("link").textContent = "Loading heater…";
  controls();
}
el("device").onchange = () => clearSelection(el("device").value);
window.addEventListener("resize", charts);
refresh();
