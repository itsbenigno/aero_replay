# Aero Replay

An open-source, browser-based **3D aircraft & UAV trajectory visualizer, replay tool, and video exporter** rendered on a real WGS84 Earth globe.

**Live Demo:** [itsbenigno.github.io/aero_replay](https://itsbenigno.github.io/aero_replay/)

![Aero Replay — 3D Aircraft & UAV Trajectory Visualizer](./docs/demo.png)

Aero Replay **reads** timestamped flight command/scenario data (using the plain-text `.scn` format compatible with [BlueSky ATM Simulator](https://github.com/TUDelft-CNS-ATM/bluesky)), reconstructs smooth 3D trajectories with realistic pitch/bank kinematics, separation telemetry, and collision detection, and **writes/exports** clean time-range `.mp4` / `.webm` videos directly from the browser.

## What It's For

- **3D Trajectory Replay & Analysis**: Inspect commercial aviation and UAV/U-Space flight paths over real satellite or OpenStreetMap terrain without installing heavy desktop tools.
- **Conflict Resolution & Collision Avoidance Visualization**: Evaluate 1v1 and multi-agent encounters with live horizontal/vertical separation, Closest Point of Approach (CPA), protected airspace zones, and mid-air collision detection.
- **Research, Demos & Presentations**: Export smooth, time-trimmed 3D flight videos (with optional telemetry bar) directly from the browser for papers, slides, and demos.
- **Interactive Scenario Prototyping**: Edit scenario scripts in the built-in editor and immediately replay the resulting 3D trajectories.

## Input & Output

- **Reads (Input)**: Timestamped `.scn` scenario/command files (drag & drop, file picker, or built-in editor). Compatible with the `.scn` command script syntax used by BlueSky (`DT`, `WIND`, `PAN`, `CRE`, `ADDWPT`, `LNAV`, `VNAV`, `HDG`, `ALT`, `SPD`, `VS`, `DEL`, `HOLD`).
- **Writes (Output)**: Exports browser-rendered **`.mp4` / `.webm`** video clips for any chosen time range (`MM:SS`), playback speed (`1×`–`15×`), and frame rate (`30` / `60 fps`), with an optional clean telemetry bar.

## Features

- **Real 3D Earth Globe (CesiumJS, Apache 2.0)** — No API keys, no proprietary tokens required.
- **Open-Source Map Layers**:
  - **Satellite**: Sentinel-2 Cloudless by EOX (CC BY 4.0)
  - **OSM Map**: OpenStreetMap (ODbL)
  - **Offline**: Natural Earth II (Public Domain, bundled locally)
- **100% Original Procedural 3D Models (Airliners + Fixed-Wing UAV + Quadrotor)** — Generated from scratch by `scripts/generate-aircraft-glb.mjs` (MIT License, zero third-party copyrighted assets):
  - **Commercial Airliners** (`A320`, `B738`, etc.): cabin windows, flap-track fairings, turbofan spinner cones, winglets, antennas, and navigation lights.
  - **Fixed-Wing UAVs** (`FWUAV`, `UAV`, `MQ9`, etc.): composite airframe, EO/IR nose gimbal turret, V-tail, and **animated spinning pusher propeller**.
  - **Quadrotor / Multirotor UAVs** (`QUAD`, `DRONE`, `M600`, `DJI`, etc.): carbon-fiber arms, gimbal camera, landing skids, orientation LEDs, **4 animated counter-rotating propellers**, hover support, and nose-down forward tilt.
- **Auto-Adaptive ATC & U-Space Separation Profiles**:
  - **Commercial Aviation**: 5 NM / 1000 ft conflict zones; NMAC < 152 m (500 ft) / 100 ft; physical mid-air collision < 30 m / 35 ft.
  - **UAV / U-Space**: 50 m / 50 ft conflict zones; NMAC < 15 m / 30 ft; physical mid-air collision < 5 m / 10 ft.
- **1v1 & Multi-Agent Separation Telemetry**:
  - Dedicated **`1v1` camera** that automatically frames both vehicles simultaneously and zooms in smoothly toward Closest Point of Approach (CPA).
  - Live **3D separation vector** + floating midpoint distance badge color-coded `SAFE` / `CAUTION` / `CONFLICT` / `NMAC` / `CRASH`.
  - Optional **Protected Airspace Cylinders** (5 NM for commercial aviation, 50 m for UAV/U-Space).
  - **Mid-Air Collision & NMAC Detection**: Continuous sub-step detection always halts playback at physical mid-air collision (`CRASH`), and includes an on-screen **`Stop on NMAC`** toggle to also halt on Near Mid-Air Collisions, rendering a 3D beacon and telemetry summary (altitude, closing speed, separation/impact distance).
- **Multiple Camera Modes**: 1v1 Framing, Chase Cam (scroll to zoom), Cockpit Cam, Free Orbit, and Tactical Overview.
- **Lighting & Environment**: Daylight, Golden Hour Sunset, and Night modes + procedural 3D cumulus cloud layer.
- **Built-in Script Editor**: Inspect or modify `.scn` commands directly in the browser and re-run immediately.

## Easy Launch (No Command Line Needed)

- **Online (Zero Install)**: Open the live GitHub Pages deployment at [itsbenigno.github.io/aero_replay](https://itsbenigno.github.io/aero_replay/).
- **macOS**: Double-click **`Start_Mac.command`** (first time on macOS, right-click → *Open* if Gatekeeper asks). It installs dependencies on first run, starts the local server, and opens Aero Replay in your browser automatically.
- **Windows**: Double-click **`Start_Windows.bat`**.
- **GitHub Pages Auto-Deploy**: This repository includes `.github/workflows/deploy.yml` and relative asset paths (`base: './'`). Push to `main`, enable **Settings → Pages → Source: GitHub Actions**, and GitHub automatically builds and publishes the live site on every push.

*(Requires [Node.js](https://nodejs.org/) v22+ only when running locally.)*

## Developer Quick Start (CLI)

```bash
npm install
npm run generate-model   # Regenerates public/models/*.glb (optional, already included)
npm run dev              # Local development server at http://127.0.0.1:5173/
npm run build            # Static production bundle in dist/
npm run preview          # Preview production build
```

## Open-Source Licenses & Third-Party Attributions

This project uses the following MIT-compatible open-source packages and open-data tile services (fetched at runtime, not redistributed in this repository):

| Component | License | Usage |
| --- | --- | --- |
| [CesiumJS](https://github.com/CesiumGS/cesium) | Apache-2.0 | 3D WGS84 globe & rendering engine |
| [Three.js](https://threejs.org/) | MIT | Build-time dev tool only (`scripts/generate-aircraft-glb.mjs`) |
| [Vite](https://vite.dev/) & `vite-plugin-static-copy` | MIT | Build & dev bundler |
| [TypeScript](https://www.typescriptlang.org/) | Apache-2.0 | Type checking |
| [EOX Sentinel-2 Cloudless](https://s2maps.eu) | CC BY 4.0 | Runtime satellite imagery tiles (*Contains modified Copernicus Sentinel data*) |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | ODbL | Runtime map tiles (*© OpenStreetMap contributors*) |
| Natural Earth II (via CesiumJS) | Public Domain | Offline fallback Earth texture |

*Note: BlueSky is a project of TU Delft CNS/ATM; Aero Replay is an independent open-source 3D trajectory visualizer compatible with the `.scn` scenario script format.*

## Author & License

Created by **Benigno Ansanelli** — © 2026.  
All original source code, UI, trajectory kinematics, and procedural 3D aircraft models in this repository are licensed under the **MIT License** (see [LICENSE](./LICENSE)).
