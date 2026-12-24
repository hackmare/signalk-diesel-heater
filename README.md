# signalk-diesel-heater
Signal K plugin and dashboard for the standalone diesel heater controller.

## Project status

This development build includes a TypeScript adapter and dashboard. The controller and Signal K must share the same loopback network. Set the server process environment variable DIESEL_HEATER_TOKEN privately to the generated controller token. Keep the token out of the browser, plugin options and Git. The controller defaults to port 8765. The plugin defaults to read-only. Enable allowControl only after verifying Signal K access controls and testing against the simulator. Physical operations also require connector permission.

Use Node 22.15+ and run `npm ci`, `npm test` and `npm pack`. The resulting package includes the static dashboard. For the browser integration test, place the controller checkout beside this repository, use a Python environment with its dependencies on PATH, install Chrome and run `node tests/browser.mjs` after building. The test uses a Signal K host stub and two real simulator sessions. Live Signal K and OpenPlotter acceptance are pending.

The plugin publishes custom environment.heaters.<id> paths. The dashboard displays Celsius, gear labels through HH10, observed temperatures, voltage, command results and editable weekly or one-time profiles. A communication failure can leave the last heating setting active.

[Interface notes](docs/interface.md) · [Synthetic snapshot](docs/example.json)

## Related projects

- [diesel-heater-controller](https://github.com/hackmare/diesel-heater-controller)
- [diesel-heater-hcalory-ble](https://github.com/hackmare/diesel-heater-hcalory-ble)

## Development

Run the tests from the repository root.

```sh
npm test
```

The draft targets API v1. Packages will use independent semantic versions. No release has been published.

## License

[MIT](LICENSE)

## Compatibility checks

The [Signal K plugin CI guide](https://demo.signalk.org/documentation/Developing/Plugins/Plugin_CI/CD.html)
describes the shared workflow pinned in .github/workflows/signalk-ci.yml.
Pull requests and main builds check Linux x64 and arm64, macOS and Windows
with Node 22, 24 and 26. CI also installs the packed plugin in a clean Signal K
server with sample data and checks the plugin API and web assets with no
controller credentials. Missing credentials are expected in that job.

- Run `npm ci` and `npm test` for a fresh build and the local loopback tests.
- Run `npm run format:check` and `npm run coverage` after building. The project
  sets an 85% line coverage floor for the compiled adapter. Browser and Python
  code are tested separately.
- Run `npm run test:browser` with Chrome and the sibling controller checkout.
  This exercises the dashboard against two simulated heaters, including
  competing profile edits. CI pins the controller revision for repeatability.
- `npm run test:integration` uses SIGNALK_URL from the isolated server job.
  It expects a fresh local test server with this package installed and enabled.
  Do not point it at a vessel server.

All tests use synthetic data. The server and browser checks exercise separate
parts of the system. The suite does not establish Bluetooth or physical
OpenPlotter compatibility. No npm publishing credentials are needed.
