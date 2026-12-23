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
