import {
  AircraftTrack,
  CommandEvent,
  CpaSummary,
  CrashEvent,
  ParsedScenario,
  SeparationProfile,
  SeparationSample,
  SimulationOptions,
  SimulationResult,
  TelemetryPoint,
  VehicleKind,
  Waypoint,
  WindLayer,
} from './types';
import { parseAltitudeFt, parseSpeedKt } from './scnParser';

const EARTH_RADIUS_M = 6371008.8;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const FT_TO_M = 0.3048;
const M_TO_FT = 3.280839895;
const KT_TO_MPS = 0.514444444;
const MPS_TO_KT = 1 / KT_TO_MPS;
const NM_TO_M = 1852;
const G_MPS2 = 9.80665;

const AIRCRAFT_LIVERIES = [
  { name: 'sky', colorHex: '#38bdf8' },
  { name: 'amber', colorHex: '#fb923c' },
  { name: 'emerald', colorHex: '#34d399' },
  { name: 'rose', colorHex: '#fb7185' },
];

export function detectVehicleKind(acType: string): VehicleKind {
  const u = acType.trim().toUpperCase();
  if (
    /^(QUAD|DRONE|M600|M300|DJI|MAVIC|MATRICE|MULTI|HEXA|OCTO|VTOL|ROTOR)/.test(u) ||
    u.includes('QUAD') ||
    u.includes('MULTI')
  ) {
    return 'quadrotor';
  }
  if (
    /^(FWUAV|UAV|MQ9|MQ1|REAPER|PREDATOR|TB2|PENGUIN|FIXED|DRONE_FW|WING)/.test(u) ||
    u.includes('UAV')
  ) {
    return 'fixedwing_uav';
  }
  return 'airliner';
}

function getModelUrl(kind: VehicleKind, liveryName: string): string {
  const prefix =
    kind === 'quadrotor'
      ? 'uav-quadrotor'
      : kind === 'fixedwing_uav'
        ? 'uav-fixedwing'
        : 'airliner';
  return `./models/${prefix}-${liveryName}.glb`;
}

/**
 * Great-circle bearing (deg 0..360) and distance (meters) between two WGS84 lat/lon points.
 * Equivalent to BlueSky's qdrdist.
 */
export function qdrdist(lat1Deg: number, lon1Deg: number, lat2Deg: number, lon2Deg: number): {
  bearingDeg: number;
  distM: number;
} {
  const lat1 = lat1Deg * DEG2RAD;
  const lat2 = lat2Deg * DEG2RAD;
  const dLat = (lat2Deg - lat1Deg) * DEG2RAD;
  const dLon = (lon2Deg - lon1Deg) * DEG2RAD;

  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const a = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  const distM = EARTH_RADIUS_M * c;

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  const bearingDeg = ((Math.atan2(y, x) * RAD2DEG) + 360) % 360;

  return { bearingDeg, distM };
}

/**
 * Move a lat/lon point by a displacement in East/North meters.
 */
function moveLatLonEN(latDeg: number, lonDeg: number, dEastM: number, dNorthM: number): {
  lat: number;
  lon: number;
} {
  const dLat = (dNorthM / EARTH_RADIUS_M) * RAD2DEG;
  const cosLat = Math.max(0.05, Math.cos(latDeg * DEG2RAD));
  const dLon = (dEastM / (EARTH_RADIUS_M * cosLat)) * RAD2DEG;
  return {
    lat: Math.max(-89.5, Math.min(89.5, latDeg + dLat)),
    lon: ((lonDeg + dLon + 540) % 360) - 180,
  };
}

function normalizeDeltaDeg(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d < -180) d += 360;
  return d;
}

function interpolateWind(layers: WindLayer[], altFt: number): { eastMps: number; northMps: number } {
  if (layers.length === 0) return { eastMps: 0, northMps: 0 };

  let chosenDir = layers[0].dirDeg;
  let chosenSpd = layers[0].spdKt;

  if (altFt >= layers[layers.length - 1].altFt) {
    chosenDir = layers[layers.length - 1].dirDeg;
    chosenSpd = layers[layers.length - 1].spdKt;
  } else {
    for (let i = 0; i < layers.length - 1; i++) {
      const a = layers[i];
      const b = layers[i + 1];
      if (altFt >= a.altFt && altFt <= b.altFt) {
        const span = Math.max(1, b.altFt - a.altFt);
        const t = (altFt - a.altFt) / span;
        const dDir = normalizeDeltaDeg(b.dirDeg - a.dirDeg);
        chosenDir = (a.dirDeg + dDir * t + 360) % 360;
        chosenSpd = a.spdKt + (b.spdKt - a.spdKt) * t;
        break;
      }
    }
  }

  // Meteorological wind direction is FROM, so air moves toward (dir + 180)
  const toRad = ((chosenDir + 180) % 360) * DEG2RAD;
  const spdMps = chosenSpd * KT_TO_MPS;
  return {
    eastMps: Math.sin(toRad) * spdMps,
    northMps: Math.cos(toRad) * spdMps,
  };
}

interface ActiveAircraft {
  acid: string;
  acType: string;
  vehicleKind: VehicleKind;
  colorHex: string;
  modelUrl: string;
  spawnTimeSec: number;
  despawnTimeSec: number | null;
  active: boolean;

  lat: number;
  lon: number;
  altFt: number;
  hdgDeg: number;
  targetHdgDeg: number;
  spdKt: number;
  targetSpdKt: number;
  vsFpm: number;
  commandedVsFpm: number | null;
  targetAltFt: number | null;

  pitchDeg: number;
  rollDeg: number;

  lnav: boolean;
  vnav: boolean;
  waypoints: Waypoint[];
  activeWptIdx: number;

  samples: TelemetryPoint[];
}

/**
 * Simulate a parsed BlueSky .scn scenario in 3D WGS84 space with smooth attitude dynamics.
 */
export function simulateScenario(
  parsed: ParsedScenario,
  options?: SimulationOptions
): SimulationResult {
  const stopOnNmac = options?.stopOnNmac === true;
  const aircraftMap = new Map<string, ActiveAircraft>();
  const aircraftOrder: string[] = [];
  const events: CommandEvent[] = [];

  // Determine simulation duration
  const lastCmdTime = parsed.commands.length > 0
    ? parsed.commands[parsed.commands.length - 1].timeSec
    : 0;
  let maxDuration = parsed.holdTimeSec ?? Math.max(240, lastCmdTime + 180);
  maxDuration = Math.min(Math.max(maxDuration, 30), 3600);

  // Pre-detect separation profile (UAV / U-Space if all CRE aircraft are UAVs)
  const creKinds = parsed.commands
    .filter((c) => c.cmd === 'CRE' && c.args.length >= 2)
    .map((c) => detectVehicleKind(c.args[1]));
  const profile: SeparationProfile =
    creKinds.length > 0 && creKinds.every((k) => k !== 'airliner') ? 'uav' : 'aviation';

  const CONFLICT_HORIZ_M = profile === 'uav' ? 50 : 5.0 * NM_TO_M;
  const CONFLICT_VERT_FT = profile === 'uav' ? 50 : 1000;
  const CAUTION_HORIZ_M = profile === 'uav' ? 100 : 8.0 * NM_TO_M;
  const CAUTION_VERT_FT = profile === 'uav' ? 100 : 1500;
  const NMAC_HORIZ_M = profile === 'uav' ? 15 : 152;
  const NMAC_VERT_FT = profile === 'uav' ? 30 : 100;
  const CRASH_HORIZ_M = profile === 'uav' ? 5 : 30;
  const CRASH_VERT_FT = profile === 'uav' ? 10 : 35;
  const HALT_HORIZ_M = stopOnNmac ? NMAC_HORIZ_M : CRASH_HORIZ_M;
  const HALT_VERT_FT = stopOnNmac ? NMAC_VERT_FT : CRASH_VERT_FT;

  // Use 0.5s internal step (0.25s for UAV scenarios for ultra-crisp close maneuvers)
  const stepSec = Math.min(parsed.dt, profile === 'uav' ? 0.25 : 0.5);
  const totalSteps = Math.ceil(maxDuration / stepSec);

  let cmdIdx = 0;

  const applyCommand = (c: ParsedScenario['commands'][number]) => {
    const { cmd, args, timeSec, rawLine } = c;

    if (cmd === 'CRE' && args.length >= 7) {
      const acid = args[0].toUpperCase();
      const acType = args[1].toUpperCase();
      const lat = parseFloat(args[2]);
      const lon = parseFloat(args[3]);
      const hdg = ((parseFloat(args[4]) || 0) % 360 + 360) % 360;
      const altFt = parseAltitudeFt(args[5]) ?? 10000;
      const spdKt = parseSpeedKt(args[6]) ?? 250;

      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

      const vehicleKind = detectVehicleKind(acType);
      const livery = AIRCRAFT_LIVERIES[aircraftOrder.length % AIRCRAFT_LIVERIES.length];
      const ac: ActiveAircraft = {
        acid,
        acType,
        vehicleKind,
        colorHex: livery.colorHex,
        modelUrl: getModelUrl(vehicleKind, livery.name),
        spawnTimeSec: timeSec,
        despawnTimeSec: null,
        active: true,
        lat,
        lon,
        altFt,
        hdgDeg: hdg,
        targetHdgDeg: hdg,
        spdKt,
        targetSpdKt: spdKt,
        vsFpm: 0,
        commandedVsFpm: null,
        targetAltFt: null,
        pitchDeg: vehicleKind === 'quadrotor' ? 0 : 1.5,
        rollDeg: 0,
        lnav: false,
        vnav: false,
        waypoints: [],
        activeWptIdx: 0,
        samples: [],
      };
      aircraftMap.set(acid, ac);
      if (!aircraftOrder.includes(acid)) aircraftOrder.push(acid);
      events.push({ timeSec, label: `CRE ${acid} (${acType})`, raw: rawLine });
      return;
    }

    if (cmd === 'ADDWPT' && args.length >= 2) {
      const acid = args[0].toUpperCase();
      const ac = aircraftMap.get(acid);
      if (!ac) return;

      let lat: number;
      let lon: number;
      let nextIdx = 2;

      if (args[1].includes(',')) {
        const [latS, lonS] = args[1].split(',');
        lat = parseFloat(latS);
        lon = parseFloat(lonS);
      } else if (args.length >= 3) {
        lat = parseFloat(args[1]);
        lon = parseFloat(args[2]);
        nextIdx = 3;
      } else {
        return;
      }

      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
      const altFt = parseAltitudeFt(args[nextIdx]);
      const spdKt = parseSpeedKt(args[nextIdx + 1]);
      ac.waypoints.push({ lat, lon, altFt, spdKt });
      if (altFt !== null && ac.targetAltFt === null) {
        ac.targetAltFt = altFt;
      }
      return;
    }

    if (cmd === 'LNAV' && args.length >= 2) {
      const ac = aircraftMap.get(args[0].toUpperCase());
      if (ac) {
        ac.lnav = args[1].toUpperCase() === 'ON';
        if (timeSec > 0) events.push({ timeSec, label: `${ac.acid} LNAV ${args[1].toUpperCase()}`, raw: rawLine });
      }
      return;
    }

    if (cmd === 'VNAV' && args.length >= 2) {
      const ac = aircraftMap.get(args[0].toUpperCase());
      if (ac) {
        ac.vnav = args[1].toUpperCase() === 'ON';
        if (timeSec > 0) events.push({ timeSec, label: `${ac.acid} VNAV ${args[1].toUpperCase()}`, raw: rawLine });
      }
      return;
    }

    if (cmd === 'HDG' && args.length >= 2) {
      const ac = aircraftMap.get(args[0].toUpperCase());
      const hdg = parseFloat(args[1]);
      if (ac && Number.isFinite(hdg)) {
        ac.lnav = false;
        ac.targetHdgDeg = ((hdg % 360) + 360) % 360;
        if (timeSec > 0) events.push({ timeSec, label: `${ac.acid} HDG ${Math.round(ac.targetHdgDeg)}°`, raw: rawLine });
      }
      return;
    }

    if (cmd === 'ALT' && args.length >= 2) {
      const ac = aircraftMap.get(args[0].toUpperCase());
      const altFt = parseAltitudeFt(args[1]);
      const vs = args[2] ? parseFloat(args[2]) : null;
      if (ac && altFt !== null) {
        ac.targetAltFt = altFt;
        if (vs !== null && Number.isFinite(vs)) {
          ac.commandedVsFpm = Math.abs(vs);
        } else if (ac.commandedVsFpm === null) {
          ac.commandedVsFpm = 1500;
        }
        if (timeSec > 0) events.push({ timeSec, label: `${ac.acid} ALT ${Math.round(altFt)} ft`, raw: rawLine });
      }
      return;
    }

    if (cmd === 'VS' && args.length >= 2) {
      const ac = aircraftMap.get(args[0].toUpperCase());
      const vs = parseFloat(args[1]);
      if (ac && Number.isFinite(vs)) {
        ac.commandedVsFpm = vs;
        if (timeSec > 0) events.push({ timeSec, label: `${ac.acid} VS ${Math.round(vs)} fpm`, raw: rawLine });
      }
      return;
    }

    if (cmd === 'SPD' && args.length >= 2) {
      const ac = aircraftMap.get(args[0].toUpperCase());
      const spd = parseSpeedKt(args[1]);
      if (ac && spd !== null) {
        ac.targetSpdKt = spd;
        if (timeSec > 0) events.push({ timeSec, label: `${ac.acid} SPD ${Math.round(spd)} kt`, raw: rawLine });
      }
      return;
    }

    if (cmd === 'DEL' && args.length >= 1) {
      const ac = aircraftMap.get(args[0].toUpperCase());
      if (ac && ac.active) {
        ac.active = false;
        ac.despawnTimeSec = timeSec;
        events.push({ timeSec, label: `DEL ${ac.acid}`, raw: rawLine });
      }
      return;
    }

    if (cmd === 'HOLD' || cmd === 'END') {
      events.push({ timeSec, label: 'HOLD (End)', raw: rawLine });
    }
  };

  const separations: SeparationSample[] = [];
  let cpa = null as CpaSummary | null;
  let crash = null as CrashEvent | null;
  const loggedNmacPairs = new Set<string>();

  // Previous-step positions for continuous segment-to-segment collision detection
  const prevPos = new Map<string, { lat: number; lon: number; altFt: number; gsEast: number; gsNorth: number }>();

  for (let step = 0; step <= totalSteps; step++) {
    const t = Number((step * stepSec).toFixed(3));

    // Execute all commands scheduled at or before time t
    while (cmdIdx < parsed.commands.length && parsed.commands[cmdIdx].timeSec <= t + 1e-6) {
      applyCommand(parsed.commands[cmdIdx]);
      cmdIdx++;
    }

    // Record telemetry for active aircraft
    const activeList: ActiveAircraft[] = [];
    const currentVel = new Map<string, { gsEast: number; gsNorth: number }>();

    for (const acid of aircraftOrder) {
      const ac = aircraftMap.get(acid)!;
      if (!ac.active) continue;
      activeList.push(ac);

      const finalWpt = ac.waypoints.length > 0 ? ac.waypoints[ac.waypoints.length - 1] : null;
      const distToGoalNm = finalWpt
        ? qdrdist(ac.lat, ac.lon, finalWpt.lat, finalWpt.lon).distM / NM_TO_M
        : null;

      const wind = interpolateWind(parsed.windLayers, ac.altFt);
      const hdgRad = ac.hdgDeg * DEG2RAD;
      const tasMps = ac.spdKt * KT_TO_MPS;
      const gsEast = Math.sin(hdgRad) * tasMps + wind.eastMps;
      const gsNorth = Math.cos(hdgRad) * tasMps + wind.northMps;
      const gsKt = Math.hypot(gsEast, gsNorth) * MPS_TO_KT;
      currentVel.set(ac.acid, { gsEast, gsNorth });

      ac.samples.push({
        timeSec: t,
        lat: ac.lat,
        lon: ac.lon,
        altM: ac.altFt * FT_TO_M,
        altFt: ac.altFt,
        hdgDeg: ac.hdgDeg,
        pitchDeg: ac.pitchDeg,
        rollDeg: ac.rollDeg,
        spdKt: ac.spdKt,
        gsKt,
        vsFpm: ac.vsFpm,
        distToGoalNm,
      });
    }

    // Compute closest separation pair & continuous mid-air collision check
    if (activeList.length >= 2) {
      let minScore = Infinity;
      let closest: SeparationSample | null = null;

      for (let i = 0; i < activeList.length; i++) {
        for (let j = i + 1; j < activeList.length; j++) {
          const a = activeList[i];
          const b = activeList[j];
          const horizM = qdrdist(a.lat, a.lon, b.lat, b.lon).distM;
          const horizNm = horizM / NM_TO_M;
          const vertFt = Math.abs(a.altFt - b.altFt);
          const nmac = horizM <= NMAC_HORIZ_M && vertFt <= NMAC_VERT_FT;
          const conflict = horizM < CONFLICT_HORIZ_M && vertFt < CONFLICT_VERT_FT;
          const caution = !conflict && horizM < CAUTION_HORIZ_M && vertFt < CAUTION_VERT_FT;
          const score = horizM / CONFLICT_HORIZ_M + vertFt / CONFLICT_VERT_FT;

          if (score < minScore) {
            minScore = score;
            closest = {
              timeSec: t,
              pair: [a.acid, b.acid],
              horizM,
              horizNm,
              vertFt,
              nmac,
              conflict,
              caution,
            };
          }

          // Track overall CPA (minimum horizontal separation)
          const currentCpa: CpaSummary | null = cpa;
          const prevConflict: boolean = currentCpa !== null && currentCpa.conflictOccurred;
          if (!currentCpa || horizNm < currentCpa.minHorizNm) {
            cpa = {
              timeSec: t,
              pair: [a.acid, b.acid],
              minHorizNm: horizNm,
              vertAtCpaFt: vertFt,
              conflictOccurred: prevConflict || conflict,
            };
          } else if (conflict) {
            currentCpa.conflictOccurred = true;
          }

          // Continuous sub-step check between (t - stepSec) and t to prevent fast jets tunneling past each other
          if (!crash) {
            const pA = prevPos.get(a.acid);
            const pB = prevPos.get(b.acid);
            let minSubHorizM = horizM;
            let minSubVertFt = vertFt;
            let bestFrac = 1.0;
            let sawNmacSub = nmac;

            if (pA && pB && step > 0) {
              // Sample 16 sub-intervals along the linear segment between previous and current step
              for (let k = 1; k <= 16; k++) {
                const f = k / 16;
                const latA = pA.lat + (a.lat - pA.lat) * f;
                const lonA = pA.lon + (a.lon - pA.lon) * f;
                const altA = pA.altFt + (a.altFt - pA.altFt) * f;
                const latB = pB.lat + (b.lat - pB.lat) * f;
                const lonB = pB.lon + (b.lon - pB.lon) * f;
                const altB = pB.altFt + (b.altFt - pB.altFt) * f;
                const dM = qdrdist(latA, lonA, latB, lonB).distM;
                const dV = Math.abs(altA - altB);
                if (dM <= NMAC_HORIZ_M && dV <= NMAC_VERT_FT) {
                  sawNmacSub = true;
                }
                if (dM <= HALT_HORIZ_M && dV <= HALT_VERT_FT && dM <= minSubHorizM) {
                  minSubHorizM = dM;
                  minSubVertFt = dV;
                  bestFrac = f;
                }
              }
            }

            if (sawNmacSub && !stopOnNmac) {
              const pairKey = `${a.acid}|${b.acid}`;
              if (!loggedNmacPairs.has(pairKey)) {
                loggedNmacPairs.add(pairKey);
                events.push({
                  timeSec: t,
                  label: `NMAC: ${a.acid} × ${b.acid}`,
                  raw: `NEAR MID-AIR COLLISION between ${a.acid} and ${b.acid} (${Math.round(horizM)} m / Δ${Math.round(vertFt)} ft)`,
                });
              }
            }

            if (minSubHorizM <= HALT_HORIZ_M && minSubVertFt <= HALT_VERT_FT) {
              const isPhysicalCrash = minSubHorizM <= CRASH_HORIZ_M && minSubVertFt <= CRASH_VERT_FT;
              const eventKind: 'crash' | 'nmac' = isPhysicalCrash ? 'crash' : 'nmac';
              const crashTime = Number(((step - 1 + bestFrac) * stepSec).toFixed(2));
              const latA = pA ? pA.lat + (a.lat - pA.lat) * bestFrac : a.lat;
              const lonA = pA ? pA.lon + (a.lon - pA.lon) * bestFrac : a.lon;
              const altA = pA ? pA.altFt + (a.altFt - pA.altFt) * bestFrac : a.altFt;
              const latB = pB ? pB.lat + (b.lat - pB.lat) * bestFrac : b.lat;
              const lonB = pB ? pB.lon + (b.lon - pB.lon) * bestFrac : b.lon;
              const altB = pB ? pB.altFt + (b.altFt - pB.altFt) * bestFrac : b.altFt;

              const crashLat = (latA + latB) / 2;
              const crashLon = (lonA + lonB) / 2;
              const crashAltFt = (altA + altB) / 2;

              const vA = currentVel.get(a.acid) ?? { gsEast: 0, gsNorth: 0 };
              const vB = currentVel.get(b.acid) ?? { gsEast: 0, gsNorth: 0 };
              const closingMps = Math.hypot(vA.gsEast - vB.gsEast, vA.gsNorth - vB.gsNorth);

              crash = {
                kind: eventKind,
                timeSec: Math.max(0, crashTime),
                pair: [a.acid, b.acid],
                lat: crashLat,
                lon: crashLon,
                altM: crashAltFt * FT_TO_M,
                altFt: crashAltFt,
                distanceM: Math.round(minSubHorizM),
                closingSpeedKt: Math.round(closingMps * MPS_TO_KT),
              };

              events.push({
                timeSec: crash.timeSec,
                label: eventKind === 'crash' ? `CRASH: ${a.acid} × ${b.acid}` : `NMAC: ${a.acid} × ${b.acid}`,
                raw:
                  eventKind === 'crash'
                    ? `MID-AIR COLLISION between ${a.acid} and ${b.acid} at ${Math.round(crashAltFt)} ft`
                    : `NEAR MID-AIR COLLISION (NMAC) between ${a.acid} and ${b.acid} at ${Math.round(crashAltFt)} ft`,
              });

              // Update separation snapshot to exact impact/NMAC distance so HUD matches
              closest = {
                timeSec: crash.timeSec,
                pair: [a.acid, b.acid],
                horizM: minSubHorizM,
                horizNm: minSubHorizM / NM_TO_M,
                vertFt: minSubVertFt,
                nmac: true,
                conflict: true,
                caution: false,
              };

              // Trim final sample of colliding aircraft to exact crash timestamp
              for (const ac of activeList) {
                const last = ac.samples[ac.samples.length - 1];
                if (last && pA && pB) {
                  const prev = prevPos.get(ac.acid);
                  if (prev) {
                    last.timeSec = crash.timeSec;
                    last.lat = prev.lat + (ac.lat - prev.lat) * bestFrac;
                    last.lon = prev.lon + (ac.lon - prev.lon) * bestFrac;
                    last.altFt = prev.altFt + (ac.altFt - prev.altFt) * bestFrac;
                    last.altM = last.altFt * FT_TO_M;
                  }
                }
              }
            }
          }
        }
      }

      if (closest) separations.push(closest);
    }

    // Update previous positions for next step's continuous check
    for (const ac of activeList) {
      const v = currentVel.get(ac.acid) ?? { gsEast: 0, gsNorth: 0 };
      prevPos.set(ac.acid, {
        lat: ac.lat,
        lon: ac.lon,
        altFt: ac.altFt,
        gsEast: v.gsEast,
        gsNorth: v.gsNorth,
      });
    }

    // Stop simulation immediately upon mid-air collision
    const detectedCrash: CrashEvent | null = crash;
    if (detectedCrash) {
      maxDuration = Math.max(stepSec, detectedCrash.timeSec);
      break;
    }

    if (step === totalSteps) break;

    // Advance kinematics by stepSec
    for (const ac of activeList) {
      const isQuad = ac.vehicleKind === 'quadrotor';
      const isFwUav = ac.vehicleKind === 'fixedwing_uav';
      const wptRadiusM = isQuad ? 18 : isFwUav ? 90 : 650;

      // 1. LNAV steering toward active waypoint
      if (ac.lnav && ac.activeWptIdx < ac.waypoints.length) {
        const wpt = ac.waypoints[ac.activeWptIdx];
        const { bearingDeg, distM } = qdrdist(ac.lat, ac.lon, wpt.lat, wpt.lon);
        ac.targetHdgDeg = bearingDeg;
        if (wpt.altFt !== null && ac.targetAltFt === null) {
          ac.targetAltFt = wpt.altFt;
        }
        if (distM < wptRadiusM) {
          ac.activeWptIdx++;
          // Quadrotors hover cleanly at final waypoint if no further waypoints
          if (isQuad && ac.activeWptIdx >= ac.waypoints.length) {
            ac.targetSpdKt = 0;
          }
        }
      }

      // 2. Speed dynamics
      const spdErr = ac.targetSpdKt - ac.spdKt;
      const accelKtPerSec = isQuad ? 6.0 : isFwUav ? 4.0 : 2.5;
      const maxDSpd = accelKtPerSec * stepSec;
      ac.spdKt = Math.max(0, ac.spdKt + Math.max(-maxDSpd, Math.min(maxDSpd, spdErr)));

      // 3. Heading & realistic bank/roll dynamics
      const hdgErr = normalizeDeltaDeg(ac.targetHdgDeg - ac.hdgDeg);
      const maxTurnRateDegPerSec = isQuad ? 30.0 : isFwUav ? 8.0 : 2.8;
      const desiredTurnRate = Math.max(
        -maxTurnRateDegPerSec,
        Math.min(maxTurnRateDegPerSec, hdgErr * (isQuad ? 1.2 : 0.55))
      );
      ac.hdgDeg = (ac.hdgDeg + desiredTurnRate * stepSec + 360) % 360;

      const tasMps = ac.spdKt * KT_TO_MPS;
      const omegaRad = desiredTurnRate * DEG2RAD;
      const maxBank = isQuad ? 18 : isFwUav ? 35 : 28;
      const desiredRollDeg = Math.max(
        -maxBank,
        Math.min(maxBank, Math.atan((tasMps * omegaRad) / G_MPS2) * RAD2DEG)
      );
      const rollAlpha = Math.min(1, stepSec * (isQuad ? 3.5 : 1.8));
      ac.rollDeg += (desiredRollDeg - ac.rollDeg) * rollAlpha;

      // 4. Vertical speed & altitude dynamics
      let desiredVsFpm = 0;
      const defaultVs = isQuad ? 500 : isFwUav ? 800 : 1500;
      if (ac.targetAltFt !== null) {
        const altErr = ac.targetAltFt - ac.altFt;
        const maxVs = Math.abs(ac.commandedVsFpm ?? defaultVs) || defaultVs;
        if (Math.abs(altErr) < (isQuad ? 2 : 15)) {
          desiredVsFpm = 0;
          ac.altFt = ac.targetAltFt;
        } else {
          const proportionalVs = altErr * (isQuad ? 6.0 : 3.0);
          desiredVsFpm = Math.max(-maxVs, Math.min(maxVs, proportionalVs));
        }
      } else if (ac.commandedVsFpm !== null) {
        desiredVsFpm = ac.commandedVsFpm;
      }

      const vsAlpha = Math.min(1, stepSec * (isQuad ? 3.0 : 1.5));
      ac.vsFpm += (desiredVsFpm - ac.vsFpm) * vsAlpha;
      ac.altFt = Math.max(isQuad ? 15 : 100, ac.altFt + (ac.vsFpm / 60) * stepSec);

      // Pitch attitude: quadrotors tilt nose-DOWN when flying forward; fixed-wing pitches with climb/descent
      let desiredPitchDeg: number;
      if (isQuad) {
        desiredPitchDeg = Math.max(-18, Math.min(4, -ac.spdKt * 0.42));
      } else {
        const vsMps = (ac.vsFpm * FT_TO_M) / 60;
        const fpaDeg = Math.atan2(vsMps, Math.max(12, tasMps)) * RAD2DEG;
        desiredPitchDeg = Math.max(-18, Math.min(22, fpaDeg + 1.5));
      }
      const pitchAlpha = Math.min(1, stepSec * (isQuad ? 3.5 : 2.0));
      ac.pitchDeg += (desiredPitchDeg - ac.pitchDeg) * pitchAlpha;

      // 5. Horizontal position update with wind
      const wind = interpolateWind(parsed.windLayers, ac.altFt);
      const hdgRad = ac.hdgDeg * DEG2RAD;
      const eastMps = Math.sin(hdgRad) * tasMps + wind.eastMps;
      const northMps = Math.cos(hdgRad) * tasMps + wind.northMps;
      const moved = moveLatLonEN(ac.lat, ac.lon, eastMps * stepSec, northMps * stepSec);
      ac.lat = moved.lat;
      ac.lon = moved.lon;
    }
  }

  const aircraft: AircraftTrack[] = aircraftOrder.map((acid) => {
    const ac = aircraftMap.get(acid)!;
    return {
      acid: ac.acid,
      acType: ac.acType,
      vehicleKind: ac.vehicleKind,
      colorHex: ac.colorHex,
      modelUrl: ac.modelUrl,
      spawnTimeSec: ac.spawnTimeSec,
      despawnTimeSec: ac.despawnTimeSec,
      waypoints: ac.waypoints,
      samples: ac.samples,
    };
  });

  // Compute scenario center
  let centerLat = parsed.pan?.lat ?? 45.5;
  let centerLon = parsed.pan?.lon ?? 9.2;
  if (!parsed.pan && aircraft.length > 0 && aircraft[0].samples.length > 0) {
    let sumLat = 0;
    let sumLon = 0;
    let count = 0;
    for (const ac of aircraft) {
      if (ac.samples.length > 0) {
        sumLat += ac.samples[0].lat;
        sumLon += ac.samples[0].lon;
        count++;
      }
    }
    if (count > 0) {
      centerLat = sumLat / count;
      centerLon = sumLon / count;
    }
  }

  return {
    scenarioName: parsed.name,
    rawText: parsed.rawText,
    profile,
    durationSec: maxDuration,
    dt: stepSec,
    centerLat,
    centerLon,
    aircraft,
    events,
    separations,
    cpa,
    crash,
    warnings: parsed.warnings,
  };
}
