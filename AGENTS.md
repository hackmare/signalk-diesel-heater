# signalk-diesel-heater

Keep the TypeScript plugin independent of the Bluetooth transport. All device writes go through the controller.

Use feature branches and pull requests. Preserve review gates and administrator bypass.
Agents must not merge or deploy. Keep CI offline with respect to physical devices.
Never commit credentials, local device bindings, screenshots or private telemetry.
Document interface changes and test their effects on the other packages.

Run `node --test tests/example.test.mjs` before requesting review.
