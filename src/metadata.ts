// Signal K metadata applies to vessel paths. The local controller API uses Celsius.
export type PathInfo = {
  displayName: string;
  description: string;
  units?: "K" | "V" | "s";
};
export const metadata = {
  activeProfile: {
    displayName: "Active profile",
    description: "Name of the heating profile selected by the controller.",
  },
  observedRunTime: {
    displayName: "Observed runtime",
    description:
      "Running seconds since confirmed cleaning or start of tracking, excluding gaps.",
    units: "s",
  },
  lastCleaned: {
    displayName: "Last cleaning",
    description: "Time of last operator-confirmed maintenance.",
  },
  cleaningDue: {
    displayName: "Cleaning reminder due",
    description:
      "Observed running time has reached this heater’s reminder interval. No heating action is triggered.",
  },
  cleaningPhase: {
    displayName: "Manual cleaning",
    description:
      "Supervised HH10 cycle status. Check requires local intervention.",
  },
  connected: {
    displayName: "Connected",
    description: "Whether the controller has a fresh heater connection.",
  },
  lastObserved: {
    displayName: "Last observation",
    description:
      "Timestamp of the most recent heater reading, retained during disconnection.",
  },
  ambientTemperature: {
    displayName: "Ambient temperature",
    description: "Air temperature at the heater sensor.",
    units: "K",
  },
  targetTemperature: {
    displayName: "Target temperature",
    description:
      "Thermostat setpoint, which may remain available while the heater is off.",
    units: "K",
  },
  bodyTemperature: {
    displayName: "Heater body temperature",
    description: "Temperature of the heater body.",
    units: "K",
  },
  supplyVoltage: {
    displayName: "Supply voltage",
    description:
      "Voltage reported by the heater at its supply input. Resolution depends on the device.",
    units: "V",
  },
  gear: {
    displayName: "Power level",
    description: "Manual heating level. The dashboard labels level 10 as HH10.",
  },
  state: {
    displayName: "Operating state",
    description:
      "Current phase including starting, running, cooling, off or fault.",
  },
  mode: {
    displayName: "Control mode",
    description: "Reported operating mode, such as thermostat or gear.",
  },
  autoStartStop: {
    displayName: "Auto Start/Stop",
    description:
      "Whether the factory controller can start and stop heating automatically.",
  },
  fault: {
    displayName: "Fault code",
    description:
      "Device fault code when reported. Check state and connection as well.",
  },
} satisfies Record<string, PathInfo>;
