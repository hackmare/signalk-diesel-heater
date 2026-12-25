# Changelog

## 0.2.0

- Report Bluetooth connection failures, controller and Bluetooth service restarts,
  recovery attempts and reconnections. Show recent health history per heater.

- Create named profiles with independent activation calendars per heater.
  Switching profiles cancels future commands from the previous profile, including stops.
- Schedule dated and recurring starts and stops, timed temperature overrides
  and weekly periods. Manual targets hold until the next effective change.
- Publish the active profile name in Signal K and support older controllers
  with the single-profile editor.
- Use the [OpenPlotter upgrade guide](docs/openplotter-upgrade.md) to update
  the separate controller for these features and 30-day telemetry retention.
  Replacing the plugin alone does not update the controller.

- Show the saved weekly plan and one-time changes alongside recent readings. Mark scheduled command outcomes on the target graph.

- Save the duration and runtime reminder interval for each heater. The TB MAX2 preset uses 20 minutes and 100 operating hours.

- Add supervised manual HH10 runs, an on-site warning and persistent observed
  operating hours per heater with a maintenance-capable controller.

- Choose Local or a named time zone once per heater profile. One-time changes
  and pauses now use date and time pickers in that zone.

## 0.1.0

Initial release of the Signal K plugin. The controller and Bluetooth connector are installed separately.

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
