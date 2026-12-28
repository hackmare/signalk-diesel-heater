# Changelog

## 0.5.0

- Allow a supervised cleaning cycle to start a heater that is off. After
  confirmed ignition, warm up for five minutes at the normal setting,
  run HH10, restore settings, then wait for normal shutdown.
- Show warming and cooling states in the maintenance view, with cancellation
  available during warm-up.

## 0.4.0

- Start an attended HH10 run directly from thermostat mode when the controller
  supports it. Verify the temporary mode change and restore the previous
  thermostat mode and automatic start/stop setting afterward. Resume the active
  schedule at the applicable temperature, preserving manual holds until the
  next scheduled change.
- Retain the gear-mode workflow for older controllers. Report unconfirmed
  transitions as requiring a physical check.
- Allow extra time for the verified multi-command maintenance operation.

## 0.3.0

- Introduce a responsive thermostat overview with a large reported target or
  power level, cabin temperature and mode-specific controls.
- Separate the schedule, telemetry history, maintenance and connection health
  into dedicated views. Keep connection status and active cleaning warnings
  visible throughout the interface.
- Allow the target to be adjusted with plus and minus buttons before explicitly
  applying it. Existing controller permissions and command confirmations remain
  in effect.
- Compatible with the controller and connector installed for version 0.2.0.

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
