# Testing the plugin

Use Node.js 22.15 or later. Run commands from the plugin repository root. The browser test expects Chrome and a sibling diesel-heater-controller checkout. Activate a Python 3.11+ environment containing its dependencies first.


The [Signal K plugin CI guide](https://demo.signalk.org/documentation/Developing/Plugins/Plugin_CI/CD.html)
describes the shared workflow pinned in .github/workflows/signalk-ci.yml.
Pull requests and main builds check Linux x64 and arm64, macOS and Windows
with Node 22, 24 and 26. CI also installs the packed plugin in a clean Signal K
server with sample data and checks the plugin API and web assets with no
controller credentials. Missing credentials are expected in that job.

- Run `npm ci` and `npm test` for a fresh build and the local loopback tests.
- Run `npm run format:check` and `npm run coverage` after building. The project
  tests a burst of 300 heater updates during startup and sets an 85% line coverage floor for the compiled adapter. Browser and Python
  code are tested separately.
- Run `npm run test:browser` with Chrome and the sibling controller checkout.
  This exercises the dashboard against twelve simulated heaters, including heater removal and
  competing profile edits. CI pins the controller revision for repeatability.
- `npm run test:integration` uses SIGNALK_URL from the isolated server job.
  It expects a fresh local test server with this package installed and enabled.
  Do not point it at a vessel server.

All tests use synthetic data. The server and browser checks exercise separate
parts of the system. The suite does not establish Bluetooth or physical
OpenPlotter compatibility. No npm publishing credentials are needed.
