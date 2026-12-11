# BlueSky 3D Flight Simulator

**Author:** Benigno Ansanelli  
**License:** MIT (see [LICENSE](./LICENSE))

An open-source, cross-platform **3D Earth flight simulator, visualizer, and video exporter** for [BlueSky ATM Simulator](https://github.com/TUDelft-CNS-ATM/bluesky) `.scn` scenario files.

Load any `.scn` file directly in your browser (drag & drop or file picker) to watch animated 3D jet aircraft fly over a real WGS84 globe with atmospheric sky, procedural 3D clouds, realistic pitch/bank maneuvers, contrails, 3D goal waypoints, live ATC separation telemetry, and built-in **time-range video recording**.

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
  - **Commercial Aviation**: 5 NM / 1000 ft separation zones & conflict thresholds; crash < 150 m / 100 ft.
  - **UAV / U-Space**: 50 m / 15 m separation zones & conflict thresholds; crash < 8 m / 5 m.
- **BlueSky `.scn` Parser & 3D Flight Engine**:
  - Supports `DT`, `WIND`, `PAN`, `CRE`, `ADDWPT`, `LNAV`, `VNAV`, `HDG`, `ALT`, `SPD`, `VS`, `DEL`, `HOLD`.
  - Computes smooth WGS84 geodesy, coordinated bank/roll angles in turns, flight-path pitch angles, wind drift, and live horizontal/vertical separation between aircraft.
- **1v1 Collision Avoidance Mode**:
  - Dedicated **`1v1` camera** that automatically frames both aircraft simultaneously, zooming in smoothly as they converge toward Closest Point of Approach (CPA).
  - Live **3D separation vector** + floating midpoint distance badge (`NM` & `Δft`) color-coded `SAFE` / `CAUTION` / `CONFLICT`.
  - Optional **5 NM Protected Airspace Cylinders** (standard ATC separation hockey-pucks).
  - **Mid-Air Collision Detection**: Continuous sub-step collision detection automatically halts the simulation at impact, renders a 3D impact/shockwave beacon, and displays an impact telemetry summary (altitude, closing speed, impact distance).
- **Time-Range Video Recording** — Choose exact Start/End times (`MM:SS`), playback speed (`1×`–`15×`), frame rate (`30`/`60 fps`), and optional clean telemetry bar; exports directly to `.mp4` or `.webm` in the browser.
- **Multiple Camera Modes**: 1v1 Framing, Chase Cam (scroll to zoom), Cockpit Cam, Free Orbit, and Tactical Overview.
- **Lighting & Environment**: Daylight, Golden Hour Sunset, and Night modes + procedural 3D cumulus cloud layer.
- **Built-in `.scn` Script Editor**: Inspect or edit `.scn` commands right in the browser and re-simulate instantly.

## Easy Launch (No Command Line Needed)

- **macOS**: Double-click **`Start_Mac.command`** (first time on macOS, right-click → *Open* if Gatekeeper asks). It installs dependencies on first run, starts the local server, and opens the simulator in your browser automatically.
- **Windows**: Double-click **`Start_Windows.bat`**.
- **GitHub Pages Auto-Deploy (Zero Install for Users)**: This repository includes `.github/workflows/deploy.yml` and relative asset paths (`base: './'`). Push to `main`, enable **Settings → Pages → Source: GitHub Actions**, and GitHub automatically builds and publishes the live site on every push!

*(Requires [Node.js](https://nodejs.org/) v18+ only when running locally.)*

## Developer Quick Start (CLI)

```bash
npm install
npm run generate-model   # Regenerates public/models/*.glb (optional, already included)
npm run dev              # Local development server at http://127.0.0.1:5173/
npm run build            # Static production bundle in dist/
npm run preview          # Preview production build
```

## Open-Source Licenses & Third-Party Attributions

All original source code, UI, flight kinematics, and procedural 3D aircraft models in this repository are © 2026 **Benigno Ansanelli** and licensed under the **MIT License**.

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

*Note: BlueSky is a trademark/project of TU Delft CNS/ATM; this project is an independent open-source visualizer compatible with the `.scn` scenario file format.*
