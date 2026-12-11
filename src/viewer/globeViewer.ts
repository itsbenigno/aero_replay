import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import { AircraftTrack, CrashEvent, SimulationResult, TelemetryPoint } from '../sim/types';
import { qdrdist } from '../sim/flightEngine';

export type ImageryMode = 'satellite' | 'osm' | 'offline';
export type LightingMode = 'day' | 'golden' | 'night';
export type CameraMode = '1v1' | 'chase' | 'cockpit' | 'orbit' | 'overview';

export interface ViewerCallbacks {
  onTick?: (simTimeSec: number, isPlaying: boolean) => void;
  onSelectAircraft?: (acid: string) => void;
  onCrash?: (crash: CrashEvent) => void;
  onViewOffsetChange?: (hasCustomAngle: boolean) => void;
}

interface AircraftVisuals {
  track: AircraftTrack;
  entity: Cesium.Entity;
  fullPathEntity: Cesium.Entity;
  dropLineEntity: Cesium.Entity;
  safetyZoneEntity: Cesium.Entity;
  goalEntities: Cesium.Entity[];
}

/**
 * Generate a soft cumulus cloud puff canvas texture (100% original procedural texture).
 */
function createCloudTexture(): HTMLCanvasElement {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, size, size);

  const puffs = [
    { x: 128, y: 132, r: 78, a: 0.55 },
    { x: 86, y: 142, r: 62, a: 0.45 },
    { x: 170, y: 144, r: 60, a: 0.45 },
    { x: 112, y: 102, r: 58, a: 0.5 },
    { x: 152, y: 110, r: 52, a: 0.42 },
  ];

  for (const p of puffs) {
    const grad = ctx.createRadialGradient(p.x, p.y, p.r * 0.1, p.x, p.y, p.r);
    grad.addColorStop(0, `rgba(255, 255, 255, ${p.a})`);
    grad.addColorStop(0.55, `rgba(241, 245, 249, ${p.a * 0.55})`);
    grad.addColorStop(1, 'rgba(241, 245, 249, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }

  return canvas;
}

export class GlobeFlightViewer {
  private viewer: Cesium.Viewer;
  private callbacks: ViewerCallbacks;

  private sim: SimulationResult | null = null;
  private startJulian: Cesium.JulianDate = Cesium.JulianDate.now();
  private visuals = new Map<string, AircraftVisuals>();
  private cloudCollection: Cesium.BillboardCollection;
  private cloudCanvas: HTMLCanvasElement;

  private selectedAcid: string | null = null;
  private cameraMode: CameraMode = 'chase';
  private imageryMode: ImageryMode = 'satellite';
  private lightingMode: LightingMode = 'day';

  private showTrails = true;
  private showClouds = true;
  private showLabels = true;
  private showDropLines = true;
  private showSafetyZones = false;

  private chaseDistanceM = 175;
  private oneVsOneZoom = 1.0;
  private smooth1v1HeadingRad: number | null = null;
  private smooth1v1RangeM: number | null = null;

  // User mouse camera angle offsets (right-drag or left-drag in locked views)
  private userYawOffsetRad = 0;
  private userPitchOffsetRad = 0;
  private isRightDragging = false;
  private isLeftDragging = false;
  private dragMoved = false;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private onViewOffsetChange?: (hasOffset: boolean) => void;

  private sepVectorEntity: Cesium.Entity | null = null;
  private sepMidLabelEntity: Cesium.Entity | null = null;
  private crashEntities: Cesium.Entity[] = [];
  private crashTriggered = false;

  private preRenderRemover: Cesium.Event.RemoveCallback;

  constructor(container: HTMLElement, callbacks: ViewerCallbacks = {}) {
    this.callbacks = callbacks;
    this.onViewOffsetChange = callbacks.onViewOffsetChange;
    this.cloudCanvas = createCloudTexture();

    // Disable Cesium Ion default token so the app is 100% open-source with zero Ion calls
    Cesium.Ion.defaultAccessToken = '';

    this.viewer = new Cesium.Viewer(container, {
      animation: false,
      timeline: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      shadows: false,
      shouldAnimate: true,
      baseLayer: false,
      terrainProvider: new Cesium.EllipsoidTerrainProvider(),
      contextOptions: {
        webgl: {
          preserveDrawingBuffer: true,
        },
      },
    });

    // Enable realistic atmospheric sky, sun, fog, and Earth lighting
    const scene = this.viewer.scene;
    scene.globe.enableLighting = true;
    scene.globe.atmosphereLightIntensity = 12.0;
    scene.globe.showGroundAtmosphere = true;
    scene.globe.depthTestAgainstTerrain = false;
    scene.fog.enabled = true;
    scene.fog.density = 0.00014;
    scene.highDynamicRange = true;

    if (scene.skyAtmosphere) {
      scene.skyAtmosphere.show = true;
      scene.skyAtmosphere.atmosphereLightIntensity = 14.0;
    }
    if (scene.sun) scene.sun.show = true;
    if (scene.moon) scene.moon.show = true;

    // Cloud billboards collection
    this.cloudCollection = scene.primitives.add(new Cesium.BillboardCollection());

    // Load default open-source imagery (EOX Sentinel-2 Cloudless)
    this.setImageryMode('satellite');

    // Configure Cesium free camera controller so right-click drag also tilts/rotates camera angle in Orbit & Overview
    const ctrl = scene.screenSpaceCameraController;
    ctrl.tiltEventTypes = [
      Cesium.CameraEventType.RIGHT_DRAG,
      Cesium.CameraEventType.MIDDLE_DRAG,
      Cesium.CameraEventType.PINCH,
      {
        eventType: Cesium.CameraEventType.LEFT_DRAG,
        modifier: Cesium.KeyboardEventModifier.CTRL,
      },
      {
        eventType: Cesium.CameraEventType.LEFT_DRAG,
        modifier: Cesium.KeyboardEventModifier.SHIFT,
      },
    ];
    ctrl.zoomEventTypes = [
      Cesium.CameraEventType.WHEEL,
      Cesium.CameraEventType.PINCH,
    ];

    // Prevent browser context menu on right-click over 3D canvas so right-drag camera rotation is seamless
    scene.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    // Double right-click resets camera angle immediately
    let lastRightClickMs = 0;
    scene.canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 2) {
        const nowMs = performance.now();
        if (nowMs - lastRightClickMs < 320) {
          this.resetCameraAngle();
          lastRightClickMs = 0;
          return;
        }
        lastRightClickMs = nowMs;
        this.isRightDragging = true;
        this.dragMoved = false;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      } else if (e.button === 0) {
        this.isLeftDragging = true;
        this.dragMoved = false;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.isRightDragging && !this.isLeftDragging) return;
      const dx = e.clientX - this.lastMouseX;
      const dy = e.clientY - this.lastMouseY;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;

      if (Math.abs(dx) + Math.abs(dy) > 2) {
        this.dragMoved = true;
      }

      // In 1v1, Chase, and Cockpit modes, dragging with Right-Click (or Left-Click) orbits/rotates the view angle freely
      if (
        this.cameraMode === '1v1' ||
        this.cameraMode === 'chase' ||
        this.cameraMode === 'cockpit'
      ) {
        const sensitivity = this.cameraMode === 'cockpit' ? 0.0035 : 0.0055;
        this.userYawOffsetRad += dx * sensitivity;
        this.userPitchOffsetRad = Math.max(
          Cesium.Math.toRadians(-65),
          Math.min(Cesium.Math.toRadians(65), this.userPitchOffsetRad - dy * sensitivity)
        );
        this.notifyViewOffset();
      } else if (this.isRightDragging) {
        // In Free Orbit or Overview, Cesium handles the drag natively; mark custom angle active so Reset Angle is available
        if (this.dragMoved) {
          this.onViewOffsetChange?.(true);
        }
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (e.button === 2) this.isRightDragging = false;
      if (e.button === 0) this.isLeftDragging = false;
    });

    // Click an aircraft entity to select it (ignore if mouse was dragged)
    const handler = new Cesium.ScreenSpaceEventHandler(scene.canvas);
    handler.setInputAction((movement: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      if (this.dragMoved) return;
      const picked = scene.pick(movement.position);
      if (Cesium.defined(picked) && picked.id instanceof Cesium.Entity) {
        const acid = picked.id.properties?.acid?.getValue(this.viewer.clock.currentTime);
        if (typeof acid === 'string' && this.visuals.has(acid)) {
          this.selectAircraft(acid);
          this.callbacks.onSelectAircraft?.(acid);
        }
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    // Mouse wheel adjusts chase distance or 1v1 zoom
    scene.canvas.addEventListener(
      'wheel',
      (e) => {
        if (this.cameraMode === 'chase') {
          e.preventDefault();
          const factor = e.deltaY > 0 ? 1.12 : 0.89;
          this.chaseDistanceM = Math.max(35, Math.min(3500, this.chaseDistanceM * factor));
          this.notifyViewOffset();
        } else if (this.cameraMode === '1v1') {
          e.preventDefault();
          const factor = e.deltaY > 0 ? 1.12 : 0.89;
          this.oneVsOneZoom = Math.max(0.25, Math.min(5.0, this.oneVsOneZoom * factor));
          this.notifyViewOffset();
        }
      },
      { passive: false }
    );

    // Per-frame camera + telemetry tick
    this.preRenderRemover = scene.preRender.addEventListener(() => {
      this.onFrame();
    });
  }

  public async setImageryMode(mode: ImageryMode): Promise<void> {
    this.imageryMode = mode;
    const layers = this.viewer.imageryLayers;
    layers.removeAll();

    try {
      if (mode === 'satellite') {
        // EOX Sentinel-2 Cloudless (CC BY 4.0 - 100% Open Data, no API key)
        const provider = new Cesium.UrlTemplateImageryProvider({
          url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg',
          maximumLevel: 14,
          credit: new Cesium.Credit(
            'Sentinel-2 cloudless by EOX IT Services GmbH (CC BY 4.0) — Contains modified Copernicus Sentinel data'
          ),
        });
        layers.addImageryProvider(provider);
      } else if (mode === 'osm') {
        const provider = new Cesium.OpenStreetMapImageryProvider({
          url: 'https://tile.openstreetmap.org/',
          credit: new Cesium.Credit('© OpenStreetMap contributors (ODbL)'),
        });
        layers.addImageryProvider(provider);
      } else {
        const provider = await Cesium.TileMapServiceImageryProvider.fromUrl(
          Cesium.buildModuleUrl('Assets/Textures/NaturalEarthII')
        );
        layers.addImageryProvider(provider);
      }
    } catch {
      // Fallback to offline Natural Earth II if network fails
      const fallback = await Cesium.TileMapServiceImageryProvider.fromUrl(
        Cesium.buildModuleUrl('Assets/Textures/NaturalEarthII')
      );
      layers.addImageryProvider(fallback);
    }
  }

  public setLightingMode(mode: LightingMode): void {
    this.lightingMode = mode;
    this.applySolarEpoch();
  }

  private applySolarEpoch(): void {
    const lon = this.sim?.centerLon ?? 9.5;
    // Choose UTC hour so local solar time at scenario longitude matches preset
    const targetLocalHour =
      this.lightingMode === 'day' ? 11.5 : this.lightingMode === 'golden' ? 17.8 : 22.5;
    const utcHour = ((targetLocalHour - lon / 15) % 24 + 24) % 24;
    const h = Math.floor(utcHour);
    const m = Math.floor((utcHour - h) * 60);

    const iso = `2026-06-21T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`;
    const prevElapsed = this.getCurrentSimTimeSec();
    this.startJulian = Cesium.JulianDate.fromIso8601(iso);

    if (this.sim) {
      this.rebuildEntitiesForNewEpoch(prevElapsed);
    } else {
      this.viewer.clock.currentTime = this.startJulian.clone();
    }
  }

  private rebuildEntitiesForNewEpoch(preserveElapsedSec: number): void {
    if (!this.sim) return;
    const wasPlaying = this.viewer.clock.shouldAnimate;
    const mult = this.viewer.clock.multiplier;
    const prevSelected = this.selectedAcid;
    const prevCam = this.cameraMode;
    this.loadSimulationInternal(this.sim, false);
    this.setSimTimeSec(preserveElapsedSec);
    this.viewer.clock.multiplier = mult;
    this.viewer.clock.shouldAnimate = wasPlaying;
    if (prevSelected && this.visuals.has(prevSelected)) {
      this.selectedAcid = prevSelected;
    }
    this.setCameraMode(prevCam);
  }

  public loadSimulation(sim: SimulationResult): void {
    this.sim = sim;
    const lon = sim.centerLon ?? 9.5;
    const targetLocalHour =
      this.lightingMode === 'day' ? 11.5 : this.lightingMode === 'golden' ? 17.8 : 22.5;
    const utcHour = ((targetLocalHour - lon / 15) % 24 + 24) % 24;
    const h = Math.floor(utcHour);
    const m = Math.floor((utcHour - h) * 60);
    this.startJulian = Cesium.JulianDate.fromIso8601(
      `2026-06-21T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`
    );
    this.loadSimulationInternal(sim, true);
  }

  private loadSimulationInternal(sim: SimulationResult, resetCamera: boolean): void {
    this.viewer.entities.removeAll();
    this.visuals.clear();
    this.cloudCollection.removeAll();
    this.sepVectorEntity = null;
    this.sepMidLabelEntity = null;
    this.crashEntities = [];
    this.crashTriggered = false;
    this.smooth1v1HeadingRad = null;
    this.smooth1v1RangeM = null;

    const start = this.startJulian.clone();
    const stop = Cesium.JulianDate.addSeconds(start, sim.durationSec, new Cesium.JulianDate());

    this.viewer.clock.startTime = start.clone();
    this.viewer.clock.stopTime = stop.clone();
    this.viewer.clock.currentTime = start.clone();
    // Freeze right on impact when a crash occurs; loop normally otherwise
    this.viewer.clock.clockRange = sim.crash
      ? Cesium.ClockRange.CLAMPED
      : Cesium.ClockRange.LOOP_STOP;
    this.viewer.clock.multiplier = 2;
    this.viewer.clock.shouldAnimate = true;

    for (const track of sim.aircraft) {
      this.addAircraftVisual(track, start, stop);
    }

    if (sim.aircraft.length >= 2) {
      this.add1v1SeparationVisuals(sim.aircraft[0], sim.aircraft[1]);
    }

    if (sim.crash) {
      this.addCrashVisuals(sim.crash);
    }

    this.populateClouds(sim);

    if (resetCamera) {
      this.selectedAcid = sim.aircraft[0]?.acid ?? null;
      this.chaseDistanceM = this.getDefaultChaseDistance();
      this.oneVsOneZoom = 1.0;
      this.userYawOffsetRad = 0;
      this.userPitchOffsetRad = 0;
      this.notifyViewOffset();
      const defaultMode: CameraMode =
        sim.aircraft.length === 2 ? '1v1' : this.selectedAcid ? 'chase' : 'overview';
      this.setCameraMode(defaultMode);
    }
  }

  private getDefaultChaseDistance(): number {
    const selected = this.sim?.aircraft.find((a) => a.acid === this.selectedAcid) ?? this.sim?.aircraft[0];
    const kind = selected?.vehicleKind ?? 'airliner';
    return kind === 'quadrotor' ? 24 : kind === 'fixedwing_uav' ? 54 : 165;
  }

  private notifyViewOffset(): void {
    const defaultChase = this.getDefaultChaseDistance();
    const hasOffset =
      Math.abs(this.userYawOffsetRad) > 0.01 ||
      Math.abs(this.userPitchOffsetRad) > 0.01 ||
      Math.abs(this.oneVsOneZoom - 1.0) > 0.03 ||
      Math.abs(this.chaseDistanceM - defaultChase) > 5;
    this.onViewOffsetChange?.(hasOffset);
  }

  public resetCameraAngle(): void {
    this.userYawOffsetRad = 0;
    this.userPitchOffsetRad = 0;
    this.oneVsOneZoom = 1.0;
    this.chaseDistanceM = this.getDefaultChaseDistance();
    this.notifyViewOffset();

    if (this.cameraMode === 'overview') {
      this.flyToOverview();
    } else if (this.cameraMode === 'orbit' && this.selectedAcid && this.visuals.has(this.selectedAcid)) {
      const entity = this.visuals.get(this.selectedAcid)!.entity;
      this.viewer.trackedEntity = undefined;
      this.viewer.trackedEntity = entity;
    }
  }

  private addAircraftVisual(
    track: AircraftTrack,
    start: Cesium.JulianDate,
    stop: Cesium.JulianDate
  ): void {
    const posProp = new Cesium.SampledPositionProperty();
    posProp.setInterpolationOptions({
      interpolationDegree: 2,
      interpolationAlgorithm: Cesium.LagrangePolynomialApproximation,
    });

    const orientProp = new Cesium.SampledProperty(Cesium.Quaternion);
    orientProp.setInterpolationOptions({
      interpolationDegree: 1,
      interpolationAlgorithm: Cesium.LinearApproximation,
    });

    const fullPathCartesians: Cesium.Cartesian3[] = [];

    for (const s of track.samples) {
      const time = Cesium.JulianDate.addSeconds(start, s.timeSec, new Cesium.JulianDate());
      const pos = Cesium.Cartesian3.fromDegrees(s.lon, s.lat, s.altM);
      posProp.addSample(time, pos);
      fullPathCartesians.push(pos);

      // Cesium ENU HeadingPitchRoll: heading=0 faces East (+X), compass 0=North => hdg - 90
      const hpr = new Cesium.HeadingPitchRoll(
        Cesium.Math.toRadians(s.hdgDeg - 90),
        Cesium.Math.toRadians(s.pitchDeg),
        Cesium.Math.toRadians(s.rollDeg)
      );
      const q = Cesium.Transforms.headingPitchRollQuaternion(pos, hpr);
      orientProp.addSample(time, q);
    }

    const acStart = Cesium.JulianDate.addSeconds(start, track.spawnTimeSec, new Cesium.JulianDate());
    const acStop =
      track.despawnTimeSec !== null
        ? Cesium.JulianDate.addSeconds(start, track.despawnTimeSec, new Cesium.JulianDate())
        : stop;

    const color = Cesium.Color.fromCssColorString(track.colorHex);

    const entity = this.viewer.entities.add({
      id: `ac-${track.acid}`,
      name: track.acid,
      availability: new Cesium.TimeIntervalCollection([
        new Cesium.TimeInterval({ start: acStart, stop: acStop }),
      ]),
      position: posProp,
      orientation: orientProp,
      properties: new Cesium.PropertyBag({ acid: track.acid }),
      model: {
        uri: track.modelUrl,
        scale: 1.0,
        minimumPixelSize: track.vehicleKind === 'quadrotor' ? 52 : 56,
        maximumScale: track.vehicleKind === 'quadrotor' ? 28 : 38,
        runAnimations: true,
      },
      path: {
        show: this.showTrails,
        leadTime: 0,
        trailTime: 180,
        width: 5,
        resolution: 1,
        material: new Cesium.PolylineGlowMaterialProperty({
          glowPower: 0.25,
          taperPower: 0.65,
          color: color.withAlpha(0.92),
        }),
      },
      label: {
        show: this.showLabels,
        text: `${track.acid} · ${track.acType}`,
        font: '600 12px "Inter", system-ui, sans-serif',
        fillColor: Cesium.Color.WHITE,
        outlineColor: Cesium.Color.fromCssColorString('#0f172a'),
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        showBackground: true,
        backgroundColor: Cesium.Color.fromCssColorString('#0f172a').withAlpha(0.72),
        backgroundPadding: new Cesium.Cartesian2(8, 4),
        pixelOffset: new Cesium.Cartesian2(0, -34),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });

    // Subtle full planned/flown trajectory ribbon
    const fullPathEntity = this.viewer.entities.add({
      show: this.showTrails,
      polyline: {
        positions: fullPathCartesians,
        width: 1.6,
        material: new Cesium.PolylineDashMaterialProperty({
          color: color.withAlpha(0.35),
          dashLength: 14,
        }),
      },
    });

    // Dynamic vertical altitude drop-line from aircraft to Earth surface
    const dropLineEntity = this.viewer.entities.add({
      show: this.showDropLines,
      polyline: {
        positions: new Cesium.CallbackProperty((time) => {
          if (!time) return [];
          const p = posProp.getValue(time);
          if (!p) return [];
          const carto = Cesium.Cartographic.fromCartesian(p);
          const ground = Cesium.Cartesian3.fromRadians(carto.longitude, carto.latitude, 0);
          return [p, ground];
        }, false),
        width: 1.2,
        material: color.withAlpha(0.35),
      },
    });

    // Protected Airspace Cylinder: 2.5 NM / 1000 ft for Aviation, 25 m / 15 m for UAV U-Space
    const isUav = this.sim?.profile === 'uav';
    const safetyZoneEntity = this.viewer.entities.add({
      show: this.showSafetyZones,
      position: posProp,
      cylinder: {
        length: isUav ? 15.2 : 304.8,
        topRadius: isUav ? 25 : 4630,
        bottomRadius: isUav ? 25 : 4630,
        material: color.withAlpha(0.14),
        outline: true,
        outlineColor: color.withAlpha(0.55),
        outlineWidth: 1,
        numberOfVerticalLines: 0,
      },
    });

    // 3D Goal Waypoint beacons
    const goalEntities: Cesium.Entity[] = [];
    track.waypoints.forEach((wpt, idx) => {
      const altM = (wpt.altFt ?? 15000) * 0.3048;
      const wptPos = Cesium.Cartesian3.fromDegrees(wpt.lon, wpt.lat, altM);
      const groundPos = Cesium.Cartesian3.fromDegrees(wpt.lon, wpt.lat, 0);
      const isFinal = idx === track.waypoints.length - 1;
      const labelText = isFinal
        ? `${track.acid} GOAL${wpt.altFt ? ` · FL${Math.round(wpt.altFt / 100)}` : ''}`
        : `${track.acid} WPT ${idx + 1}`;

      const goalBeacon = this.viewer.entities.add({
        position: wptPos,
        point: {
          pixelSize: 10,
          color: color,
          outlineColor: Cesium.Color.WHITE,
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        polyline: {
          positions: [groundPos, wptPos],
          width: 1.8,
          material: new Cesium.PolylineDashMaterialProperty({
            color: color.withAlpha(0.55),
            dashLength: 10,
          }),
        },
        label: {
          show: this.showLabels,
          text: labelText,
          font: '600 11px "Inter", system-ui, sans-serif',
          fillColor: color,
          outlineColor: Cesium.Color.fromCssColorString('#0f172a'),
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('#0f172a').withAlpha(0.75),
          backgroundPadding: new Cesium.Cartesian2(6, 3),
          pixelOffset: new Cesium.Cartesian2(0, -18),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
      goalEntities.push(goalBeacon);
    });

    this.visuals.set(track.acid, {
      track,
      entity,
      fullPathEntity,
      dropLineEntity,
      safetyZoneEntity,
      goalEntities,
    });
  }

  private add1v1SeparationVisuals(trackA: AircraftTrack, trackB: AircraftTrack): void {
    const visA = this.visuals.get(trackA.acid);
    const visB = this.visuals.get(trackB.acid);
    if (!visA || !visB) return;

    const isUav = this.sim?.profile === 'uav';
    const getSepColor = (time: Cesium.JulianDate | undefined): Cesium.Color => {
      if (!time) return Cesium.Color.fromCssColorString('#34d399');
      const sec = Cesium.JulianDate.secondsDifference(time, this.startJulian);
      const tA = this.getInterpolatedTelemetry(trackA, sec);
      const tB = this.getInterpolatedTelemetry(trackB, sec);
      if (!tA || !tB) return Cesium.Color.fromCssColorString('#34d399');
      const horizM = qdrdist(tA.lat, tA.lon, tB.lat, tB.lon).distM;
      const vertFt = Math.abs(tA.altFt - tB.altFt);
      if (isUav) {
        if (horizM < 50 && vertFt < 50) return Cesium.Color.fromCssColorString('#f43f5e');
        if (horizM < 100 && vertFt < 100) return Cesium.Color.fromCssColorString('#fbbf24');
        return Cesium.Color.fromCssColorString('#34d399');
      }
      const horizNm = horizM / 1852;
      if (horizNm < 5.0 && vertFt < 1000) return Cesium.Color.fromCssColorString('#f43f5e');
      if (horizNm < 8.0 && vertFt < 1500) return Cesium.Color.fromCssColorString('#fbbf24');
      return Cesium.Color.fromCssColorString('#34d399');
    };

    // 3D connector line directly between the two aircraft
    this.sepVectorEntity = this.viewer.entities.add({
      show: this.cameraMode === '1v1',
      polyline: {
        positions: new Cesium.CallbackProperty((time) => {
          if (!time) return [];
          const pA = visA.entity.position?.getValue(time);
          const pB = visB.entity.position?.getValue(time);
          if (!pA || !pB) return [];
          return [pA, pB];
        }, false),
        width: 2.8,
        material: new Cesium.ColorMaterialProperty(
          new Cesium.CallbackProperty((time) => getSepColor(time).withAlpha(0.88), false)
        ),
      },
    });

    // Midpoint floating 3D separation badge
    this.sepMidLabelEntity = this.viewer.entities.add({
      show: this.cameraMode === '1v1',
      position: new Cesium.CallbackPositionProperty((time) => {
        if (!time) return undefined;
        const pA = visA.entity.position?.getValue(time);
        const pB = visB.entity.position?.getValue(time);
        if (!pA || !pB) return undefined;
        return Cesium.Cartesian3.midpoint(pA, pB, new Cesium.Cartesian3());
      }, false),
      label: {
        text: new Cesium.CallbackProperty((time) => {
          if (!time) return '';
          const sec = Cesium.JulianDate.secondsDifference(time, this.startJulian);
          const tA = this.getInterpolatedTelemetry(trackA, sec);
          const tB = this.getInterpolatedTelemetry(trackB, sec);
          if (!tA || !tB) return '';
          const horizM = qdrdist(tA.lat, tA.lon, tB.lat, tB.lon).distM;
          const vertFt = Math.round(Math.abs(tA.altFt - tB.altFt));
          if (isUav) {
            const vertM = Math.round(vertFt * 0.3048);
            return `${Math.round(horizM)} m · Δ${vertM} m`;
          }
          const horizNm = horizM / 1852;
          return `${horizNm.toFixed(2)} NM · Δ${vertFt} ft`;
        }, false),
        font: '700 12px "JetBrains Mono", ui-monospace, monospace',
        fillColor: new Cesium.CallbackProperty((time) => getSepColor(time), false),
        outlineColor: Cesium.Color.fromCssColorString('#0b111e'),
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        showBackground: true,
        backgroundColor: Cesium.Color.fromCssColorString('#0b111e').withAlpha(0.82),
        backgroundPadding: new Cesium.Cartesian2(8, 4),
        pixelOffset: new Cesium.Cartesian2(0, -14),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });
  }

  private addCrashVisuals(crash: CrashEvent): void {
    const pos = Cesium.Cartesian3.fromDegrees(crash.lon, crash.lat, crash.altM);
    const ground = Cesium.Cartesian3.fromDegrees(crash.lon, crash.lat, 0);
    const isUav = this.sim?.profile === 'uav';
    const isNmac = crash.kind === 'nmac';
    const coreR = isUav ? 14 : 95;
    const shockR = isUav ? 38 : 240;
    const primaryHex = isNmac ? '#f59e0b' : '#ff4500';
    const ringHex = isNmac ? '#fbbf24' : '#f43f5e';
    const bgHex = isNmac ? '#92400e' : '#9f1239';
    const titleText = isNmac ? '⚠ NEAR MID-AIR COLLISION (NMAC)' : '⚠ MID-AIR COLLISION';

    const core = this.viewer.entities.add({
      show: false,
      position: pos,
      ellipsoid: {
        radii: new Cesium.Cartesian3(coreR, coreR, coreR),
        material: Cesium.Color.fromCssColorString(primaryHex).withAlpha(0.92),
      },
      label: {
        text: `${titleText}\n${crash.pair[0]} × ${crash.pair[1]} · ${Math.round(crash.altFt).toLocaleString()} ft`,
        font: '800 13px "Inter", system-ui, sans-serif',
        fillColor: Cesium.Color.fromCssColorString('#ffe4e6'),
        outlineColor: Cesium.Color.fromCssColorString('#881337'),
        outlineWidth: 4,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        showBackground: true,
        backgroundColor: Cesium.Color.fromCssColorString(bgHex).withAlpha(0.92),
        backgroundPadding: new Cesium.Cartesian2(12, 7),
        pixelOffset: new Cesium.Cartesian2(0, -44),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });

    const shockwave = this.viewer.entities.add({
      show: false,
      position: pos,
      ellipsoid: {
        radii: new Cesium.CallbackProperty(() => {
          const pulse = 1 + 0.25 * Math.sin(performance.now() * 0.008);
          const r = shockR * pulse;
          return new Cesium.Cartesian3(r, r, r);
        }, false),
        material: Cesium.Color.fromCssColorString(ringHex).withAlpha(0.28),
        outline: true,
        outlineColor: Cesium.Color.fromCssColorString(ringHex).withAlpha(0.85),
      },
      polyline: {
        positions: [ground, pos],
        width: 3.0,
        material: new Cesium.PolylineGlowMaterialProperty({
          glowPower: 0.35,
          color: Cesium.Color.fromCssColorString(ringHex),
        }),
      },
    });

    this.crashEntities.push(core, shockwave);
  }

  private populateClouds(sim: SimulationResult): void {
    this.cloudCollection.removeAll();
    if (sim.aircraft.length === 0) return;

    // Deterministic pseudo-random cloud layer around the flight corridor
    let seed = Math.abs(Math.floor(sim.centerLat * 1000 + sim.centerLon * 1000)) + 42;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    const count = 65;
    for (let i = 0; i < count; i++) {
      const lat = sim.centerLat + (rand() - 0.5) * 1.4;
      const lon = sim.centerLon + (rand() - 0.5) * 1.8;
      // Cumulus layer between 2,200m and 5,200m (~7,000 - 17,000 ft)
      const altM = 2200 + rand() * 3000;
      const widthM = 1800 + rand() * 3400;
      const heightM = widthM * (0.45 + rand() * 0.25);

      this.cloudCollection.add({
        show: this.showClouds,
        position: Cesium.Cartesian3.fromDegrees(lon, lat, altM),
        image: this.cloudCanvas,
        width: widthM,
        height: heightM,
        sizeInMeters: true,
        color: Cesium.Color.WHITE.withAlpha(0.72 + rand() * 0.2),
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(400, 180000),
      });
    }
  }

  public selectAircraft(acid: string): void {
    if (!this.visuals.has(acid)) return;
    this.selectedAcid = acid;
    if (this.cameraMode === 'orbit') {
      this.viewer.trackedEntity = this.visuals.get(acid)!.entity;
    }
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.userYawOffsetRad = 0;
    this.userPitchOffsetRad = 0;
    this.notifyViewOffset();

    // Disable native Cesium mouse pan/rotate only in locked modes where we handle custom yaw/pitch offsets
    const ctrl = this.viewer.scene.screenSpaceCameraController;
    const freeCesiumControls = mode === 'orbit' || mode === 'overview';
    ctrl.enableRotate = freeCesiumControls;
    ctrl.enableTilt = freeCesiumControls;
    ctrl.enableLook = freeCesiumControls;
    ctrl.enableTranslate = freeCesiumControls;
    ctrl.enableZoom = freeCesiumControls;

    // Reset any active camera transform lock
    this.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);

    // Show 3D separation vector & midpoint label in 1v1 mode
    const is1v1 = mode === '1v1';
    if (this.sepVectorEntity) this.sepVectorEntity.show = is1v1;
    if (this.sepMidLabelEntity) this.sepMidLabelEntity.show = is1v1;

    if (mode === 'orbit' && this.selectedAcid && this.visuals.has(this.selectedAcid)) {
      this.viewer.trackedEntity = this.visuals.get(this.selectedAcid)!.entity;
      return;
    }

    this.viewer.trackedEntity = undefined;

    if (mode === 'overview') {
      this.flyToOverview();
    }
  }

  public flyToOverview(): void {
    if (!this.sim) return;
    const points: Cesium.Cartesian3[] = [];
    for (const ac of this.sim.aircraft) {
      for (let i = 0; i < ac.samples.length; i += 10) {
        const s = ac.samples[i];
        points.push(Cesium.Cartesian3.fromDegrees(s.lon, s.lat, s.altM));
      }
      for (const w of ac.waypoints) {
        points.push(Cesium.Cartesian3.fromDegrees(w.lon, w.lat, (w.altFt ?? 15000) * 0.3048));
      }
    }
    if (points.length === 0) return;

    const sphere = Cesium.BoundingSphere.fromPoints(points);
    this.viewer.camera.flyToBoundingSphere(sphere, {
      duration: 1.1,
      offset: new Cesium.HeadingPitchRange(
        Cesium.Math.toRadians(15),
        Cesium.Math.toRadians(-38),
        Math.max(sphere.radius * 2.6, 18000)
      ),
    });
  }

  private onFrame(): void {
    if (!this.sim) return;

    const now = this.viewer.clock.currentTime;
    const elapsedSec = Math.max(
      0,
      Math.min(this.sim.durationSec, Cesium.JulianDate.secondsDifference(now, this.startJulian))
    );

    // Handle Mid-Air Collision freeze & 3D impact marker
    if (this.sim.crash) {
      const atCrash = elapsedSec >= this.sim.crash.timeSec - 0.08;
      for (const e of this.crashEntities) {
        e.show = atCrash;
      }
      if (atCrash && !this.crashTriggered) {
        this.crashTriggered = true;
        this.viewer.clock.shouldAnimate = false;
        this.viewer.clock.currentTime = Cesium.JulianDate.addSeconds(
          this.startJulian,
          this.sim.crash.timeSec,
          new Cesium.JulianDate()
        );
        this.callbacks.onCrash?.(this.sim.crash);
      } else if (!atCrash && this.crashTriggered) {
        this.crashTriggered = false;
      }
    }

    // 1v1 Dynamic Framing Camera: keeps both aircraft framed at all times
    if (this.cameraMode === '1v1' && this.sim.aircraft.length >= 2) {
      const visA = this.visuals.get(this.sim.aircraft[0].acid);
      const visB = this.visuals.get(this.sim.aircraft[1].acid);
      const posA = visA?.entity.position?.getValue(now);
      const posB = visB?.entity.position?.getValue(now);
      const tA = visA ? this.getInterpolatedTelemetry(visA.track, elapsedSec) : null;
      const tB = visB ? this.getInterpolatedTelemetry(visB.track, elapsedSec) : null;

      if (posA && posB && tA && tB) {
        const mid = Cesium.Cartesian3.midpoint(posA, posB, new Cesium.Cartesian3());
        const enu = Cesium.Transforms.eastNorthUpToFixedFrame(mid);
        const distM = Cesium.Cartesian3.distance(posA, posB);

        const bearingDeg = qdrdist(tA.lat, tA.lon, tB.lat, tB.lon).bearingDeg;
        const targetHeadingRad = Cesium.Math.toRadians((bearingDeg + 90) % 360);
        const minRange = this.sim.profile === 'uav' ? 55 : 420;
        const targetRangeM = Math.max(minRange, Math.min(140000, distM * 1.75)) * this.oneVsOneZoom;

        if (this.smooth1v1HeadingRad === null || this.smooth1v1RangeM === null) {
          this.smooth1v1HeadingRad = targetHeadingRad;
          this.smooth1v1RangeM = targetRangeM;
        } else {
          // Shortest angular interpolation
          let diff = targetHeadingRad - this.smooth1v1HeadingRad;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          this.smooth1v1HeadingRad += diff * 0.06;
          this.smooth1v1RangeM += (targetRangeM - this.smooth1v1RangeM) * 0.12;
        }

        const pitch1v1 = Math.max(
          Cesium.Math.toRadians(-88),
          Math.min(Cesium.Math.toRadians(25), Cesium.Math.toRadians(-24) + this.userPitchOffsetRad)
        );
        this.viewer.camera.lookAtTransform(
          enu,
          new Cesium.HeadingPitchRange(
            this.smooth1v1HeadingRad + this.userYawOffsetRad,
            pitch1v1,
            this.smooth1v1RangeM
          )
        );
      }
    }

    // Update Chase or Cockpit camera smoothly relative to the selected aircraft
    if (
      (this.cameraMode === 'chase' || this.cameraMode === 'cockpit') &&
      this.selectedAcid &&
      this.visuals.has(this.selectedAcid)
    ) {
      const vis = this.visuals.get(this.selectedAcid)!;
      const pos = vis.entity.position?.getValue(now);
      const sample = this.getInterpolatedTelemetry(vis.track, elapsedSec);

      if (pos && sample) {
        // Build ENU frame centered at the aircraft
        const enu = Cesium.Transforms.eastNorthUpToFixedFrame(pos);
        const headingRad = Cesium.Math.toRadians(sample.hdgDeg);

        if (this.cameraMode === 'chase') {
          // Camera positioned behind the aircraft along its heading, plus user mouse yaw/pitch offset
          const chasePitch = Math.max(
            Cesium.Math.toRadians(-88),
            Math.min(Cesium.Math.toRadians(30), Cesium.Math.toRadians(-14) + this.userPitchOffsetRad)
          );
          this.viewer.camera.lookAtTransform(
            enu,
            new Cesium.HeadingPitchRange(
              headingRad + this.userYawOffsetRad,
              chasePitch,
              this.chaseDistanceM
            )
          );
        } else {
          // Cockpit / Nose camera looking forward along heading + pitch + user look-around offset
          const pitchRad = Math.max(
            Cesium.Math.toRadians(-80),
            Math.min(
              Cesium.Math.toRadians(80),
              Cesium.Math.toRadians(sample.pitchDeg - 4) + this.userPitchOffsetRad
            )
          );
          const fwdDist =
            vis.track.vehicleKind === 'quadrotor'
              ? 2.2
              : vis.track.vehicleKind === 'fixedwing_uav'
                ? 5.2
                : 20;
          const upDist = vis.track.vehicleKind === 'quadrotor' ? 0.6 : 3.2;
          const forwardOffset = new Cesium.Cartesian3(
            Math.sin(headingRad) * fwdDist,
            Math.cos(headingRad) * fwdDist,
            upDist
          );
          const camPos = Cesium.Matrix4.multiplyByPoint(enu, forwardOffset, new Cesium.Cartesian3());
          this.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
          this.viewer.camera.setView({
            destination: camPos,
            orientation: {
              heading: headingRad + this.userYawOffsetRad,
              pitch: pitchRad,
              roll: Cesium.Math.toRadians(sample.rollDeg * 0.55),
            },
          });
        }
      }
    }

    this.callbacks.onTick?.(elapsedSec, this.viewer.clock.shouldAnimate);
  }

  public getInterpolatedTelemetry(track: AircraftTrack, timeSec: number): TelemetryPoint | null {
    const samples = track.samples;
    if (samples.length === 0) return null;
    if (timeSec <= samples[0].timeSec) return samples[0];
    if (timeSec >= samples[samples.length - 1].timeSec) return samples[samples.length - 1];

    // Binary search for bracketing samples
    let lo = 0;
    let hi = samples.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (samples[mid].timeSec <= timeSec) lo = mid;
      else hi = mid;
    }

    const a = samples[lo];
    const b = samples[hi];
    const span = Math.max(1e-6, b.timeSec - a.timeSec);
    const t = (timeSec - a.timeSec) / span;

    // Shortest-angle heading interpolation
    let dHdg = ((b.hdgDeg - a.hdgDeg + 540) % 360) - 180;
    const hdgDeg = (a.hdgDeg + dHdg * t + 360) % 360;

    return {
      timeSec,
      lat: a.lat + (b.lat - a.lat) * t,
      lon: a.lon + (b.lon - a.lon) * t,
      altM: a.altM + (b.altM - a.altM) * t,
      altFt: a.altFt + (b.altFt - a.altFt) * t,
      hdgDeg,
      pitchDeg: a.pitchDeg + (b.pitchDeg - a.pitchDeg) * t,
      rollDeg: a.rollDeg + (b.rollDeg - a.rollDeg) * t,
      spdKt: a.spdKt + (b.spdKt - a.spdKt) * t,
      gsKt: a.gsKt + (b.gsKt - a.gsKt) * t,
      vsFpm: a.vsFpm + (b.vsFpm - a.vsFpm) * t,
      distToGoalNm:
        a.distToGoalNm !== null && b.distToGoalNm !== null
          ? a.distToGoalNm + (b.distToGoalNm - a.distToGoalNm) * t
          : a.distToGoalNm,
    };
  }

  public setPlaying(playing: boolean): void {
    this.viewer.clock.canAnimate = playing;
    this.viewer.clock.shouldAnimate = playing;
  }

  public isPlaying(): boolean {
    return Boolean(this.viewer.clock.shouldAnimate && this.viewer.clock.canAnimate);
  }

  public setSpeedMultiplier(mult: number): void {
    this.viewer.clock.multiplier = mult;
  }

  public getSpeedMultiplier(): number {
    return this.viewer.clock.multiplier;
  }

  public getCanvas(): HTMLCanvasElement {
    return this.viewer.scene.canvas;
  }

  public setSimTimeSec(sec: number): void {
    if (!this.sim) return;
    const clamped = Math.max(0, Math.min(this.sim.durationSec, sec));
    this.viewer.clock.currentTime = Cesium.JulianDate.addSeconds(
      this.startJulian,
      clamped,
      new Cesium.JulianDate()
    );
  }

  public getCurrentSimTimeSec(): number {
    if (!this.sim) return 0;
    return Math.max(
      0,
      Math.min(
        this.sim.durationSec,
        Cesium.JulianDate.secondsDifference(this.viewer.clock.currentTime, this.startJulian)
      )
    );
  }

  public setShowTrails(show: boolean): void {
    this.showTrails = show;
    for (const vis of this.visuals.values()) {
      if (vis.entity.path) vis.entity.path.show = new Cesium.ConstantProperty(show);
      vis.fullPathEntity.show = show;
    }
  }

  public setShowClouds(show: boolean): void {
    this.showClouds = show;
    for (let i = 0; i < this.cloudCollection.length; i++) {
      this.cloudCollection.get(i).show = show;
    }
  }

  public setShowLabels(show: boolean): void {
    this.showLabels = show;
    for (const vis of this.visuals.values()) {
      if (vis.entity.label) vis.entity.label.show = new Cesium.ConstantProperty(show);
      for (const g of vis.goalEntities) {
        if (g.label) g.label.show = new Cesium.ConstantProperty(show);
      }
    }
  }

  public setShowDropLines(show: boolean): void {
    this.showDropLines = show;
    for (const vis of this.visuals.values()) {
      vis.dropLineEntity.show = show;
    }
  }

  public setShowSafetyZones(show: boolean): void {
    this.showSafetyZones = show;
    for (const vis of this.visuals.values()) {
      vis.safetyZoneEntity.show = show;
    }
  }

  public getSelectedAcid(): string | null {
    return this.selectedAcid;
  }

  public getCameraMode(): CameraMode {
    return this.cameraMode;
  }

  public destroy(): void {
    this.preRenderRemover();
    this.viewer.destroy();
  }
}
