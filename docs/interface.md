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
