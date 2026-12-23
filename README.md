# signalk-diesel-heater
Signal K plugin and dashboard for the standalone diesel heater controller.

## Project status

Interface design. No operational heater control is included in this draft.

Keep the TypeScript plugin independent of the Bluetooth transport. All device writes go through the controller.

[Interface notes](docs/interface.md) · [Synthetic snapshot](docs/example.json)

## Related projects

- [diesel-heater-controller](https://github.com/hackmare/diesel-heater-controller)
- [diesel-heater-hcalory-ble](https://github.com/hackmare/diesel-heater-hcalory-ble)

## Roadmap

- [ ] Implement a typed API client with a simulated controller
- [ ] Map telemetry, units and asynchronous command results to Signal K
- [ ] Build the profile editor and dashboard and test restart behaviour

## Development

Run the example check from the repository root.

```sh
node --test tests/example.test.mjs
```

The draft targets API v1. Packages will use independent semantic versions. No release has been published.

## License

[MIT](LICENSE)
