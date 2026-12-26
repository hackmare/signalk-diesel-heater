import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { metadata, type PathInfo } from "./metadata";
import { getOpenApi } from "./openapi";

type Health = {
  event: string;
  at: string;
  controllerStartedAt: string;
  controllerRestarts: number;
  bluetoothState: string | null;
  bluetoothRestarts: number;
  bluetoothRestartAt: string | null;
  reconnections: number;
  reconnectedAt: string | null;
  lastIssue: string | null;
  lastIssueAt: string | null;
};
type Snapshot = {
  health?: Health;
  heaterId: string;
  apiVersion: number;
  observedAt: string | null;
  linkIssue?: string | null;
  consecutiveFailures?: number;
  maintenance?: {
    runningSeconds: number;
    phase: string;
    reminderDue?: boolean;
    lastCleanedAt: string | null;
  };
  connected: boolean;
  state: string;
  fault: number | null;
  capabilities: { operations: string[]; simulated: boolean };
  [key: string]: unknown;
};
type Options = {
  port?: number;
  allowControl?: boolean;
  heaterNames?: { heaterId: string; name: string }[];
};
type Result = {
  state: "COMPLETED" | "PENDING";
  statusCode?: number;
  message?: string;
};
type Put = (
  context: string,
  path: string,
  value: unknown,
  done: (r: Result) => void,
) => Result;
type App = {
  setDefaultMetadata?(path: string, value: PathInfo): Promise<boolean>;
  handleMessage(id: string, delta: unknown): void;
  registerPutHandler(context: string, path: string, handler: Put): void;
  setPluginStatus(value: string): void;
  setPluginError(value: string): void;
};
type Router = {
  get(
    path: string,
    handler: (
      req: { params: { id: string } },
      res: { status(code: number): { json(data: unknown): void } },
    ) => void,
  ): void;
};
class RevisionConflict extends Error {}
const id = "signalk-diesel-heater";
const fields: Record<string, keyof typeof metadata> = {
  activeProfile: "activeProfile",
  ambientC: "ambientTemperature",
  targetC: "targetTemperature",
  bodyC: "bodyTemperature",
  supplyV: "supplyVoltage",
  gear: "gear",
  state: "state",
  mode: "mode",
  autoStartStop: "autoStartStop",
  fault: "fault",
};
function linkMessage(s: Snapshot) {
  switch (s.linkIssue) {
    case "discovery_start_timeout":
      return "Bluetooth discovery stalled during startup";
    case "discovery_stop_timeout":
      return "Bluetooth discovery stalled during shutdown";
    case "discovery_start_failed":
      return "Bluetooth discovery failed to start";
    case "discovery_stop_failed":
      return "Bluetooth discovery failed to stop";
    case "device_not_seen":
      return "Scan completed without detecting this heater";
    case "authentication_failed":
      return "Heater authentication failed";
    case "write_capacity":
      return "Bluetooth write capacity insufficient";
    case "write_failed":
      return "Bluetooth write failed";
    case "keepalive_failed":
      return "Heater status request failed";
    case "stale_telemetry":
      return "Delayed Bluetooth telemetry";
    case "notification_overflow":
      return "Bluetooth notification queue full";
    case "binding_mismatch":
      return "Configured heater identity mismatch";
    case "service_mismatch":
      return "Unexpected Bluetooth services";
    case "link_lost":
      return "Heater Bluetooth link lost";
    case "connect_timeout":
      return "Heater connection timed out";
    case "connect_failed":
      return "Heater connection failed";
    case "telemetry_timeout":
      return "Heater telemetry timed out";
    case "telemetry_failed":
      return "Heater telemetry interrupted";
    default:
      return "Heater disconnected";
  }
}
const actions: Record<string, string> = {
  targetTemperature: "setTargetC",
  mode: "setMode",
  gear: "setGear",
  autoStartStop: "setAutoStartStop",
  start: "start",
  stop: "stop",
  profile: "profile",
  profiles: "profiles",
  maintenance: "maintenance",
};
const valid = (key: string) =>
  typeof key === "string" && /^[a-z][a-z0-9_]{0,47}$/.test(key);
function plugin(app: App) {
  let endpoint = "",
    headers: Record<string, string> = {};
  let lifetime: AbortController | undefined,
    socket: WebSocket | undefined,
    timer: ReturnType<typeof setTimeout> | undefined;
  let writable = false,
    healthy = false;
  const restartNotices = new Map<string, { until: number; message: string }>();
  const names = new Map<string, string>();
  const devices = new Map<string, Snapshot>(),
    registered = new Set<string>();
  async function request(path: string, method = "GET", body?: unknown) {
    if (!lifetime || lifetime.signal.aborted) throw Error("Inactive");
    const response = await fetch(endpoint + "/v1/" + path, {
      method,
      headers,
      redirect: "error",
      signal: AbortSignal.any([
        lifetime.signal,
        AbortSignal.timeout(
          method === "PUT" && path.endsWith("/maintenance") ? 40000 : 12000,
        ),
      ]),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 409 && method === "PUT") {
      await response.body?.cancel();
      throw new RevisionConflict();
    }
    if (!response.ok) throw Error("Controller HTTP " + response.status);
    return response.json() as Promise<any>;
  }
  function register(key: string, prefix: string) {
    if (!writable || registered.has(key)) return;
    registered.add(key);
    for (const [field, operation] of Object.entries(actions)) {
      app.registerPutHandler(
        "vessels.self",
        prefix + field,
        (_context, _path, value, done) => {
          const snapshot = devices.get(key);
          const fail = (statusCode: number, message: string): Result => ({
            state: "COMPLETED",
            statusCode,
            message,
          });
          if (!writable || !healthy || !snapshot?.connected)
            return fail(503, "Device unavailable");
          const record = ["maintenance", "profile", "profiles"].includes(
            operation,
          );
          if (operation === "maintenance" && !snapshot.maintenance)
            return fail(403, "Controller upgrade required");
          if (!record && !snapshot.capabilities.operations.includes(operation))
            return fail(403, "Control disabled");
          if (operation === "setTargetC") {
            if (typeof value !== "number" || !Number.isFinite(value))
              return fail(400, "Expected Kelvin");
            const c = value - 273.15;
            if (Math.abs(c - Math.round(c)) > 1e-6)
              return fail(400, "Whole degrees Celsius only");
            value = Math.round(c);
          }
          const path = "heaters/" + key + "/";
          const action = record
            ? request(path + operation, "PUT", value)
            : request(path + "commands", "POST", {
                requestId: randomUUID(),
                expiresAt: new Date(Date.now() + 10000).toISOString(),
                operation,
                value,
              });
          action.then(
            (r) => {
              if (record || r.status === "verified")
                done({ state: "COMPLETED", statusCode: 200 });
              else
                done(
                  fail(
                    r.status === "rejected" ? 409 : 502,
                    r.reason || "Unverified response",
                  ),
                );
            },
            (err: unknown) =>
              done(
                operation === "maintenance"
                  ? fail(
                      err instanceof RevisionConflict ? 409 : 502,
                      "Cycle unconfirmed. Check the physical heater immediately.",
                    )
                  : err instanceof RevisionConflict
                    ? fail(
                        409,
                        "Profile changed. Reload saved before editing again.",
                      )
                    : fail(
                        502,
                        "Controller request failed. Check state before retrying.",
                      ),
              ),
          );
          return { state: "PENDING" };
        },
      );
    }
  }
  // The server persists these defaults. Serialize requests and leave operator overrides intact.
  let metadataQueue = Promise.resolve();
  function describe(key: string, prefix: string) {
    const scope = lifetime;
    if (!scope || !app.setDefaultMetadata) return;
    metadataQueue = metadataQueue
      .then(async () => {
        for (const [name, info] of Object.entries(metadata)) {
          if (scope.signal.aborted) return;
          await app.setDefaultMetadata?.(prefix + name, {
            ...info,
            displayName:
              (names.has(key) ? names.get(key) + " (" + key + ")" : key) +
              " · " +
              info.displayName,
          });
        }
      })
      .catch(() => {
        if (!scope.signal.aborted)
          app.setPluginError("Unable to set heater metadata for " + key);
      });
  }
  function publish(s: Snapshot, controllerLost = false) {
    if (!valid(s.heaterId) || s.apiVersion !== 1)
      throw Error("Unexpected snapshot");
    const key = s.heaterId,
      prefix = "environment.heaters." + key + ".";
    if (!devices.has(key)) describe(key, prefix);
    const previous = devices.get(key)?.health;
    const h = s.health;
    const notices = [];
    if (h && !controllerLost) {
      if (
        h.controllerRestarts &&
        (previous
          ? previous.controllerRestarts < h.controllerRestarts
          : Date.now() - Date.parse(h.controllerStartedAt) < 60000)
      )
        notices.push("Controller restarted");
      if (
        h.bluetoothRestartAt &&
        (previous
          ? previous.bluetoothRestarts < h.bluetoothRestarts
          : Date.now() - Date.parse(h.bluetoothRestartAt) < 60000)
      )
        notices.push("Bluetooth service restarted");
      if (notices.length)
        restartNotices.set(key, {
          until: Date.now() + 60000,
          message: notices.join(" · "),
        });
    }
    devices.set(key, s);
    register(key, prefix);
    const values: Array<{ path: string; value: unknown }> = [
      { path: prefix + "linkIssue", value: s.linkIssue ?? null },
      {
        path: prefix + "consecutiveFailures",
        value: s.consecutiveFailures ?? null,
      },
      {
        path: prefix + "controllerStartedAt",
        value: h?.controllerStartedAt ?? null,
      },
      {
        path: prefix + "controllerRestarts",
        value: h?.controllerRestarts ?? null,
      },
      { path: prefix + "bluetoothState", value: h?.bluetoothState ?? null },
      {
        path: prefix + "bluetoothRestarts",
        value: h?.bluetoothRestarts ?? null,
      },
      {
        path: prefix + "bluetoothRestartAt",
        value: h?.bluetoothRestartAt ?? null,
      },
      { path: prefix + "reconnections", value: h?.reconnections ?? null },
      { path: prefix + "reconnectedAt", value: h?.reconnectedAt ?? null },
      { path: prefix + "lastIssue", value: h?.lastIssue ?? null },
      { path: prefix + "lastIssueAt", value: h?.lastIssueAt ?? null },
      { path: prefix + "lastHealthEvent", value: h?.event ?? null },
      { path: prefix + "lastHealthAt", value: h?.at ?? null },
      { path: prefix + "connected", value: s.connected },
      { path: prefix + "lastObserved", value: s.observedAt },
    ];
    for (const [name, path] of Object.entries(fields)) {
      const raw = s[name];
      const value = !s.connected
        ? null
        : name.endsWith("C") && typeof raw === "number"
          ? raw + 273.15
          : (raw ?? null);
      values.push({ path: prefix + path, value });
    }
    values.push(
      {
        path: prefix + "observedRunTime",
        value: s.maintenance?.runningSeconds ?? null,
      },
      {
        path: prefix + "lastCleaned",
        value: s.maintenance?.lastCleanedAt ?? null,
      },
      {
        path: prefix + "cleaningDue",
        value: s.maintenance?.reminderDue ?? null,
      },
      { path: prefix + "cleaningPhase", value: s.maintenance?.phase ?? null },
    );
    const notice = restartNotices.get(key);
    if (notice && notice.until <= Date.now()) restartNotices.delete(key);
    const issue =
      h?.bluetoothState === "down"
        ? "Bluetooth service stopped"
        : h?.bluetoothState === "unknown"
          ? "Bluetooth service status unavailable"
          : h?.lastIssue &&
              h.event === h.lastIssue &&
              [
                "write_failed",
                "write_capacity",
                "command_timeout",
                "command_failed",
                "disconnect_failed",
              ].includes(h.lastIssue) &&
              h.lastIssueAt &&
              Date.now() - Date.parse(h.lastIssueAt) < 60000
            ? h.lastIssue.replaceAll("_", " ")
            : null;
    const detail = [issue, restartNotices.get(key)?.message]
      .filter(Boolean)
      .join(" · ");
    values.push({
      path: "notifications.environment.heaterHealth." + key,
      value: detail
        ? { state: "alert", method: ["visual"], message: key + " · " + detail }
        : null,
    });
    const problem =
      s.maintenance?.phase === "check"
        ? "Check the physical heater now. HH10 may still be active."
        : controllerLost
          ? "Controller disconnected"
          : !s.connected
            ? linkMessage(s)
            : s.state === "fault"
              ? "Heater fault " + s.fault
              : null;
    values.push({
      path: "notifications.environment.heaters." + key,
      value: problem
        ? { state: "alert", method: ["visual"], message: key + " · " + problem }
        : null,
    });
    app.handleMessage(id, { updates: [{ values }] });
  }
  function connect(scope: AbortController) {
    if (scope.signal.aborted) return;
    const stream = new WebSocket(
      endpoint.replace("http:", "ws:") + "/v1/events",
      { headers, handshakeTimeout: 5000 },
    );
    socket = stream;
    let seq: number | undefined;
    let active = false;
    const backlog = new Map<string, Snapshot>();
    const healthBacklog = new Map<string, Health>();
    function receive(text: string) {
      const event = JSON.parse(text);
      if (seq !== undefined && event.sequence !== seq + 1)
        throw Error("Event gap");
      seq = event.sequence;
      if (event.type === "health") {
        const current = devices.get(event.heaterId);
        if (active && current) publish({ ...current, health: event.data });
        else healthBacklog.set(event.heaterId, event.data);
      }
      if (active && event.type === "maintenance") {
        const current = devices.get(event.heaterId);
        if (current) publish({ ...current, maintenance: event.data });
      }
      if (event.type === "snapshot") {
        if (active) publish(event.data);
        else backlog.set(event.data.heaterId, event.data);
      }
      if (
        event.type === "command" &&
        ["unknown", "failed", "rejected", "missed"].includes(event.data.status)
      )
        app.setPluginError(event.heaterId + " command " + event.data.status);
    }
    stream.on("message", (raw) => {
      if (scope.signal.aborted) return;
      try {
        receive(raw.toString());
      } catch {
        stream.terminate();
      }
    });
    // A half-open socket may never send a close event. Probe only the local
    // controller. A missing pong goes through the normal reconnect path.
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let awaitingPong = false;
    stream.on("pong", () => {
      awaitingPong = false;
    });
    stream.on("open", async () => {
      heartbeat = setInterval(() => {
        if (stream.readyState !== WebSocket.OPEN) return;
        if (awaitingPong) {
          stream.terminate();
          return;
        }
        awaitingPong = true;
        stream.ping();
      }, 5000);
      heartbeat.unref();
      try {
        const all: Snapshot[] = await request("heaters");
        if (
          scope.signal.aborted ||
          stream !== socket ||
          stream.readyState !== WebSocket.OPEN
        )
          return;
        const current = new Map(all.map((s) => [s.heaterId, s]));
        if (current.size !== all.length) throw Error("Duplicate heater ID");
        for (const [key, s] of backlog) {
          const previous = current.get(key);
          if (
            !previous?.observedAt ||
            !s.observedAt ||
            Date.parse(s.observedAt) >= Date.parse(previous.observedAt)
          )
            current.set(key, s);
        }
        backlog.clear();
        for (const [key, health] of healthBacklog) {
          const s = current.get(key);
          if (s && (!s.health || health.at >= s.health.at)) s.health = health;
        }
        healthBacklog.clear();
        for (const key of devices.keys())
          if (!current.has(key)) {
            devices.delete(key);
            restartNotices.delete(key);
            app.handleMessage(id, {
              updates: [
                {
                  values: [
                    {
                      path: "notifications.environment.heaterHealth." + key,
                      value: null,
                    },
                    {
                      path: "notifications.environment.heaters." + key,
                      value: null,
                    },
                  ],
                },
              ],
            });
          }
        current.forEach((s) => publish(s));
        active = healthy = true;
        app.setPluginStatus(devices.size + " configured heaters");
      } catch {
        stream.terminate();
      }
    });
    stream.on("error", () => stream.terminate());
    stream.on("close", () => {
      clearInterval(heartbeat);
      if (scope.signal.aborted) return;
      healthy = false;
      for (const s of devices.values())
        publish({ ...s, connected: false }, true);
      app.setPluginError("Controller disconnected");
      timer = setTimeout(() => connect(scope), 3000);
    });
  }
  function stop() {
    lifetime?.abort();
    clearTimeout(timer);
    socket?.terminate();
    healthy = writable = false;
    registered.clear();
    devices.clear();
    restartNotices.clear();
    names.clear();
  }
  return {
    id,
    name: "Diesel heaters",
    description:
      "Monitor diesel heaters and manage thermostat profiles through the local controller.",
    getOpenApi,
    schema: {
      type: "object",
      title: "Diesel heater connection",
      description:
        "Run diesel-heater-controller on the same loopback network and set DIESEL_HEATER_TOKEN in the Signal K server environment.",
      properties: {
        heaterNames: {
          type: "array",
          title: "Heater display names",
          description:
            "Optional labels for controller IDs. All configured heaters appear even without labels.",
          default: [],
          items: {
            type: "object",
            required: ["heaterId", "name"],
            properties: {
              heaterId: {
                type: "string",
                pattern: "^[a-z][a-z0-9_]{0,47}$",
                title: "Controller heater ID",
              },
              name: { type: "string", minLength: 1, title: "Display name" },
            },
          },
        },
        port: {
          title: "Local controller port",
          description:
            "TCP port of the controller at 127.0.0.1. Match the port in its private configuration.",
          type: "integer",
          default: 8765,
          minimum: 1,
          maximum: 65535,
        },
        allowControl: {
          type: "boolean",
          title: "Enable heater controls and schedule editing",
          description:
            "Allow authorized Signal K clients to request changes. Test with the simulator first. A target change may trigger automatic ignition.",
          default: false,
        },
      },
    },
    start(options: Options = {}) {
      stop();
      const token = process.env.DIESEL_HEATER_TOKEN;
      if (!token || token.length < 32) {
        app.setPluginError(
          "Set DIESEL_HEATER_TOKEN in the Signal K environment",
        );
        return;
      }
      const labels = options.heaterNames ?? [];
      if (!Array.isArray(labels))
        return app.setPluginError("Expected a list of heater names");
      for (const item of labels) {
        if (
          !valid(item?.heaterId) ||
          names.has(item.heaterId) ||
          typeof item.name !== "string" ||
          !item.name.trim()
        ) {
          app.setPluginError(
            "Use unique heater IDs and nonempty display names",
          );
          return;
        }
        names.set(item.heaterId, item.name.trim());
      }
      const port = options.port ?? 8765;
      if (!Number.isInteger(port) || port < 1 || port > 65535)
        throw Error("Invalid port");
      endpoint = "http://127.0.0.1:" + port;
      headers = {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      };
      writable = options.allowControl === true;
      lifetime = new AbortController();
      connect(lifetime);
    },
    stop,
    registerWithRouter(router: Router) {
      router.get("/heaters", (_, res) =>
        res.status(200).json({
          writable,
          healthy,
          heaters: [...devices.values()].map((s) => ({
            ...s,
            ...(names.has(s.heaterId)
              ? { displayName: names.get(s.heaterId) }
              : {}),
            ...(!s.connected
              ? {
                  linkMessage: healthy
                    ? linkMessage(s)
                    : "Controller disconnected",
                }
              : {}),
          })),
        }),
      );
      for (const name of ["history", "health", "profile", "profiles"]) {
        router.get("/heaters/:id/" + name, async (req, res) => {
          const key = req.params.id;
          if (!devices.has(key)) return res.status(404).json({});
          try {
            res
              .status(200)
              .json(
                await request(
                  "heaters/" +
                    key +
                    "/" +
                    name +
                    (name === "history" ? "?limit=900" : ""),
                ),
              );
          } catch {
            res.status(503).json({});
          }
        });
      }
    },
  };
}
export = plugin;
