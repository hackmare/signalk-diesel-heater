// Signal K mounts these read routes below /plugins/<plugin id>.
// Device commands are separate Signal K actions, never plugin HTTP writes.
const ref = (name: string) => ({ $ref: "#/components/schemas/" + name });
const array = (items: object) => ({ type: "array", items });
const json = (description: string, schema: object) => ({
  description,
  content: { "application/json": { schema } },
});
const device = {
  in: "path",
  name: "id",
  required: true,
  description: "Logical heater ID returned by listHeaters",
  schema: { type: "string", pattern: "^[a-z][a-z0-9_]{0,47}$" },
};
const errors = {
  "404": { description: "Unknown heater ID" },
  "503": { description: "Local controller unavailable or request failed" },
};
const measurement = (description: string) => ({
  type: "number",
  nullable: true,
  description,
});
const targetC = {
  type: "integer",
  minimum: 0,
  maximum: 40,
  description: "Target in degrees Celsius, subject to device limits.",
};
const days = {
  ...array({ type: "integer", minimum: 0, maximum: 6 }),
  minItems: 1,
  description: "Monday is 0 and Sunday is 6.",
};
const time = { type: "string", pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" };
const action = { type: "string", enum: ["start", "stop"] };
const every = { type: "integer", minimum: 1, maximum: 999999 };
const unit = {
  type: "string",
  enum: ["minutes", "hours", "days", "weeks", "months"],
};
const stamp = { type: "string", format: "date-time" };
function row(properties: Record<string, object>) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}
export function getOpenApi() {
  return {
    openapi: "3.0.3",
    info: {
      title: "Diesel heaters",
      version: require("../package.json").version,
      description:
        "Read-only plugin routes for authenticated Signal K clients. Temperatures here use Celsius. Signal K vessel temperature paths use kelvin. Use Signal K PUT actions for control.",
    },
    paths: {
      "/heaters": {
        get: {
          operationId: "listHeaters",
          summary: "Read the cached heater list and plugin status",
          responses: {
            "200": json(
              "Check healthy and the individual connected flags before using readings.",
              row({
                healthy: {
                  type: "boolean",
                  description: "Controller event stream is synchronized.",
                },
                writable: {
                  type: "boolean",
                  description:
                    "The operator enabled plugin controls. Per-device permissions still apply.",
                },
                heaters: array(ref("Snapshot")),
              }),
            ),
          },
        },
      },
      "/heaters/{id}/history": {
        get: {
          operationId: "getHeaterHistory",
          summary: "Read up to 900 recent events in chronological order",
          parameters: [device],
          responses: {
            "200": json("Events, oldest first", {
              ...array(ref("Event")),
              maxItems: 900,
            }),
            ...errors,
          },
        },
      },
      "/heaters/{id}/profiles": {
        get: {
          operationId: "listHeaterProfiles",
          summary: "Read the active name, revision and saved profile calendars",
          parameters: [device],
          responses: {
            "200": json("Per-heater profile library", ref("Profiles")),
            ...errors,
          },
        },
      },
      "/heaters/{id}/health": {
        get: {
          operationId: "getHeaterHealth",
          summary: "Most recent 100 health events, newest first",
          parameters: [device],
          responses: {
            "200": json("Health history", array(ref("Health"))),
            ...errors,
          },
        },
      },
      "/heaters/{id}/profile": {
        get: {
          operationId: "getHeaterProfile",
          summary: "Read the current schedule and revision",
          parameters: [device],
          responses: {
            "200": json(
              "Use this revision when editing the profile.",
              ref("Profile"),
            ),
            ...errors,
          },
        },
      },
    },
    components: {
      schemas: {
        Health: {
          type: "object",
          properties: {
            event: { type: "string" },
            at: stamp,
            sequence: { type: "integer" },
            controllerStartedAt: stamp,
            controllerRestarts: { type: "integer" },
            bluetoothState: { type: "string", nullable: true },
            bluetoothRestarts: { type: "integer" },
            bluetoothRestartAt: { ...stamp, nullable: true },
            reconnections: { type: "integer" },
            reconnectedAt: { ...stamp, nullable: true },
            lastIssue: { type: "string", nullable: true },
            lastIssueAt: { ...stamp, nullable: true },
          },
        },
        Snapshot: {
          type: "object",
          required: [
            "apiVersion",
            "heaterId",
            "connected",
            "observedAt",
            "state",
            "capabilities",
          ],
          properties: {
            apiVersion: { type: "integer", enum: [1] },
            heaterId: device.schema,
            activeProfile: { type: "string" },
            profilesRevision: { type: "integer" },
            displayName: {
              type: "string",
              description:
                "Optional dashboard label. Use heaterId for routing.",
            },
            connected: { type: "boolean" },
            health: ref("Health"),
            linkIssue: {
              type: "string",
              nullable: true,
              description: "Latest failed connection or discovery phase",
            },
            consecutiveFailures: { type: "integer", minimum: 0 },
            linkMessage: {
              type: "string",
              description: "Dashboard explanation when disconnected",
            },
            observedAt: { ...stamp, nullable: true },
            state: { type: "string" },
            mode: { type: "string", nullable: true },
            autoStartStop: { type: "boolean", nullable: true },
            fault: { type: "integer", nullable: true },
            gear: { type: "integer", nullable: true },
            ambientC: measurement("Ambient temperature in °C"),
            targetC: measurement("Thermostat target in °C"),
            bodyC: measurement("Heater body temperature in °C"),
            supplyV: measurement("Heater supply in volts"),
            maintenance: {
              type: "object",
              properties: {
                intervalHours: {
                  type: "integer",
                  minimum: 1,
                  maximum: 2147483647,
                  default: 100,
                },
                durationMinutes: {
                  type: "integer",
                  minimum: 1,
                  maximum: 20,
                  default: 20,
                },
                reminderDue: { type: "boolean" },
                runningSeconds: { type: "integer", minimum: 0 },
                trackingSince: stamp,
                lastCleanedAt: { ...stamp, nullable: true },
                startedAt: stamp,
                phase: {
                  type: "string",
                  enum: [
                    "idle",
                    "starting",
                    "warming",
                    "running",
                    "restoring",
                    "cooling",
                    "finished",
                    "check",
                  ],
                },
                remainingSeconds: { type: "integer", nullable: true },
                revision: { type: "integer" },
                previousGear: { type: "integer", nullable: true },
                thermostatStart: { type: "boolean" },
                offStart: { type: "boolean" },
                returnOff: { type: "boolean" },
                warmupSeconds: { type: "integer" },
                warmupStartedAt: stamp,
                issue: { type: "string" },
                previousMode: { type: "string", enum: ["thermostat", "gear"] },
                previousTargetC: { type: "integer" },
                previousScheduleEnabled: { type: "boolean" },
                previousProfile: { type: "string" },
                restoredTargetC: { type: "integer" },
                restoredScheduleEnabled: { type: "boolean" },
                previousAutoStartStop: { type: "boolean", nullable: true },
                minutes: { type: "integer" },
              },
            },
            capabilities: {
              type: "object",
              properties: {
                simulated: { type: "boolean" },
                operations: array({ type: "string" }),
                gearRange: array({ type: "integer" }),
                targetRangeC: array({ type: "integer" }),
              },
            },
          },
        },
        Event: row({
          sequence: { type: "integer" },
          type: {
            type: "string",
            enum: ["snapshot", "command", "profile", "maintenance", "health"],
          },
          data: {
            type: "object",
            description:
              "Snapshot, command record, maintenance or profile according to the event type.",
          },
        }),
        Profiles: row({
          active: { type: "string" },
          revision: { type: "integer" },
          items: array(
            row({
              name: { type: "string" },
              profile: ref("Profile"),
              calendar: array({
                oneOf: [
                  row({ days, time }),
                  row({ at: stamp }),
                  row({ at: stamp, every, unit }),
                  row({ at: stamp, every, unit, through: stamp }),
                ],
              }),
            }),
          ),
        }),
        Profile: row({
          revision: { type: "integer" },
          enabled: { type: "boolean" },
          zone: { type: "string", description: "IANA time zone" },
          overrideUntil: { ...stamp, nullable: true },
          entries: {
            ...array({
              oneOf: [
                row({ days, time, targetC }),
                row({ at: stamp, targetC }),
                row({ days, time, end: time, targetC }),
                row({ at: stamp, until: stamp, targetC }),
                row({ days, time, action }),
                row({ at: stamp, action }),
                row({ at: stamp, action, every, unit }),
                row({ at: stamp, action, every, unit, through: stamp }),
              ],
            }),
            maxItems: 128,
          },
          windows: {
            ...array(row({ days, start: time, end: time })),
            maxItems: 128,
            description:
              "Permitted temperature and power windows. An empty list allows all times.",
          },
        }),
      },
    },
  };
}
