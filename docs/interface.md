# Signal K adapter draft

Connect to the controller's authenticated local API. Obtain a snapshot before
subscribing to events and refresh it whenever a gap is detected. Convert
Celsius to Kelvin at the Signal K boundary. Preserve null values and mark
stale observations when the controller or heater disconnects. Display
thermostat setpoint, measured temperature and active gear separately.

Forward user commands with an expiry and a unique request ID. Keep the Signal K
action pending until the controller verifies readback. Surface rejected,
failed and unknown outcomes. Never resend an uncertain write on reconnect.
Expose profile editing through the controller API. The plugin owns no timers,
Bluetooth sessions or device secrets. Stopping the plugin must not change a
heater's state. Validate paths against the Signal K schema before publication.

## Development paths

Use environment.heaters.<id> with fields connected, lastObserved, ambientTemperature,
bodyTemperature, targetTemperature, supplyVoltage, mode, state, gear,
autoStartStop and fault. Temperature deltas and targetTemperature PUT use Kelvin.
The profile PUT document uses the controller's Celsius format. Other PUT
fields are gear, mode, autoStartStop, start and stop. Start and stop take true.
The adapter subscribes before fetching initial snapshots and buffers events during sync.
The dashboard uses the plugin's /heaters, /heaters/:id/history and /heaters/:id/profile
GET routes. Restrict read access to trusted users too. These are custom paths.

A stale revision on profile save returns a completed Signal K action with
statusCode 409. Reload the current profile and reconcile edits before saving
again. A lost or unverified command result must never trigger an automatic retry.
