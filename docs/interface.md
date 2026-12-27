# Diesel heater interface

## Vessel paths

The plugin publishes custom paths below `environment.heaters.{id}` on
`vessels.self`. Replace `{id}` with the controller's logical ID, for example
`demo`. Use separate IDs for separate heaters. Names use lowercase letters,
digits and underscores, start with a letter and contain at most 48 characters.
They do not expose radio addresses.

| Suffix | Signal K value | PUT value when available |
| --- | --- | --- |
| `activeProfile` | Name of the selected schedule when supported | Read only |
| `connected` | Boolean indicating a fresh heater connection | Read only |
| `lastObserved` | ISO observation time, retained when disconnected | Read only |
| `ambientTemperature` | Sensor temperature in K | Read only |
| `targetTemperature` | Thermostat target in K | Kelvin equivalent of whole degrees Celsius |
| `bodyTemperature` | Heater body temperature in K | Read only |
| `supplyVoltage` | Device supply voltage in V | Read only |
| `gear` | Integer power level | Integer within the reported range in running gear mode |
| `state` | Operating phase such as off, starting, running, cooling or fault | Read only |
| `mode` | Reported control mode | `thermostat` or `gear` while running |
| `autoStartStop` | Factory automatic cycling flag | Boolean in thermostat mode |
| `fault` | Device fault code when reported | Read only |

On servers supporting `setDefaultMetadata`, the plugin suggests labels,
descriptions and SI units once per device per plugin session. Existing
operator preferences take precedence. On older servers the paths still work.

Unknown values are null. On link loss the plugin publishes false for
`connected`, retains the last observation timestamp and clears the other
vessel values to null. A heater fault or lost link raises a visual alert on
`notifications.environment.heaters.{id}`. The plugin sends null there when
the condition clears. A disconnected device can retain cached measurements
in the plugin HTTP response. Check freshness before displaying them.

## Read routes

Use the Signal K server's authenticated session and plugin access permissions.
The controller secret stays on the server. The base path is
`/plugins/signalk-diesel-heater`. Paths in this table are relative to it.

| GET route | Response |
| --- | --- |
| `/heaters` | Controller stream health, plugin write setting and cached heater snapshots |
| `/heaters/{id}/health` | Most recent 100 controller health events, newest first |
| `/heaters/{id}/history` | Up to 900 events, oldest first. Includes observations, command records and saved profiles. |
| `/heaters/{id}/profiles` | Named schedules, activation calendars, active name and library revision |
| `/heaters/{id}/profile` | Current profile with its revision |

The server exposes the OpenAPI document at
`/skServer/openapi/plugins/signalk-diesel-heater`. The per-device
routes return 404 for an unknown ID and 503 on controller request failure.
Cached snapshots use Celsius and volts. See the [example](example.json).
Check both `healthy` and the individual `connected` flag. A true `writable`
flag alone does not guarantee a command is allowed.

## Signal K actions

PUT requests use the server's standard vessel API, separate from the GET
routes. For example, after verifying that `demo` is a simulator, request 19°C
with `PUT /signalk/v1/api/vessels/self/environment/heaters/demo/targetTemperature`
and JSON body

```json
{"value":292.15}
```

Additional action-only suffixes are `start` and `stop` (each takes true)
and `profile` (a complete profile object). An action can return PENDING.
Follow its request URL until COMPLETED and check statusCode. A 200 result
means a verified setting or a stored profile. A start may still be starting
and a stop may still be cooling. Invalid temperature encoding returns 400.
Disabled device commands return 403. A disconnected device can return 503.
A controller rejection or stale profile revision returns 409. An unverified
result or controller request failure can return 502. Never automatically
repeat a request whose outcome is uncertain.

## Named profile actions

Read `/heaters/{id}/profiles` for the library revision, active name and
items. Each item contains a name, full schedule and calendar. Use the Signal K
`profiles` PUT action with the latest library revision. For example,
`{"action":"activate","name":"Weekend","revision":4}` selects Weekend.
Use the same fields for `delete` with an inactive name. Both `create`
and `save` also require a complete `profile` and `calendar` array. Calendar
rows contain weekly days and time or a dated instant with optional recurrence.
They never contain heater operations. A stale revision requires a reload.

## Example profile

For a new simulator with revision 0, the following is a full PUT body for
the `profile` action. It saves a disabled weekday schedule. Profile
temperatures use whole degrees Celsius. Use the latest revision from the
profile GET for subsequent saves.

```json
{
  "value": {
    "revision": 0,
    "enabled": false,
    "zone": "America/Vancouver",
    "entries": [
      {"days":[0,1,2,3,4],"time":"06:00","targetC":18},
      {"days":[0,1,2,3,4],"time":"08:00","targetC":21}
    ],
    "windows": [],
    "overrideUntil": null
  }
}
```

Days run from Monday 0 to Sunday 6. Weekly entries use local HH:MM.
A one-time entry uses `at` with an explicit UTC offset and `targetC`.
An override pauses scheduled changes until its timestamp. A manual target
change leaves future entries intact. Windows use days, start and end,
can cross midnight and must not overlap. Empty windows allow all times.
The controller has 60 seconds to submit each eligible change. A schedule
does not program factory timers or enforce rest periods.

### Periods and power rows

Temperature entries optionally include an exclusive end, either local
`end` for weekly rows or a timestamp `until` for dated rows. Entries
without an end keep their existing shape. Send changed rows in edit
order, newest last. The controller preserves unchanged rows' relative age.

Power entries use `action` equal to `start` or `stop` with either
`days` and `time`, or `at`. Dated power entries can repeat with a positive
integer `every`, a `unit` of minutes, hours, days, weeks or months, and an
optional inclusive timestamp `through`. The limit never implies a stop.
The controller checks scheduling and operation permissions, resolves
coincident stops first and records each attempted command. A failed or
missed stop requires local verification.

### Heater identity

Each snapshot in the plugin's `GET /heaters` response may include a
`displayName` from plugin settings. Always address a heater by its stable
`heaterId`. A label may be shared by several heaters or change over time.

## Manual cleaning

The dashboard reads `maintenance` from per-heater snapshots. Older controllers
leave the panel unavailable. Under `environment.heaters.<id>`, `observedRunTime`
is measured in seconds, `lastCleaned` is the operator confirmation timestamp
or null, and `cleaningPhase` is idle, starting, warming, running, restoring,
cooling, finished or check. A check phase raises a Signal K notification requiring local attention.

**Do not run remotely.** The authorized Signal K PUT action `maintenance`
forwards the controller maintenance request. All actions require the latest
maintenance revision. Cycle operations require explicit on-site acknowledgement.
The separate `configure` action takes `durationMinutes` and `intervalHours`
while idle. It preserves the accumulated time. The dashboard displays
`reminderDue` as a reminder and publishes it at `environment.heaters.<id>.cleaningDue`
(boolean or null for unsupported controllers). Begin also requires
a fresh observation timestamp and whole minutes. Gear mode requires the
previous gear. When the controller reports thermostatStart, the dashboard can
start from a running thermostat, passing its previous target and automatic
start/stop setting for verified restoration. The controller handles temporary
mode changes, timing and readback. Controllers reporting `offStart: true` also
allow an attended cycle from off. They wait five minutes after confirmed ignition
at the normal operating setting, run HH10, restore the original settings,
then verify completed shutdown. The dashboard shows warm-up and cooldown
separately. The active temperature schedule resumes at its applicable target; a manual hold remains until the next scheduled change. Older controllers retain gear-only cleaning. See the [controller interface](https://github.com/hackmare/diesel-heater-controller/blob/main/docs/interface.md#attended-hh10-run).

## Connection watchdog

The plugin pings the controller WebSocket every five seconds. If the previous
ping remains unanswered at the next check, it closes the socket, marks
readings stale and uses the existing three-second reconnect delay. A
heartbeat confirms transport availability only. Heater state still depends
on fresh observations. Losing the controller disables writes.

The heater list can include `linkIssue`, `consecutiveFailures` and a
human-readable `linkMessage`. The dashboard and visual heater notification
distinguish discovery timeouts, failed scan operations, completed scans
without the heater, lost telemetry and controller disconnection. The alert
clears after recovery unless another issue remains. A pending HH10 safety
check takes priority. Older controllers provide only generic link status.
HTTP 401 shows a Signal K login link and keeps controls disabled.

The watchdog requires the updated controller and Bluetooth connector for
detailed scan failures. It does not restart the shared Bluetooth service.

### Connection health

With a health-capable controller, the dashboard shows the eight latest events.
The read-only plugin route `GET /heaters/{id}/health` returns up to 100 from
the controller's 30-day history. Older controllers omit the panel.

Under `environment.heaters.{id}` the plugin publishes `linkIssue`,
`consecutiveFailures`, `controllerStartedAt`, `controllerRestarts`,
`bluetoothState`, `bluetoothRestarts`, `bluetoothRestartAt`, `reconnections`,
`reconnectedAt`, `lastIssue`, `lastIssueAt`, `lastHealthEvent` and `lastHealthAt`.
Counts persist per heater in the controller database. Bluetooth service restarts
are sampled and several between checks can count as one. A reconnection means
fresh data followed a failed link attempt.

Visual alerts on `notifications.environment.heaterHealth.{id}` report service
problems, recent command transport failures and observed restarts. Restart notices
expire on the next update after one minute. The controller can report its own
restart only after it reconnects. Existing connection and heater alarms remain
on `notifications.environment.heaters.{id}`. Check the connection and reading
time before relying on the last reported state.

### Dashboard navigation

The overview shows the selected heater's reported target or gear, cabin
temperature, operating state and active profile. It provides mode-specific
controls, with step buttons that edit the target locally until Set target is
pressed. Schedule, History, Maintenance and Health have dedicated views.
The connection status stays visible across views. An unfinished supervised
HH10 run or a run requiring a physical check is highlighted across the fleet,
with a link to the affected heater. The selected view survives a page reload.
