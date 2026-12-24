# Changelog

## 0.1.0-dev.0

Development build. No npm release has been published.

- Support optional names for any number of heaters and require a new selection if a heater disappears.
- Add a Signal K API reference, heater path labels and SI units, configuration help, and App Store metadata.

- Display heater temperatures, voltage, operating state and historical readings
  in a Signal K dashboard. Commands are disabled by default.
- Support per-heater controls and profile editing through the separately
  installed diesel-heater-controller service.
- Mark stale telemetry after disconnection and refresh after event gaps.
- Report a stale profile revision as a conflict and prompt the operator to
  reload before editing again.
- Test the adapter, package installation, dashboard and simulator in CI.
  Physical OpenPlotter acceptance is pending.
