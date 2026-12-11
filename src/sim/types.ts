export interface WindLayer {
  altFt: number;
  dirDeg: number; // Wind FROM direction in degrees
  spdKt: number;
}

export interface ParsedCommand {
  timeSec: number;
  rawLine: string;
  cmd: string;
  args: string[];
}

export interface ParsedScenario {
  name: string;
  rawText: string;
  dt: number;
  pan?: { lat: number; lon: number };
  windLayers: WindLayer[];
  commands: ParsedCommand[];
  holdTimeSec: number | null;
  warnings: string[];
}

export interface Waypoint {
  lat: number;
  lon: number;
  altFt: number | null;
  spdKt: number | null;
}

export interface TelemetryPoint {
  timeSec: number;
  lat: number;
  lon: number;
  altM: number;
  altFt: number;
  hdgDeg: number;     // Compass heading (0 = N, 90 = E)
  pitchDeg: number;   // Nose up positive
  rollDeg: number;    // Right wing down positive
  spdKt: number;      // True airspeed (kt)
  gsKt: number;       // Ground speed (kt)
  vsFpm: number;      // Vertical speed (ft/min)
  distToGoalNm: number | null;
}

export type VehicleKind = 'airliner' | 'fixedwing_uav' | 'quadrotor';
export type SeparationProfile = 'aviation' | 'uav';

export interface AircraftTrack {
  acid: string;
  acType: string;
  vehicleKind: VehicleKind;
  colorHex: string;
  modelUrl: string;
  spawnTimeSec: number;
  despawnTimeSec: number | null;
  waypoints: Waypoint[];
  samples: TelemetryPoint[];
}

export interface CommandEvent {
  timeSec: number;
  label: string;
  raw: string;
}

export interface SeparationSample {
  timeSec: number;
  pair: [string, string];
  horizM: number;
  horizNm: number;
  vertFt: number;
  nmac: boolean;
  conflict: boolean;
  caution: boolean;
}

export interface CrashEvent {
  kind: 'crash' | 'nmac';
  timeSec: number;
  pair: [string, string];
  lat: number;
  lon: number;
  altM: number;
  altFt: number;
  distanceM: number;
  closingSpeedKt: number;
}

export interface SimulationOptions {
  stopOnNmac?: boolean;
}

export interface CpaSummary {
  timeSec: number;
  pair: [string, string];
  minHorizNm: number;
  vertAtCpaFt: number;
  conflictOccurred: boolean;
}

export interface SimulationResult {
  scenarioName: string;
  rawText: string;
  profile: SeparationProfile;
  durationSec: number;
  dt: number;
  centerLat: number;
  centerLon: number;
  aircraft: AircraftTrack[];
  events: CommandEvent[];
  separations: SeparationSample[];
  cpa: CpaSummary | null;
  crash: CrashEvent | null;
  warnings: string[];
}
