import './style.css';
import { parseScnFile } from './sim/scnParser';
import { simulateScenario } from './sim/flightEngine';
import { SAMPLE_SCENARIOS } from './sim/sampleScenarios';
import { SimulationResult } from './sim/types';
import {
  CameraMode,
  GlobeFlightViewer,
  ImageryMode,
  LightingMode,
} from './viewer/globeViewer';
import { VideoRecorder } from './viewer/videoRecorder';

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function parseClockInput(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return parseFloat(trimmed);
  }
  const parts = trimmed.split(':').map((p) => parseFloat(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

const container = document.getElementById('cesiumContainer')!;
const scenarioSubtitle = document.getElementById('scenarioSubtitle')!;
const scnFileInput = document.getElementById('scnFileInput') as HTMLInputElement;
const sampleSelect = document.getElementById('sampleSelect') as HTMLSelectElement;
const dropOverlay = document.getElementById('dropOverlay')!;

const aircraftCardsEl = document.getElementById('aircraftCards')!;
const separationCard = document.getElementById('separationCard')!;
const sepStatusBadge = document.getElementById('sepStatusBadge')!;
const sepHoriz = document.getElementById('sepHoriz')!;
const sepVert = document.getElementById('sepVert')!;
const sepPair = document.getElementById('sepPair')!;
const sepCpa = document.getElementById('sepCpa')!;

const crashBanner = document.getElementById('crashBanner')!;
const crashTitle = document.getElementById('crashTitle')!;
const crashSubtitle = document.getElementById('crashSubtitle')!;
const crashStats = document.getElementById('crashStats')!;
const crashInspectBtn = document.getElementById('crashInspectBtn')!;
const crashRewindBtn = document.getElementById('crashRewindBtn')!;
const crashRestartBtn = document.getElementById('crashRestartBtn')!;

const editorDrawer = document.getElementById('editorDrawer')!;
const toggleEditorBtn = document.getElementById('toggleEditorBtn')!;
const closeEditorBtn = document.getElementById('closeEditorBtn')!;
const editorFilename = document.getElementById('editorFilename')!;
const scnTextarea = document.getElementById('scnTextarea') as HTMLTextAreaElement;
const editorWarnings = document.getElementById('editorWarnings')!;
const runScnBtn = document.getElementById('runScnBtn')!;

const playPauseBtn = document.getElementById('playPauseBtn')!;
const resetBtn = document.getElementById('resetBtn')!;
const resetAngleBtn = document.getElementById('resetAngleBtn')!;
const timeDisplay = document.getElementById('timeDisplay')!;
const timelineSlider = document.getElementById('timelineSlider') as HTMLInputElement;
const eventMarkers = document.getElementById('eventMarkers')!;

const toggleTrails = document.getElementById('toggleTrails') as HTMLInputElement;
const toggleZones = document.getElementById('toggleZones') as HTMLInputElement;
const zonesLabel = document.getElementById('zonesLabel')!;
const toggleClouds = document.getElementById('toggleClouds') as HTMLInputElement;
const toggleLabels = document.getElementById('toggleLabels') as HTMLInputElement;
const toggleDropLines = document.getElementById('toggleDropLines') as HTMLInputElement;
const toggleStopOnNmac = document.getElementById('toggleStopOnNmac') as HTMLInputElement;

const openRecModalBtn = document.getElementById('openRecModalBtn')!;
const recModal = document.getElementById('recModal')!;
const closeRecModalBtn = document.getElementById('closeRecModalBtn')!;
const recStartInput = document.getElementById('recStartInput') as HTMLInputElement;
const recEndInput = document.getElementById('recEndInput') as HTMLInputElement;
const recSetStartNow = document.getElementById('recSetStartNow')!;
const recSetEndNow = document.getElementById('recSetEndNow')!;
const recFullRangeBtn = document.getElementById('recFullRangeBtn')!;
const recNext30Btn = document.getElementById('recNext30Btn')!;
const recNext60Btn = document.getElementById('recNext60Btn')!;
const recSpeedSelect = document.getElementById('recSpeedSelect') as HTMLSelectElement;
const recFpsSelect = document.getElementById('recFpsSelect') as HTMLSelectElement;
const recHudStamp = document.getElementById('recHudStamp') as HTMLInputElement;
const recErrorMsg = document.getElementById('recErrorMsg')!;
const recDurationHint = document.getElementById('recDurationHint')!;
const startRecBtn = document.getElementById('startRecBtn')!;
const recActiveBar = document.getElementById('recActiveBar')!;
const recProgressText = document.getElementById('recProgressText')!;
const stopRecBtn = document.getElementById('stopRecBtn')!;
const toastEl = document.getElementById('toast')!;

let currentSim: SimulationResult | null = null;
let isScrubbing = false;
let lastHudUpdateMs = 0;
let lastRenderedPlaying: boolean | null = null;
let toastTimer: number | null = null;

function showToast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.add('hidden'), 4500);
}

const viewer = new GlobeFlightViewer(container, {
  onTick: (simTimeSec, isPlaying) => {
    // Only mutate button DOM when play/pause state actually changes (prevents destroying text node mid-click!)
    if (lastRenderedPlaying !== isPlaying) {
      lastRenderedPlaying = isPlaying;
      playPauseBtn.textContent = isPlaying ? '❚❚' : '▶';
      playPauseBtn.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
    }
    if (!isScrubbing) {
      timelineSlider.value = simTimeSec.toFixed(1);
    }
    if (currentSim) {
      timeDisplay.textContent = `${formatClock(simTimeSec)} / ${formatClock(currentSim.durationSec)}`;
      const nowMs = performance.now();
      if (nowMs - lastHudUpdateMs > 100) {
        lastHudUpdateMs = nowMs;
        updateTelemetryHud(simTimeSec);
      }
    }
  },
  onSelectAircraft: (acid) => {
    highlightSelectedCard(acid);
  },
  onViewOffsetChange: (hasCustomAngle) => {
    resetAngleBtn.classList.toggle('btn-reset-active', hasCustomAngle);
  },
  onCrash: (crash) => {
    const isNmac = crash.kind === 'nmac';
    crashTitle.textContent = isNmac ? 'NEAR MID-AIR COLLISION (NMAC)' : 'MID-AIR COLLISION DETECTED';
    crashSubtitle.textContent = isNmac
      ? `${crash.pair[0]} × ${crash.pair[1]} entered NMAC envelope at T+ ${formatClock(crash.timeSec)} — simulation halted`
      : `${crash.pair[0]} × ${crash.pair[1]} collided at T+ ${formatClock(crash.timeSec)} — simulation halted`;
    crashStats.innerHTML = `
      <div>
        <div class="metric-label">ALTITUDE</div>
        <div class="metric-val">${Math.round(crash.altFt).toLocaleString()} ft</div>
      </div>
      <div>
        <div class="metric-label">CLOSING SPD</div>
        <div class="metric-val">${crash.closingSpeedKt} kt</div>
      </div>
      <div>
        <div class="metric-label">${isNmac ? 'SEPARATION' : 'IMPACT DIST'}</div>
        <div class="metric-val">${crash.distanceM} m</div>
      </div>
    `;
    crashBanner.classList.remove('hidden');
  },
});

const recorder = new VideoRecorder(viewer);

function buildAircraftCards(sim: SimulationResult): void {
  aircraftCardsEl.innerHTML = '';

  for (const ac of sim.aircraft) {
    const card = document.createElement('div');
    card.className = 'glass-card ac-card';
    card.dataset.acid = ac.acid;
    card.style.borderLeftColor = ac.colorHex;

    card.innerHTML = `
      <div class="ac-title-row">
        <div class="ac-callsign">
          <span class="ac-dot" style="background:${ac.colorHex}"></span>
          <span>${ac.acid}</span>
        </div>
        <span class="ac-type">${ac.acType}</span>
      </div>
      <div class="telemetry-grid">
        <div>
          <div class="metric-label">ALTITUDE</div>
          <div class="metric-val" data-field="alt">--</div>
        </div>
        <div>
          <div class="metric-label">SPEED</div>
          <div class="metric-val" data-field="spd">--</div>
        </div>
        <div>
          <div class="metric-label">HEADING</div>
          <div class="metric-val" data-field="hdg">--</div>
        </div>
        <div>
          <div class="metric-label">VERT SPD</div>
          <div class="metric-val" data-field="vs">--</div>
        </div>
        <div>
          <div class="metric-label">GROUND SPD</div>
          <div class="metric-val" data-field="gs">--</div>
        </div>
        <div>
          <div class="metric-label">TO GOAL</div>
          <div class="metric-val" data-field="goal">--</div>
        </div>
      </div>
      <div class="attitude-row">
        <span data-field="pitch">PITCH +0.0°</span>
        <span data-field="roll">BANK 0.0°</span>
      </div>
    `;

    card.addEventListener('click', () => {
      viewer.selectAircraft(ac.acid);
      highlightSelectedCard(ac.acid);
    });

    aircraftCardsEl.appendChild(card);
  }

  highlightSelectedCard(viewer.getSelectedAcid());
}

function highlightSelectedCard(acid: string | null): void {
  const cards = aircraftCardsEl.querySelectorAll<HTMLElement>('.ac-card');
  cards.forEach((c) => {
    c.classList.toggle('selected', c.dataset.acid === acid);
  });
}

function updateTelemetryHud(simTimeSec: number): void {
  if (!currentSim) return;

  for (const ac of currentSim.aircraft) {
    const card = aircraftCardsEl.querySelector<HTMLElement>(`.ac-card[data-acid="${ac.acid}"]`);
    if (!card) continue;
    const t = viewer.getInterpolatedTelemetry(ac, simTimeSec);
    if (!t) continue;

    const set = (field: string, val: string) => {
      const el = card.querySelector(`[data-field="${field}"]`);
      if (el) el.textContent = val;
    };

    set('alt', `${Math.round(t.altFt).toLocaleString()} ft`);
    set('spd', `${Math.round(t.spdKt)} kt`);
    set('hdg', `${String(Math.round(t.hdgDeg) % 360).padStart(3, '0')}°`);
    const vsSign = t.vsFpm > 20 ? '+' : '';
    set('vs', `${vsSign}${Math.round(t.vsFpm)} fpm`);
    set('gs', `${Math.round(t.gsKt)} kt`);
    set('goal', t.distToGoalNm !== null ? `${t.distToGoalNm.toFixed(1)} NM` : '—');
    const pSign = t.pitchDeg >= 0 ? '+' : '';
    const rDir = Math.abs(t.rollDeg) < 0.5 ? '' : t.rollDeg > 0 ? 'R ' : 'L ';
    set('pitch', `PITCH ${pSign}${t.pitchDeg.toFixed(1)}°`);
    set('roll', `BANK ${rDir}${Math.abs(t.rollDeg).toFixed(1)}°`);
  }

  // Update separation monitor when >= 2 aircraft
  if (currentSim.separations.length > 0) {
    separationCard.classList.remove('hidden');
    const idx = Math.min(
      currentSim.separations.length - 1,
      Math.max(0, Math.round(simTimeSec / currentSim.dt))
    );
    const sep = currentSim.separations[idx];
    const isUav = currentSim.profile === 'uav';
    if (sep) {
      sepHoriz.textContent = isUav ? `${Math.round(sep.horizM)} m` : `${sep.horizNm.toFixed(2)} NM`;
      sepVert.textContent = isUav
        ? `${Math.round(sep.vertFt * 0.3048)} m`
        : `${Math.round(sep.vertFt).toLocaleString()} ft`;
      sepPair.textContent = `Closest pair: ${sep.pair[0]} ↔ ${sep.pair[1]}`;

      sepStatusBadge.className = 'status-pill';
      if (currentSim.crash && simTimeSec >= currentSim.crash.timeSec - 0.1) {
        sepStatusBadge.classList.add(currentSim.crash.kind === 'nmac' ? 'status-warn' : 'status-danger');
        sepStatusBadge.textContent = currentSim.crash.kind === 'nmac' ? 'NMAC' : 'CRASH';
      } else if (sep.nmac) {
        sepStatusBadge.classList.add('status-danger');
        sepStatusBadge.textContent = 'NMAC';
      } else if (sep.conflict) {
        sepStatusBadge.classList.add('status-danger');
        sepStatusBadge.textContent = 'CONFLICT';
      } else if (sep.caution) {
        sepStatusBadge.classList.add('status-warn');
        sepStatusBadge.textContent = 'CAUTION';
      } else {
        sepStatusBadge.classList.add('status-ok');
        sepStatusBadge.textContent = 'SAFE';
      }
    }

    if (currentSim.cpa) {
      const c = currentSim.cpa;
      if (currentSim.crash) {
        const tag = currentSim.crash.kind === 'nmac' ? 'NMAC' : 'IMPACT';
        sepCpa.textContent = `${tag} @ ${formatClock(currentSim.crash.timeSec)} (${currentSim.crash.distanceM} m)`;
      } else if (isUav) {
        sepCpa.textContent = `CPA: ${Math.round(c.minHorizNm * 1852)} m · Δ${Math.round(c.vertAtCpaFt * 0.3048)} m @ ${formatClock(c.timeSec)}`;
      } else {
        sepCpa.textContent = `CPA: ${c.minHorizNm.toFixed(2)} NM · Δ${Math.round(c.vertAtCpaFt)} ft @ ${formatClock(c.timeSec)}`;
      }
    } else {
      sepCpa.textContent = '';
    }
  } else {
    separationCard.classList.add('hidden');
  }
}

function renderEventMarkers(sim: SimulationResult): void {
  eventMarkers.innerHTML = '';
  if (sim.durationSec <= 0) return;
  for (const ev of sim.events) {
    if (ev.timeSec <= 0) continue;
    const isCrash = ev.label.startsWith('CRASH:') || ev.label.startsWith('NMAC:');
    if (!isCrash && ev.timeSec >= sim.durationSec) continue;
    const tick = document.createElement('div');
    tick.className = isCrash ? 'event-tick event-crash' : 'event-tick';
    tick.style.left = `${Math.min(100, (ev.timeSec / sim.durationSec) * 100)}%`;
    tick.title = `${formatClock(ev.timeSec)} — ${ev.label}`;
    eventMarkers.appendChild(tick);
  }
}

function loadScnText(text: string, filename: string): void {
  if (recorder.isRecording()) {
    recorder.stop();
    recActiveBar.classList.add('hidden');
  }
  crashBanner.classList.add('hidden');
  const parsed = parseScnFile(text, filename);
  const sim = simulateScenario(parsed, { stopOnNmac: toggleStopOnNmac.checked });
  currentSim = sim;

  const profileTag = sim.profile === 'uav' ? 'U-Space UAV' : 'ATC Aviation';
  scenarioSubtitle.textContent = `${filename} · ${sim.aircraft.length} vehicles (${profileTag}) · ${formatClock(sim.durationSec)}`;
  zonesLabel.textContent = sim.profile === 'uav' ? '50 m Zones' : '5 NM Zones';
  editorFilename.textContent = filename;
  scnTextarea.value = text;
  editorWarnings.textContent = sim.warnings.join(' · ');

  timelineSlider.min = '0';
  timelineSlider.max = String(sim.durationSec);
  timelineSlider.value = '0';
  renderEventMarkers(sim);

  viewer.loadSimulation(sim);
  buildAircraftCards(sim);
  updateTelemetryHud(0);
  syncCameraButtons(viewer.getCameraMode());
}

// Populate sample scenarios dropdown
for (const s of SAMPLE_SCENARIOS) {
  const opt = document.createElement('option');
  opt.value = s.id;
  opt.textContent = `Sample: ${s.title}`;
  sampleSelect.appendChild(opt);
}

sampleSelect.addEventListener('change', () => {
  const found = SAMPLE_SCENARIOS.find((s) => s.id === sampleSelect.value);
  if (found) loadScnText(found.content, found.filename);
});

// File upload
scnFileInput.addEventListener('change', async () => {
  const file = scnFileInput.files?.[0];
  if (!file) return;
  const text = await file.text();
  loadScnText(text, file.name);
  scnFileInput.value = '';
});

// Drag & Drop .scn anywhere on window
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  dropOverlay.classList.remove('hidden');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.classList.add('hidden');
});
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.classList.add('hidden');
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  const text = await file.text();
  loadScnText(text, file.name);
});

// Editor drawer
toggleEditorBtn.addEventListener('click', () => {
  editorDrawer.classList.toggle('hidden');
});
closeEditorBtn.addEventListener('click', () => {
  editorDrawer.classList.add('hidden');
});
runScnBtn.addEventListener('click', () => {
  loadScnText(scnTextarea.value, editorFilename.textContent || 'custom.scn');
});

// Playback controls
function togglePlayPause(): void {
  if (currentSim?.crash && viewer.getCurrentSimTimeSec() >= currentSim.crash.timeSec - 0.1) {
    crashBanner.classList.add('hidden');
    viewer.setSimTimeSec(0);
    viewer.setPlaying(true);
    return;
  }
  const next = !viewer.isPlaying();
  viewer.setPlaying(next);
  lastRenderedPlaying = next;
  playPauseBtn.textContent = next ? '❚❚' : '▶';
}

playPauseBtn.addEventListener('click', () => {
  playPauseBtn.blur();
  togglePlayPause();
});
resetBtn.addEventListener('click', () => {
  resetBtn.blur();
  crashBanner.classList.add('hidden');
  viewer.setSimTimeSec(0);
  viewer.setPlaying(true);
});
resetAngleBtn.addEventListener('click', () => {
  resetAngleBtn.blur();
  viewer.resetCameraAngle();
});

crashInspectBtn.addEventListener('click', () => {
  crashBanner.classList.add('hidden');
  viewer.setCameraMode('orbit');
  syncCameraButtons('orbit');
});
crashRewindBtn.addEventListener('click', () => {
  if (!currentSim?.crash) return;
  crashBanner.classList.add('hidden');
  viewer.setSimTimeSec(Math.max(0, currentSim.crash.timeSec - 10));
  viewer.setPlaying(true);
});
crashRestartBtn.addEventListener('click', () => {
  crashBanner.classList.add('hidden');
  viewer.setSimTimeSec(0);
  viewer.setPlaying(true);
});

timelineSlider.addEventListener('pointerdown', () => {
  isScrubbing = true;
});
timelineSlider.addEventListener('input', () => {
  const t = parseFloat(timelineSlider.value);
  if (currentSim?.crash && t < currentSim.crash.timeSec - 0.15) {
    crashBanner.classList.add('hidden');
  }
  viewer.setSimTimeSec(t);
  updateTelemetryHud(t);
});
window.addEventListener('pointerup', () => {
  isScrubbing = false;
});

// Speed selector
document.querySelectorAll<HTMLButtonElement>('#speedGroup button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mult = parseFloat(btn.dataset.speed || '1');
    viewer.setSpeedMultiplier(mult);
    document.querySelectorAll('#speedGroup button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
  });
});

// Camera mode selector
function syncCameraButtons(mode: CameraMode): void {
  document.querySelectorAll<HTMLButtonElement>('#cameraGroup button').forEach((b) => {
    b.classList.toggle('active', b.dataset.cam === mode);
  });
}

document.querySelectorAll<HTMLButtonElement>('#cameraGroup button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.cam as CameraMode;
    viewer.setCameraMode(mode);
    syncCameraButtons(mode);
  });
});

// Imagery selector
document.querySelectorAll<HTMLButtonElement>('#imageryGroup button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.imagery as ImageryMode;
    viewer.setImageryMode(mode);
    document.querySelectorAll('#imageryGroup button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
  });
});

// Lighting selector
document.querySelectorAll<HTMLButtonElement>('#lightingGroup button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.lighting as LightingMode;
    viewer.setLightingMode(mode);
    document.querySelectorAll('#lightingGroup button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
  });
});

// Layer toggles
toggleTrails.addEventListener('change', () => viewer.setShowTrails(toggleTrails.checked));
toggleZones.addEventListener('change', () => viewer.setShowSafetyZones(toggleZones.checked));
toggleClouds.addEventListener('change', () => viewer.setShowClouds(toggleClouds.checked));
toggleLabels.addEventListener('change', () => viewer.setShowLabels(toggleLabels.checked));
toggleDropLines.addEventListener('change', () => viewer.setShowDropLines(toggleDropLines.checked));
toggleStopOnNmac.addEventListener('change', () => {
  if (!currentSim) return;
  loadScnText(currentSim.rawText, currentSim.scenarioName);
  showToast(toggleStopOnNmac.checked ? 'Stop on NMAC enabled' : 'Stop on NMAC disabled (physical crashes still halt)');
});

// Video Recording UI
function updateRecDurationHint(): void {
  if (!currentSim) return;
  const s = parseClockInput(recStartInput.value);
  const e = parseClockInput(recEndInput.value);
  const spd = parseFloat(recSpeedSelect.value) || 1;
  if (s === null || e === null || e <= s) {
    recDurationHint.textContent = 'Invalid time range';
    return;
  }
  const realSec = (e - s) / spd;
  recDurationHint.textContent = `Estimated video length: ~${formatClock(Math.ceil(realSec))} (${Math.round(e - s)}s sim @ ${spd}×)`;
}

openRecModalBtn.addEventListener('click', () => {
  if (recorder.isRecording()) {
    recorder.stop();
    return;
  }
  if (!currentSim) return;
  recStartInput.value = formatClock(0);
  recEndInput.value = formatClock(currentSim.durationSec);
  recErrorMsg.textContent = '';
  updateRecDurationHint();
  recModal.classList.remove('hidden');
});

closeRecModalBtn.addEventListener('click', () => recModal.classList.add('hidden'));
recModal.addEventListener('click', (ev) => {
  if (ev.target === recModal) recModal.classList.add('hidden');
});

recStartInput.addEventListener('input', updateRecDurationHint);
recEndInput.addEventListener('input', updateRecDurationHint);
recSpeedSelect.addEventListener('change', updateRecDurationHint);

recSetStartNow.addEventListener('click', () => {
  recStartInput.value = formatClock(viewer.getCurrentSimTimeSec());
  updateRecDurationHint();
});
recSetEndNow.addEventListener('click', () => {
  recEndInput.value = formatClock(viewer.getCurrentSimTimeSec());
  updateRecDurationHint();
});
recFullRangeBtn.addEventListener('click', () => {
  if (!currentSim) return;
  recStartInput.value = formatClock(0);
  recEndInput.value = formatClock(currentSim.durationSec);
  updateRecDurationHint();
});
recNext30Btn.addEventListener('click', () => {
  if (!currentSim) return;
  const now = viewer.getCurrentSimTimeSec();
  recStartInput.value = formatClock(now);
  recEndInput.value = formatClock(Math.min(currentSim.durationSec, now + 30));
  updateRecDurationHint();
});
recNext60Btn.addEventListener('click', () => {
  if (!currentSim) return;
  const now = viewer.getCurrentSimTimeSec();
  recStartInput.value = formatClock(now);
  recEndInput.value = formatClock(Math.min(currentSim.durationSec, now + 60));
  updateRecDurationHint();
});

startRecBtn.addEventListener('click', () => {
  if (!currentSim) return;
  const startSec = parseClockInput(recStartInput.value);
  const endSec = parseClockInput(recEndInput.value);

  if (startSec === null || endSec === null) {
    recErrorMsg.textContent = 'Enter valid MM:SS or second values.';
    return;
  }
  if (startSec < 0 || endSec > currentSim.durationSec + 0.5) {
    recErrorMsg.textContent = `Range must be between 00:00 and ${formatClock(currentSim.durationSec)}.`;
    return;
  }
  if (endSec <= startSec + 0.5) {
    recErrorMsg.textContent = 'End time must be greater than start time.';
    return;
  }

  recErrorMsg.textContent = '';
  recModal.classList.add('hidden');
  recActiveBar.classList.remove('hidden');

  const speedMultiplier = parseFloat(recSpeedSelect.value) || 2;
  const fps = parseInt(recFpsSelect.value, 10) || 30;

  recorder.start(
    {
      startSec,
      endSec: Math.min(endSec, currentSim.durationSec),
      fps,
      speedMultiplier,
      includeHudStamp: recHudStamp.checked,
      filenamePrefix: currentSim.scenarioName,
    },
    (timeSec) => {
      if (!currentSim) return '';
      const selAcid = viewer.getSelectedAcid();
      const ac =
        currentSim.aircraft.find((a) => a.acid === selAcid) ?? currentSim.aircraft[0];
      if (!ac) return '';
      const t = viewer.getInterpolatedTelemetry(ac, timeSec);
      if (!t) return ac.acid;
      return `${ac.acid} (${ac.acType}) · ${Math.round(t.altFt).toLocaleString()} ft · ${Math.round(t.spdKt)} kt · HDG ${String(Math.round(t.hdgDeg) % 360).padStart(3, '0')}°`;
    },
    {
      onProgress: (curr, _s, end) => {
        recProgressText.textContent = `REC ${formatClock(curr)} → ${formatClock(end)}`;
      },
      onComplete: (filename, sizeBytes) => {
        recActiveBar.classList.add('hidden');
        const mb = (sizeBytes / (1024 * 1024)).toFixed(1);
        showToast(`Video saved: ${filename} (${mb} MB)`);
      },
      onError: (msg) => {
        recActiveBar.classList.add('hidden');
        showToast(`Recording error: ${msg}`);
      },
    }
  );
});

stopRecBtn.addEventListener('click', () => {
  recorder.stop();
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (
    document.activeElement === scnTextarea ||
    document.activeElement === recStartInput ||
    document.activeElement === recEndInput
  ) {
    return;
  }
  if (e.code === 'Space') {
    e.preventDefault();
    togglePlayPause();
  } else if (e.key === 'r' || e.key === 'R') {
    viewer.setSimTimeSec(0);
  } else if (e.key === 'v' || e.key === 'V') {
    viewer.resetCameraAngle();
  }
});

// Keep left sidebar & editor drawer positioned cleanly below the top bar at any viewport width
const hudTopEl = document.querySelector<HTMLElement>('.hud-top');
if (hudTopEl) {
  const syncSideTop = () => {
    const rect = hudTopEl.getBoundingClientRect();
    document.documentElement.style.setProperty('--hud-side-top', `${Math.ceil(rect.bottom + 10)}px`);
  };
  syncSideTop();
  new ResizeObserver(syncSideTop).observe(hudTopEl);
  window.addEventListener('resize', syncSideTop);
}

// Load initial sample scenario immediately
loadScnText(SAMPLE_SCENARIOS[0].content, SAMPLE_SCENARIOS[0].filename);
