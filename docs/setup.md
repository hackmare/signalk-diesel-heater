# Local simulator setup

Use a fresh test server configuration and a new simulator database. These
examples use POSIX shells on Linux or macOS. The plugin and Python service
have independent versions. This guide covers plugin 0.1.0 and controller API v1.

## 1. Start the controller

In a terminal at the root of the diesel-heater-controller checkout, run the
following once to install the service and initialize a private configuration.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install .
mkdir -m 700 "$HOME/heater-sandbox"
.venv/bin/heaterctl init "$HOME/heater-sandbox/config.json"
```

Start the controller and leave that terminal running.

```sh
.venv/bin/heaterctl serve "$HOME/heater-sandbox/config.json"
```

The default configuration creates a simulator named `demo` and listens at
`127.0.0.1:8765`. No radio or device PIN is required. If a configuration
already exists, verify its bindings before using it. Never repurpose a live
heater configuration or database for simulation.

## 2. Install the plugin

With the isolated test server stopped, set `SIGNALK_NODE_CONFIG_DIR` to that
server's existing configuration directory. Check the directory before
installing. Once 0.1.0 is published, install the exact version with

```sh
(
  set -e
  : "${SIGNALK_NODE_CONFIG_DIR:?Set the test server configuration directory first}"
  test -f "$SIGNALK_NODE_CONFIG_DIR/package.json"
  npm install --prefix "$SIGNALK_NODE_CONFIG_DIR" --ignore-scripts --save-exact signalk-diesel-heater@0.1.0
)
```

For a local build, use the following alternative from the plugin checkout.

```sh
(
  set -e
  : "${SIGNALK_NODE_CONFIG_DIR:?Set the test server configuration directory first}"
  test -f "$SIGNALK_NODE_CONFIG_DIR/package.json"
  npm ci
  npm test
  archive=$(npm pack --silent)
  npm install --prefix "$SIGNALK_NODE_CONFIG_DIR" --ignore-scripts "$PWD/$archive"
)
```

The tarball includes built JavaScript and static web assets. The App Store
does not need to run an install script. No npm publication is required for
this local test.

## 3. Connect Signal K

The controller creates a secret value under `token` in its owner-only
configuration. `DIESEL_HEATER_TOKEN` is the environment variable name.
The value authenticates the server to the local controller, including any
operations enabled there. It is distinct from a device PIN or npm login.

For a manually launched test server, the following command reads the value
without printing it. Use the same shell to run your usual test server start
command. Do not enable shell tracing.

```sh
export DIESEL_HEATER_TOKEN="$(python3 -c 'import json,pathlib; print(json.loads((pathlib.Path.home()/"heater-sandbox/config.json").read_text())["token"])')"
```

For a managed server, configure the variable privately in its service
environment and restart that service. An export in another terminal does
not update a running service. Never send the token to a web client. Only
install trusted plugins in a server process that has access to the token.

Enable the plugin with controls off. Verify that `environment.heaters.demo.connected`
is true and `lastObserved` advances. A newly initialized simulator reports
an 18°C target, ambient 20°C and state `off`. The simulator does not model
combustion. Use the [dashboard check](../README.md#verify-a-change) to test
writes on the simulator.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Missing token error | Verify the service environment and restart Signal K. Never paste the secret into a support request. |
| Controller disconnected | Check the controller process, loopback address, port and matching token. The adapter retries the stream after three seconds. |
| Stale readings | Check the individual device connection and observation time. The last state does not prove current operation. |
| Controls unavailable | Check Signal K authorization, plugin control setting, reported capabilities, current mode and device state. |
| Profile conflict | Reload the latest revision and reapply the intended edits. |
| Scheduled change missing | Check the controller's clock, time zone, override, windows, command journal and device permissions. Recent dashboard history is limited. |
| Request unconfirmed | Inspect the latest observation and physical controller before making a new request. |

To return the simulator to read-only operation, disable its schedule and
save the profile before turning off plugin controls. Stop the simulator in
its terminal when finished. Treat physical shutdown and cooldown separately.

## Multiple heaters

For a new simulator setup, replace the initialization command in step 1 with

```sh
.venv/bin/heaterctl init "$HOME/heater-sandbox/config.json" --heater cabin --heater aft --heater workshop
```

Repeat `--heater` once for each simulator. For physical heaters, configure
one unique ID and device binding per heater in the private controller file.
Restart the controller outside scheduled changes to reload the list.
Signal K discovers all IDs automatically. There is no fixed count limit.
Check the Bluetooth adapter's simultaneous connection capacity and test
the installation under load.

Optionally add rows under **Heater display names** in Signal K. This example
labels two heaters and leaves the third displayed as `workshop`.

```json
{
  "heaterNames": [
    {"heaterId": "cabin", "name": "Main cabin"},
    {"heaterId": "aft", "name": "Aft cabin"}
  ]
}
```

The ID determines the command path, history and schedule. Labels do not
filter access. The plugin control switch applies to all heaters, subject
to each controller binding's permissions. When a selected heater disappears,
select another explicitly before issuing a command.
