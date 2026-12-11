import { ParsedCommand, ParsedScenario, WindLayer } from './types';

/**
 * Parse BlueSky timestamp strings like "00:02:15.50" or "00:00:00" into seconds.
 */
export function parseTimestamp(ts: string): number {
  const parts = ts.trim().split(':');
  if (parts.length !== 3) return 0;
  const h = parseFloat(parts[0]) || 0;
  const m = parseFloat(parts[1]) || 0;
  const s = parseFloat(parts[2]) || 0;
  return h * 3600 + m * 60 + s;
}

/**
 * Parse BlueSky altitude token ("FL350", "35000", "10000ft") into feet.
 */
export function parseAltitudeFt(token: string | undefined): number | null {
  if (!token) return null;
  const upper = token.trim().toUpperCase();
  if (!upper) return null;
  if (upper.startsWith('FL')) {
    const fl = parseFloat(upper.slice(2));
    return Number.isFinite(fl) ? fl * 100 : null;
  }
  const num = parseFloat(upper.replace(/FT$/i, ''));
  return Number.isFinite(num) ? num : null;
}

/**
 * Parse BlueSky speed token (knots or Mach like 0.78 -> ~450 kt).
 */
export function parseSpeedKt(token: string | undefined): number | null {
  if (!token) return null;
  const upper = token.trim().toUpperCase().replace(/KT$/i, '');
  const num = parseFloat(upper);
  if (!Number.isFinite(num)) return null;
  if (num > 0 && num <= 2.5) {
    // Interpret as Mach number (approx 575 kt per Mach at cruise)
    return num * 575;
  }
  return num;
}

/**
 * Parse a BlueSky .scn scenario file into structured timed commands.
 */
export function parseScnFile(rawText: string, name = 'scenario.scn'): ParsedScenario {
  const lines = rawText.split(/\r?\n/);
  const commands: ParsedCommand[] = [];
  const windLayers: WindLayer[] = [];
  const warnings: string[] = [];

  let dt = 1.0;
  let pan: { lat: number; lon: number } | undefined;
  let holdTimeSec: number | null = null;
  let lastTimeSec = 0;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
      continue;
    }

    let timeSec = lastTimeSec;
    let body = trimmed;

    const gtIdx = trimmed.indexOf('>');
    if (gtIdx !== -1) {
      const left = trimmed.slice(0, gtIdx).trim();
      if (/^\d+:\d+:\d+(\.\d+)?$/.test(left)) {
        timeSec = parseTimestamp(left);
        lastTimeSec = timeSec;
        body = trimmed.slice(gtIdx + 1).trim();
      }
    }

    if (!body) continue;

    // Tokenize keeping comma-joined lat,lon together unless split later
    const tokens = body.split(/\s+/);
    const cmd = tokens[0].toUpperCase();
    const args = tokens.slice(1);

    if (cmd === 'DT' && args.length >= 1) {
      const parsedDt = parseFloat(args[0]);
      if (Number.isFinite(parsedDt) && parsedDt > 0) {
        dt = parsedDt;
      }
      continue;
    }

    if (cmd === 'PAN' && args.length >= 2) {
      const lat = parseFloat(args[0].replace(',', ''));
      const lon = parseFloat(args[1].replace(',', ''));
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        pan = { lat, lon };
      }
      continue;
    }

    if (cmd === 'WIND') {
      if (args[0]?.toUpperCase() === 'LOAD') {
        warnings.push(`External GRIB wind file ignored in browser mode: ${args.slice(1).join(' ')}`);
      } else {
        // WIND lat,lon,alt,wdir,wspd[,alt2,wdir2,wspd2...]
        const flat = args.join(',').split(',').map((s) => s.trim()).filter(Boolean);
        // First 2 are lat, lon; remaining are triples (alt, wdir, wspd)
        for (let i = 2; i + 2 < flat.length; i += 3) {
          const altFt = parseAltitudeFt(flat[i]) ?? 0;
          const dirDeg = parseFloat(flat[i + 1]) || 0;
          const spdKt = parseFloat(flat[i + 2]) || 0;
          windLayers.push({ altFt, dirDeg, spdKt });
        }
        windLayers.sort((a, b) => a.altFt - b.altFt);
      }
      continue;
    }

    if (cmd === 'HOLD' || cmd === 'END') {
      holdTimeSec = holdTimeSec === null ? timeSec : Math.max(holdTimeSec, timeSec);
      commands.push({ timeSec, rawLine: trimmed, cmd, args });
      continue;
    }

    commands.push({ timeSec, rawLine: trimmed, cmd, args });
  }

  commands.sort((a, b) => a.timeSec - b.timeSec);

  return {
    name,
    rawText,
    dt,
    pan,
    windLayers,
    commands,
    holdTimeSec,
    warnings,
  };
}
