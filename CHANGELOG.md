# Changelog

## Unreleased

- Display heater temperatures, voltage, operating state and historical readings
  in a Signal K dashboard. Commands are disabled by default.
- Support per-heater controls and profile editing through the separately
  installed diesel-heater-controller service.
- Mark stale telemetry after disconnection and refresh after event gaps.
- Report a stale profile revision as a conflict and prompt the operator to
  reload before editing again.
- Test the adapter, package installation, dashboard and simulator in CI.
  Physical OpenPlotter acceptance is pending.
