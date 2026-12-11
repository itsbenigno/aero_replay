/**
 * High-Realism Procedural 3D Aircraft & UAV GLB Generator (100% Original / MIT License)
 * Author: Benigno Ansanelli
 *
 * Uses multi-station 3D spline cross-sectional lofting (supercritical airfoils, asymmetric
 * drooped-radome & upswept-tailcone fuselages, blended sharklets, 20-blade turbofans, Y-tail,
 * multi-aperture EO/IR turret) + embedded procedural PNG textures encoded via Node built-in zlib.
 *
 * Zero third-party model assets — 100% original MIT code & geometry.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

/* ============================================================================
 * Minimal Pure-Node PNG Encoder + OffscreenCanvas/FileReader Polyfills
 * Allows GLTFExporter to embed crisp RGBA PNG textures directly into .glb!
 * ========================================================================== */
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(typeStr, dataBuf) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(dataBuf.length, 0);
  const type = Buffer.from(typeStr, 'ascii');
  const crcInput = Buffer.concat([type, dataBuf]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, type, dataBuf, crcBuf]);
}

function encodeRGBAtoPNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // Filter type 0 (None)
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, rowStart + 1);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });

  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

if (typeof globalThis.ImageData === 'undefined') {
  globalThis.ImageData = class ImageData {
    constructor(data, width, height) {
      this.data = data;
      this.width = width;
      this.height = height;
    }
  };
}

if (typeof globalThis.OffscreenCanvas === 'undefined') {
  globalThis.OffscreenCanvas = class OffscreenCanvas {
    constructor(width, height) {
      this.width = width;
      this.height = height;
      this._rgba = new Uint8ClampedArray(width * height * 4);
      this._flipY = false;
    }
    getContext() {
      const self = this;
      return {
        translate() {},
        scale(_sx, sy) {
          if (sy < 0) self._flipY = !self._flipY;
        },
        putImageData(imgData) {
          const w = self.width;
          const h = self.height;
          self._rgba = new Uint8ClampedArray(w * h * 4);
          if (self._flipY) {
            const stride = w * 4;
            for (let y = 0; y < h; y++) {
              const srcOff = (h - 1 - y) * stride;
              const dstOff = y * stride;
              self._rgba.set(imgData.data.subarray(srcOff, srcOff + stride), dstOff);
            }
          } else {
            self._rgba.set(imgData.data);
          }
        },
      };
    }
    async convertToBlob() {
      const pngBuf = encodeRGBAtoPNG(this.width, this.height, this._rgba);
      return new Blob([pngBuf], { type: 'image/png' });
    }
  };
}

if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class FileReader {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((buf) => {
        this.result = buf;
        if (this.onloadend) this.onloadend({ target: this });
        if (this.onload) this.onload({ target: this });
      });
    }
    readAsDataURL(blob) {
      blob.arrayBuffer().then((buf) => {
        const b64 = Buffer.from(buf).toString('base64');
        this.result = `data:${blob.type || 'application/octet-stream'};base64,${b64}`;
        if (this.onloadend) this.onloadend({ target: this });
        if (this.onload) this.onload({ target: this });
      });
    }
  };
}

/* ============================================================================
 * 2D Procedural Texture Painter Helpers (Anti-Aliased Pixel Canvas)
 * ========================================================================== */
function hexToRgb(hex) {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

function darkenHex(hex, factor) {
  const [r, g, b] = hexToRgb(hex);
  return [Math.round(r * factor), Math.round(g * factor), Math.round(b * factor)];
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function mixRgb(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/**
 * Paint a high-resolution 1024x512 fuselage livery texture for the commercial airliner:
 *   u in [0, 1] -> axial position from tail (-19.5m) to nose (+19.3m)
 *   v in [0, 1] -> circumferential angle around fuselage:
 *      v = 0.0 / 1.0 : Bottom belly centerline (-Y)
 *      v = 0.25      : Starboard / Right side (+Z)
 *      v = 0.50      : Top dorsal spine (+Y)
 *      v = 0.75      : Port / Left side (-Z)
 */
function createAirlinerFuselageTexture(liveryHex) {
  const W = 1024;
  const H = 512;
  const data = new Uint8Array(W * H * 4);

  const whiteTop = [246, 249, 253];
  const bellyGrey = [196, 206, 218];
  const radomeCream = [238, 242, 247];
  const liveryMain = hexToRgb(liveryHex);
  const liveryDeep = darkenHex(liveryHex, 0.58);
  const glassDark = [11, 22, 39];
  const glassMid = [24, 44, 72];
  const frameSilver = [210, 220, 232];
  const seamGrey = [165, 176, 190];

  for (let py = 0; py < H; py++) {
    const v = py / (H - 1);
    // Symmetric side coordinate s in [0, 1] where 0 = bottom belly, 0.5 = mid-side, 1.0 = top spine
    const s = 1.0 - Math.abs(2.0 * v - 1.0);

    for (let px = 0; px < W; px++) {
      const u = px / (W - 1); // 0 = tail (-19.5m), 1 = nose (+19.3m)
      const xM = -19.5 + u * (19.3 - -19.5);

      // 1. Base white crown + grey metallic lower belly + soft AO on bottom
      const bellyLine = 0.36 - 0.06 * smoothstep(6, 16, xM);
      const bellyMix = 1.0 - smoothstep(bellyLine - 0.02, bellyLine + 0.02, s);
      let col = mixRgb(whiteTop, bellyGrey, bellyMix);

      // Subtle belly ambient occlusion near bottom centerline
      const ao = 0.84 + 0.16 * smoothstep(0.0, 0.28, s);
      col = [Math.round(col[0] * ao), Math.round(col[1] * ao), Math.round(col[2] * ao)];

      // 2. Sweeping modern airline cheatline ribbon along sides + swooping up toward tail
      const waveUp = 0.24 * smoothstep(-5.0, -15.5, xM);
      const stripeCenter = 0.41 + waveUp;
      const dStripe = Math.abs(s - stripeCenter);
      if (xM < 15.6) {
        const mainMask = (1.0 - smoothstep(0.022, 0.03, dStripe)) * (1.0 - smoothstep(14.5, 15.6, xM));
        col = mixRgb(col, liveryMain, mainMask);

        // Thin dark accent pinstripe right below main cheatline
        const dPin = Math.abs(s - (stripeCenter - 0.042));
        const pinMask = (1.0 - smoothstep(0.006, 0.012, dPin)) * (1.0 - smoothstep(13.8, 15.0, xM));
        col = mixRgb(col, liveryDeep, pinMask * 0.9);
      }

      // Rear tailcone livery wrap sweep (modern Airbus/Euro-style tail swoop)
      const swoopBoundary = -11.5 - (1.0 - s) * 5.2;
      if (xM < swoopBoundary + 0.6 && xM > -18.3) {
        const swoopMask = 1.0 - smoothstep(swoopBoundary - 0.25, swoopBoundary + 0.25, xM);
        col = mixRgb(col, liveryDeep, swoopMask * 0.85);
      }

      // 3. Radome nose seam & subtle dielectric nose cap tint
      if (xM > 16.9) {
        const radMask = smoothstep(16.9, 17.1, xM);
        col = mixRgb(col, radomeCream, radMask * 0.6);
        const seam = 1.0 - smoothstep(0.0, 0.09, Math.abs(xM - 16.95));
        col = mixRgb(col, seamGrey, seam * 0.65);
      }

      // APU metallic tailcone tip (xM < -18.1)
      if (xM < -18.1) {
        const apuMask = 1.0 - smoothstep(-18.25, -18.05, xM);
        col = mixRgb(col, [110, 120, 134], apuMask);
      }

      // 4. Photorealistic A320neo-style 6-Pane Wrap-Around Cockpit Windshield
      // At s = 1.0 (top centerline), the two front windscreens meet with only a thin center post.
      // As s wraps down around the cheeks (1.0 -> 0.56), the windshield sweeps smoothly aft.
      if (xM > 13.55 && xM < 16.45 && s > 0.55) {
        const drop = 1.0 - s; // 0 at top centerline, 0.45 at mid-side
        // Forward lower sill sweeps aft in a sleek V-curve as it wraps around the nose
        const xFront = 16.25 - drop * 2.55 - drop * drop * 2.2;
        // Upper brow sweeps aft parallel to front sill, tapering into the rear corner window
        const xBack = 15.18 - drop * 3.15 - (drop > 0.24 ? (drop - 0.24) * 2.8 : 0);

        // Outer dark "raccoon mask" anti-glare border (classic A320neo / A350 look)
        const inMask =
          xM >= xBack - 0.14 &&
          xM <= xFront + 0.14 &&
          drop <= 0.365;

        // Inner glass area
        const inGlass =
          xM >= xBack &&
          xM <= xFront &&
          drop <= 0.335;

        if (inMask) {
          // Dark satin composite mask frame around the 6 panes
          const maskCol = [20, 28, 40];
          col = mixRgb(col, maskCol, 0.96);

          if (inGlass) {
            // Thin mullions dividing the 6 panes:
            //   1. Center nose post (drop < 0.014)
            //   2. Pillar between Front Windscreen & Side Sliding Window (drop ~ 0.165)
            //   3. Pillar between Side Sliding Window & Rear Quarter Window (drop ~ 0.265)
            const centerPost = drop < 0.015;
            const pillar1 = Math.abs(drop - 0.165) < 0.012;
            const pillar2 = Math.abs(drop - 0.265) < 0.012;

            if (!centerPost && !pillar1 && !pillar2) {
              // Normalized vertical coordinate inside the pane (0 = lower sill, 1 = upper brow)
              const tPane = clamp01((xFront - xM) / Math.max(0.1, xFront - xBack));
              // Deep glossy cockpit glass with realistic sky reflection band near upper half
              const skyReflect = [38, 68, 108];
              const horizonGlint = [78, 118, 158];
              let glassCol = mixRgb(glassDark, skyReflect, smoothstep(0.15, 0.85, tPane) * 0.72);
              const glintBand = Math.exp(-Math.pow((tPane - 0.62) / 0.16, 2));
              glassCol = mixRgb(glassCol, horizonGlint, glintBand * 0.32);
              col = glassCol;
            }
          }
        }
      }

      // 5. Passenger Cabin Windows (36 oval windows per side, flush & crisp!)
      if (xM > -9.2 && xM < 10.6 && Math.abs(s - 0.565) < 0.048) {
        // Skip door zones and overwing exit posts
        const nearFrontDoor = Math.abs(xM - 11.6) < 0.9;
        const nearRearDoor = Math.abs(xM - -10.4) < 0.9;
        if (!nearFrontDoor && !nearRearDoor) {
          const pitch = 0.54;
          const localX = (((xM + 9.2) % pitch) + pitch) % pitch - pitch * 0.5;
          const dx = localX / 0.135;
          const dy = (s - 0.565) / 0.028;
          const r2 = dx * dx + dy * dy;
          if (r2 < 1.28) {
            if (r2 > 0.86) {
              col = mixRgb(col, frameSilver, 0.85);
            } else {
              // Subtle lit/shaded interior variation across windows
              const winIdx = Math.floor((xM + 9.2) / pitch);
              const shade = ((winIdx * 17) % 11) === 0 ? [185, 198, 214] : mixRgb(glassDark, glassMid, 0.35 + 0.3 * dy);
              col = shade;
            }
          }
        }
      }

      // 6. Front & Rear Passenger Doors (L1/R1 at x=11.6m, L2/R2 at x=-10.3m) & Overwing Exits (x=0.4, 1.3m)
      for (const doorX of [11.65, -10.35]) {
        const dx = Math.abs(xM - doorX);
        const dy = s - 0.53;
        if (dx < 0.46 && dy > -0.11 && dy < 0.14) {
          const onEdge = Math.abs(dx - 0.42) < 0.035 || Math.abs(dy - -0.095) < 0.015 || Math.abs(dy - 0.125) < 0.015;
          if (onEdge) col = mixRgb(col, [120, 132, 148], 0.75);
          // Small door porthole window
          const pDist = Math.hypot((xM - doorX) / 0.11, (s - 0.585) / 0.022);
          if (pDist < 1.0) col = glassDark;
        }
      }

      const idx = (py * W + px) * 4;
      data[idx] = col[0];
      data[idx + 1] = col[1];
      data[idx + 2] = col[2];
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Paint a 512x512 vertical tail fin airline livery texture (sweeping two-tone diagonal motif + rudder seam).
 */
function createTailFinTexture(liveryHex) {
  const W = 512;
  const H = 512;
  const data = new Uint8Array(W * H * 4);
  const liveryMain = hexToRgb(liveryHex);
  const liveryDeep = darkenHex(liveryHex, 0.52);
  const liveryBright = mixRgb(liveryMain, [255, 255, 255], 0.32);
  const silverLE = [212, 222, 232];

  for (let py = 0; py < H; py++) {
    const v = py / (H - 1); // 0 = root, 1 = tip
    for (let px = 0; px < W; px++) {
      const u = px / (W - 1); // 0 = Leading Edge, 1 = Trailing Edge

      // Base rich livery gradient from root to tip
      let col = mixRgb(liveryDeep, liveryMain, smoothstep(0.0, 0.85, v));

      // Crisp sweeping white/bright diagonal airline accent curves
      const diag = u - v * 0.55;
      const ribbon1 = 1.0 - smoothstep(0.035, 0.05, Math.abs(diag - 0.18));
      col = mixRgb(col, [248, 250, 252], ribbon1 * 0.92);

      const ribbon2 = 1.0 - smoothstep(0.02, 0.032, Math.abs(diag - 0.3));
      col = mixRgb(col, liveryBright, ribbon2 * 0.85);

      // Metallic polished anti-ice leading edge strip (u < 0.07)
      if (u < 0.075) {
        const leMask = 1.0 - smoothstep(0.055, 0.075, u);
        col = mixRgb(col, silverLE, leMask);
      }

      // Subtle rudder hinge seam line around u = 0.72
      const rudderSeam = 1.0 - smoothstep(0.0, 0.008, Math.abs(u - 0.72));
      col = mixRgb(col, darkenHex(liveryHex, 0.32), rudderSeam * 0.65);

      const idx = (py * W + px) * 4;
      data[idx] = col[0];
      data[idx + 1] = col[1];
      data[idx + 2] = col[2];
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Paint a 1024x512 composite fuselage texture for the Fixed-Wing MALE UAV (MQ-9 inspired):
 * Tactical aerospace two-tone counter-shading, panel seams, livery nose/boom markings, cooling louvers.
 */
function createUavFuselageTexture(liveryHex) {
  const W = 1024;
  const H = 512;
  const data = new Uint8Array(W * H * 4);

  const upperSlate = [222, 229, 238];
  const lowerSlate = [164, 176, 192];
  const radomeDome = [235, 240, 246];
  const liveryCol = hexToRgb(liveryHex);
  const seamCol = [122, 134, 150];
  const darkVent = [28, 38, 52];

  for (let py = 0; py < H; py++) {
    const v = py / (H - 1);
    const s = 1.0 - Math.abs(2.0 * v - 1.0); // 0 = belly, 1 = dorsal spine

    for (let px = 0; px < W; px++) {
      const u = px / (W - 1); // 0 = tail (-5.5m), 1 = nose (+5.5m)
      const xM = -5.5 + u * 11.0;

      // Counter-shaded composite skin + belly AO
      let col = mixRgb(lowerSlate, upperSlate, smoothstep(0.32, 0.56, s));
      const ao = 0.82 + 0.18 * smoothstep(0.0, 0.3, s);
      col = [Math.round(col[0] * ao), Math.round(col[1] * ao), Math.round(col[2] * ao)];

      // Upper bulbous SATCOM radome dielectric panel (xM in [1.4, 4.9], s > 0.62)
      if (xM > 1.3 && xM < 5.0 && s > 0.58) {
        const domeMask = smoothstep(0.58, 0.63, s) * smoothstep(1.3, 1.6, xM);
        col = mixRgb(col, radomeDome, domeMask * 0.85);
        // Radome perimeter seam
        const onSeam = Math.abs(s - 0.6) < 0.012 || Math.abs(xM - 1.45) < 0.05;
        if (onSeam) col = mixRgb(col, seamCol, 0.75);
      }

      // Crisp tactical livery identification band & side chevron stripe
      const bandMask = 1.0 - smoothstep(0.22, 0.26, Math.abs(xM - -1.8));
      if (bandMask > 0) {
        col = mixRgb(col, liveryCol, bandMask * 0.92);
      }
      const sideStripe = 1.0 - smoothstep(0.022, 0.032, Math.abs(s - 0.47));
      if (xM > -1.6 && xM < 3.6) {
        col = mixRgb(col, liveryCol, sideStripe * 0.88);
      }

      // Avionics & engine bay panel lines
      for (const pxLine of [-3.8, -2.4, -0.4, 1.45, 3.85]) {
        if (Math.abs(xM - pxLine) < 0.022) {
          col = mixRgb(col, seamCol, 0.55);
        }
      }

      // Rear engine cooling louvers (xM in [-3.5, -2.7], side s in [0.5, 0.66])
      if (xM > -3.45 && xM < -2.75 && s > 0.52 && s < 0.64) {
        const slot = Math.abs((((xM + 3.5) % 0.11) - 0.055)) < 0.022;
        if (slot) col = darkVent;
      }

      const idx = (py * W + px) * 4;
      data[idx] = col[0];
      data[idx + 1] = col[1];
      data[idx + 2] = col[2];
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/* ============================================================================
 * 3D CAD Spline Lofting Utilities (Fuselage & Supercritical Airfoil Wings)
 * ========================================================================== */

/**
 * Loft a closed 3D tubular fuselage across arbitrary axial stations:
 * Each station: { x, yCenter, ryUpper, ryLower, rz, superExp? }
 * Generates smooth vertex normals and cylindrical UVs matching our texture painter!
 */
function buildLoftedFuselage(stations, radialSegs = 48) {
  const numS = stations.length;
  const positions = [];
  const uvs = [];
  const indices = [];

  const xMin = stations[0].x;
  const xMax = stations[numS - 1].x;

  for (let i = 0; i < numS; i++) {
    const st = stations[i];
    const u = (st.x - xMin) / Math.max(1e-5, xMax - xMin);
    const exp = st.superExp ?? 2.0; // >2 gives flat-chined tactical cross-section; 2.0 gives ellipse

    for (let j = 0; j <= radialSegs; j++) {
      const v = j / radialSegs;
      // theta = 0 at bottom belly (-Y), PI/2 at +Z (right), PI at top (+Y), 3PI/2 at -Z (left)
      const theta = v * Math.PI * 2;
      const cosT = -Math.cos(theta); // -1 at bottom, +1 at top
      const sinT = Math.sin(theta);  // +1 at +Z (right), -1 at -Z (left)

      const sgnY = Math.sign(cosT);
      const sgnZ = Math.sign(sinT);
      const ny = sgnY * Math.pow(Math.abs(cosT), 2 / exp);
      const nz = sgnZ * Math.pow(Math.abs(sinT), 2 / exp);

      const ry = ny >= 0 ? st.ryUpper : st.ryLower;
      const y = st.yCenter + ny * ry;
      const z = nz * st.rz;

      positions.push(st.x, y, z);
      uvs.push(u, v);
    }
  }

  const ringStride = radialSegs + 1;
  for (let i = 0; i < numS - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * ringStride + j;
      const b = (i + 1) * ringStride + j;
      const c = (i + 1) * ringStride + (j + 1);
      const d = i * ringStride + (j + 1);
      // Outward counter-clockwise winding: (+X) x (tangent around ring) = outward radial normal
      indices.push(a, b, c, a, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Generate a 36-point cosine-spaced supercritical airfoil loop (s in [0..1] from TE -> upper -> LE -> lower -> TE).
 * Returns array of [cx, cy] where cx in [0, 1] (0 = LE, 1 = TE) and cy is normalized thickness/camber.
 */
function generateSupercriticalAirfoil(numHalf = 18, camber = 0.022) {
  const pts = [];
  // Upper surface from TE (1) to LE (0)
  for (let i = 0; i <= numHalf; i++) {
    const beta = (1 - i / numHalf) * Math.PI;
    const x = 0.5 * (1 - Math.cos(beta));
    // NACA-style thickness distribution + aft supercritical camber
    const yt =
      5 *
      (0.2969 * Math.sqrt(x) -
        0.126 * x -
        0.3516 * x * x +
        0.2843 * x * x * x -
        0.1015 * x * x * x * x);
    const yc = camber * Math.sin(Math.PI * Math.pow(x, 0.85));
    pts.push([x, yc + yt * 0.55]);
  }
  // Lower surface from LE (next point) back to TE (1)
  for (let i = 1; i <= numHalf; i++) {
    const beta = (i / numHalf) * Math.PI;
    const x = 0.5 * (1 - Math.cos(beta));
    const yt =
      5 *
      (0.2969 * Math.sqrt(x) -
        0.126 * x -
        0.3516 * x * x +
        0.2843 * x * x * x -
        0.1015 * x * x * x * x);
    // Supercritical reflexed aft lower surface
    const reflex = camber * (0.4 * Math.sin(Math.PI * x) - 0.55 * Math.pow(x, 2.2) * (1 - x));
    pts.push([x, reflex - yt * 0.45]);
  }
  return pts;
}

/**
 * Loft a multi-station 3D wing/tail/sharklet surface along an array of 3D stations!
 * Each station: { xLE, y, z, chord, thick, twistRad?, rollRad?, vCoord? }
 *   - rollRad tilts the airfoil cross-section in the Y-Z plane (enables smooth curved blended sharklets & V-tails!)
 *   - UV u = chordwise (0 at LE, 1 at TE), v = spanwise (0 at root, 1 at tip)
 */
function buildLoftedWing(stations, side = 1, camber = 0.022) {
  const foil = generateSupercriticalAirfoil(18, camber);
  const nFoil = foil.length;
  const nStat = stations.length;

  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i < nStat; i++) {
    const st = stations[i];
    const twist = st.twistRad ?? 0;
    const roll = st.rollRad ?? 0; // 0 = horizontal wing, PI/2 = vertical sharklet!
    const cosTw = Math.cos(twist);
    const sinTw = Math.sin(twist);
    const cosR = Math.cos(roll);
    const sinR = Math.sin(roll);
    const vUv = st.vCoord ?? i / Math.max(1, nStat - 1);

    for (let j = 0; j < nFoil; j++) {
      const [fx, fy] = foil[j];
      const localX = -fx * st.chord;
      const localY = fy * st.thick;

      // Apply aerodynamic washout twist in X-Y plane
      const tx = localX * cosTw - localY * sinTw;
      const ty = localX * sinTw + localY * cosTw;

      // Apply cant/roll in Y-Z plane (for blended sharklet / V-tail)
      const ry = ty * cosR;
      const rz = side * (-ty * sinR);

      positions.push(st.xLE + tx, st.y + ry, st.z * side + rz);
      uvs.push(fx, vUv);
    }
  }

  for (let i = 0; i < nStat - 1; i++) {
    for (let j = 0; j < nFoil - 1; j++) {
      const a = i * nFoil + j;
      const b = (i + 1) * nFoil + j;
      const c = (i + 1) * nFoil + (j + 1);
      const d = i * nFoil + (j + 1);
      if (side > 0) {
        indices.push(a, b, c, a, c, d);
      } else {
        indices.push(a, c, b, a, d, c);
      }
    }
  }

  // Smooth tip cap on final station
  const last = stations[nStat - 1];
  const tipCenterIdx = positions.length / 3;
  positions.push(last.xLE - last.chord * 0.48, last.y, last.z * side);
  uvs.push(0.5, 1.0);
  const baseRing = (nStat - 1) * nFoil;
  for (let j = 0; j < nFoil - 1; j++) {
    if (side > 0) {
      indices.push(tipCenterIdx, baseRing + j + 1, baseRing + j);
    } else {
      indices.push(tipCenterIdx, baseRing + j, baseRing + j + 1);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Paint a crisp 512x512 Wing texture (polished aluminum leading-edge slat, light Boeing/Airbus wing grey,
 * dark inspection walkway lines, flap/aileron hinge creases, and livery-painted blended sharklet tip!).
 */
function createWingTexture(liveryHex, sharkletStartV = 0.84) {
  const W = 512;
  const H = 512;
  const data = new Uint8Array(W * H * 4);
  const wingGrey = [226, 232, 240];
  const coroguardGrey = [184, 194, 206]; // Center anti-corrosion wing panel
  const slatChrome = [208, 218, 230];
  const seamCol = [138, 148, 162];
  const liveryMain = hexToRgb(liveryHex);
  const liveryDeep = darkenHex(liveryHex, 0.62);

  for (let py = 0; py < H; py++) {
    const v = py / (H - 1); // 0 = root, 1 = tip/sharklet
    for (let px = 0; px < W; px++) {
      const u = px / (W - 1); // 0 = LE, 1 = TE
      let col = wingGrey;

      // Center wingbox Coroguard grey panel (u in [0.24, 0.68], v < sharkletStartV - 0.04)
      if (v < sharkletStartV - 0.04 && u > 0.24 && u < 0.68) {
        col = coroguardGrey;
      }

      // Leading-edge polished aluminum anti-ice slat (u < 0.11)
      if (u < 0.115 && v < sharkletStartV) {
        const leMask = 1.0 - smoothstep(0.095, 0.115, u);
        col = mixRgb(col, slatChrome, leMask);
      }

      // Spoiler / Flap / Aileron chordwise & spanwise panel seams
      if (v < sharkletStartV) {
        const flapLine = Math.abs(u - 0.72) < 0.008;
        const slatLine = Math.abs(u - 0.12) < 0.006;
        const ribLine = Math.abs(((v * 10) % 1) - 0.5) < 0.018 && u > 0.68;
        if (flapLine || slatLine || ribLine) {
          col = mixRgb(col, seamCol, 0.65);
        }
      }

      // Smoothly painted airline livery on blended Sharklet / Wingtip!
      if (v >= sharkletStartV - 0.02) {
        const mask = smoothstep(sharkletStartV - 0.02, sharkletStartV + 0.025, v);
        const grad = mixRgb(liveryMain, liveryDeep, smoothstep(sharkletStartV, 1.0, v) * 0.45);
        col = mixRgb(col, grad, mask);
      }

      const idx = (py * W + px) * 4;
      data[idx] = col[0];
      data[idx + 1] = col[1];
      data[idx + 2] = col[2];
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSpinTrack(nodeName, axisVec, durationSec = 0.2) {
  const times = [0, durationSec * 0.25, durationSec * 0.5, durationSec * 0.75, durationSec];
  const values = [];
  const q = new THREE.Quaternion();
  for (let i = 0; i < times.length; i++) {
    const angle = (i / (times.length - 1)) * Math.PI * 2;
    q.setFromAxisAngle(axisVec, angle);
    values.push(q.x, q.y, q.z, q.w);
  }
  return new THREE.QuaternionKeyframeTrack(`${nodeName}.quaternion`, times, values);
}

/* ============================================================================
 * 1. HIGH-REALISM COMMERCIAL TWIN-JET AIRLINER (A320neo / B737NG Class)
 * ========================================================================== */
function buildAirlinerScene(liveryHex) {
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  root.name = 'Airliner';
  root.rotation.y = -Math.PI / 2; // Align +X nose -> glTF +Z forward for CesiumJS
  scene.add(root);

  const fuselageTex = createAirlinerFuselageTexture(liveryHex);
  const wingTex = createWingTexture(liveryHex, 0.82);
  const tailTex = createTailFinTexture(liveryHex);

  const fuselageMat = new THREE.MeshStandardMaterial({
    map: fuselageTex,
    roughness: 0.24,
    metalness: 0.1,
  });
  const wingMat = new THREE.MeshStandardMaterial({
    map: wingTex,
    roughness: 0.28,
    metalness: 0.16,
  });
  const tailMat = new THREE.MeshStandardMaterial({
    map: tailTex,
    roughness: 0.26,
    metalness: 0.12,
  });
  const bellyFairingMat = new THREE.MeshStandardMaterial({
    color: 0xc2cddb,
    roughness: 0.32,
    metalness: 0.18,
  });
  const nacelleMat = new THREE.MeshStandardMaterial({
    color: liveryHex,
    roughness: 0.24,
    metalness: 0.16,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xdce5f0,
    roughness: 0.14,
    metalness: 0.82,
  });
  const titaniumExhaustMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.34,
    metalness: 0.72,
  });
  const fanBladeMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.28,
    metalness: 0.78,
  });
  const redLightMat = new THREE.MeshStandardMaterial({
    color: 0xff2222,
    emissive: 0xff1111,
    emissiveIntensity: 3.0,
  });
  const greenLightMat = new THREE.MeshStandardMaterial({
    color: 0x22ff55,
    emissive: 0x11ee44,
    emissiveIntensity: 3.0,
  });
  const whiteLightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 2.6,
  });

  // 1. Asymmetric 72-Station Lofted Fuselage (Drooped Nose Radome + Stepped Cockpit Brow + Upswept APU Tailcone)
  const fuseStations = [];
  const numStations = 72;
  for (let i = 0; i < numStations; i++) {
    // Cosine spacing clusters stations densely around the curved nose and tailcone!
    const t = i / (numStations - 1);
    const x = -19.5 + (0.5 * (1 - Math.cos(t * Math.PI))) * (19.3 - -19.5);

    let yCenter = 0.0;
    let ryUpper = 2.04;
    let ryLower = 2.0;
    let rz = 1.97;

    if (x < -8.2) {
      // Upswept rear fuselage & APU tailcone (-19.5m .. -8.2m)
      const u = (x - -19.5) / (-8.2 - -19.5); // 0 at APU tip, 1 at cabin join
      const profile = Math.pow(Math.max(0, u), 0.68);
      // Belly sweeps strongly UP while dorsal spine tapers gently down
      const topY = 0.72 + (2.04 - 0.72) * Math.pow(u, 0.55);
      const botY = 0.42 + (-2.0 - 0.42) * Math.pow(u, 1.35);
      yCenter = 0.5 * (topY + botY);
      ryUpper = Math.max(0.14, topY - yCenter);
      ryLower = Math.max(0.14, yCenter - botY);
      rz = Math.max(0.15, 1.97 * profile);
    } else if (x > 10.2) {
      // Forward fuselage, stepped cockpit brow & drooped ogive radome (10.2m .. 19.3m)
      const u = (19.3 - x) / (19.3 - 10.2); // 0 at nose tip, 1 at cabin join
      const ogive = Math.pow(Math.max(0, Math.sin(Math.min(1, u) * (Math.PI / 2))), 0.62);
      // Drooped nose tip at y = -0.52m
      const botY = -0.54 - (2.0 - 0.54) * Math.pow(u, 0.72);
      // Cockpit brow inflection around x = 15.6m (u ~ 0.41)
      const browDip = 0.16 * Math.exp(-Math.pow((u - 0.36) / 0.14, 2));
      const topY = -0.5 + (2.04 - -0.5) * Math.pow(u, 0.64) - browDip;
      yCenter = 0.5 * (topY + botY);
      ryUpper = Math.max(0.02, topY - yCenter);
      ryLower = Math.max(0.02, yCenter - botY);
      rz = Math.max(0.02, 1.97 * ogive);
    }

    fuseStations.push({ x, yCenter, ryUpper, ryLower, rz, superExp: 2.06 });
  }
  const fuseMesh = new THREE.Mesh(buildLoftedFuselage(fuseStations, 52), fuselageMat);
  root.add(fuseMesh);

  // Dark recessed APU exhaust port at tailcone tip (-19.52m)
  const apuHole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.13, 0.13, 0.15, 16),
    fanBladeMat
  );
  apuHole.rotateZ(-Math.PI / 2);
  apuHole.position.set(-19.48, 0.57, 0);
  root.add(apuHole);

  // Sculpted Aerodynamic Wing-to-Fuselage Belly Fairing ("Wingbox Blister")
  const fairingStations = [
    { x: -5.8, yCenter: -1.45, ryUpper: 0.25, ryLower: 0.12, rz: 0.65, superExp: 2.3 },
    { x: -3.5, yCenter: -1.48, ryUpper: 0.55, ryLower: 0.55, rz: 1.75, superExp: 2.4 },
    { x: 0.2, yCenter: -1.5, ryUpper: 0.65, ryLower: 0.68, rz: 2.18, superExp: 2.5 },
    { x: 3.6, yCenter: -1.48, ryUpper: 0.55, ryLower: 0.56, rz: 1.92, superExp: 2.4 },
    { x: 6.2, yCenter: -1.44, ryUpper: 0.2, ryLower: 0.12, rz: 0.65, superExp: 2.2 },
  ];
  root.add(new THREE.Mesh(buildLoftedFuselage(fairingStations, 32), bellyFairingMat));

  // Dorsal SATCOM teardrop fairing + VHF blade antennas
  const whiteFairingMat = new THREE.MeshStandardMaterial({
    color: 0xf4f7fc,
    roughness: 0.24,
    metalness: 0.1,
  });
  const satcomGeom = new THREE.SphereGeometry(0.42, 20, 12);
  satcomGeom.scale(3.2, 0.32, 0.88);
  const satcom = new THREE.Mesh(satcomGeom, whiteFairingMat);
  satcom.position.set(3.2, 2.02, 0);
  root.add(satcom);

  for (const [ax, ay, rotX] of [
    [7.8, 2.02, 0],
    [-4.5, 2.0, 0],
    [5.2, -1.98, Math.PI],
  ]) {
    const blade = new THREE.Mesh(
      createWingStationsFin(0.68, 0.28, 0.46, 0.32, 0.06),
      bellyFairingMat
    );
    blade.position.set(ax, ay, 0);
    blade.rotation.x = rotX;
    root.add(blade);
  }

  // 2. Supercritical Double-Tapered Swept Wings + Smooth Curved Blended Sharklets + CFM LEAP Turbofans
  for (const side of [1, -1]) {
    const wingStations = [
      // Yehudi inner wing (deep chord, straight TE)
      { xLE: 4.55, y: -0.92, z: 1.65, chord: 7.05, thick: 1.02, twistRad: 0.02, rollRad: 0, vCoord: 0.0 },
      { xLE: 3.72, y: -0.76, z: 3.6, chord: 6.18, thick: 0.84, twistRad: 0.015, rollRad: 0, vCoord: 0.14 },
      { xLE: 2.75, y: -0.58, z: 5.9, chord: 5.15, thick: 0.68, twistRad: 0.008, rollRad: 0, vCoord: 0.28 },
      // Outer supercritical wing (27 deg sweep, smooth taper & washout)
      { xLE: 1.42, y: -0.32, z: 8.8, chord: 4.12, thick: 0.51, twistRad: 0.0, rollRad: 0, vCoord: 0.45 },
      { xLE: -0.05, y: -0.02, z: 11.9, chord: 3.18, thick: 0.37, twistRad: -0.015, rollRad: 0, vCoord: 0.62 },
      { xLE: -1.48, y: 0.28, z: 14.9, chord: 2.28, thick: 0.25, twistRad: -0.03, rollRad: 0, vCoord: 0.75 },
      { xLE: -2.55, y: 0.5, z: 17.05, chord: 1.64, thick: 0.17, twistRad: -0.04, rollRad: 0.06, vCoord: 0.82 },
    ];

    // Add 9-station smooth circular-arc Blended Sharklet curving seamlessly from horizontal to 78 deg cant!
    const sharkSteps = 9;
    for (let k = 1; k <= sharkSteps; k++) {
      const f = k / sharkSteps;
      const angle = f * 1.34; // Curves up to ~77 degrees
      const arcR = 1.05;
      const dz = Math.sin(angle) * arcR * 0.85 + f * 0.55;
      const dy = (1 - Math.cos(angle)) * arcR + Math.pow(f, 1.35) * 1.45;
      wingStations.push({
        xLE: -2.55 - f * 1.35,
        y: 0.5 + dy,
        z: 17.05 + dz,
        chord: 1.64 * (1 - 0.58 * f),
        thick: 0.17 * (1 - 0.55 * f),
        twistRad: -0.04,
        rollRad: angle,
        vCoord: 0.82 + 0.18 * f,
      });
    }

    root.add(new THREE.Mesh(buildLoftedWing(wingStations, side, 0.024), wingMat));

    // 3 Aerodynamic Under-Wing Flap-Track Fairing Canoes
    for (const [cx, cy, cz, sc] of [
      [-1.5, -1.02, 4.3, 1.05],
      [-2.6, -0.74, 8.6, 0.92],
      [-3.85, -0.44, 12.6, 0.76],
    ]) {
      const canoeStations = [
        { x: -1.35 * sc, yCenter: 0.04, ryUpper: 0.03, ryLower: 0.03, rz: 0.03 },
        { x: -0.6 * sc, yCenter: 0.0, ryUpper: 0.14 * sc, ryLower: 0.18 * sc, rz: 0.15 * sc },
        { x: 0.5 * sc, yCenter: 0.02, ryUpper: 0.16 * sc, ryLower: 0.2 * sc, rz: 0.17 * sc },
        { x: 1.25 * sc, yCenter: 0.06, ryUpper: 0.05, ryLower: 0.05, rz: 0.05 },
      ];
      const canoe = new THREE.Mesh(buildLoftedFuselage(canoeStations, 16), bellyFairingMat);
      canoe.position.set(cx, cy, side * cz);
      root.add(canoe);
    }

    // Wingtip LED Navigation Light
    const navLight = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 12, 12),
      side > 0 ? greenLightMat : redLightMat
    );
    navLight.position.set(-2.95, 0.65, side * 17.45);
    root.add(navLight);

    // High-Bypass CFM LEAP Under-Wing Turbofan Engine (with animated spinning 20-blade fan rotor!)
    const rotorName = side > 0 ? 'FanRotor_R' : 'FanRotor_L';
    const eng = buildTurbofanEngine({
      rotorName,
      nacelleMat,
      chromeMat,
      titaniumExhaustMat,
      fanBladeMat,
      bellyFairingMat,
      whiteLightMat,
    });
    eng.position.set(2.55, -1.82, side * 5.85);
    // Subtle 2 deg nose-up engine incidence
    eng.rotation.z = 0.032;
    root.add(eng);
  }

  // 3. Multi-Station Lofted Vertical Stabilizer + Dorsal Fin Fillet
  const vFinMesh = new THREE.Mesh(buildVerticalTailGeometry(), tailMat);
  root.add(vFinMesh);

  // 4. Multi-Station Supercritical Horizontal Stabilizers
  for (const side of [1, -1]) {
    const hStations = [
      { xLE: -13.6, y: 0.72, z: 0.65, chord: 3.65, thick: 0.42, twistRad: -0.01, rollRad: 0, vCoord: 0.0 },
      { xLE: -14.55, y: 0.92, z: 2.6, chord: 2.75, thick: 0.3, twistRad: -0.012, rollRad: 0, vCoord: 0.33 },
      { xLE: -15.55, y: 1.14, z: 4.7, chord: 1.88, thick: 0.2, twistRad: -0.015, rollRad: 0, vCoord: 0.68 },
      { xLE: -16.45, y: 1.34, z: 6.65, chord: 1.08, thick: 0.11, twistRad: -0.018, rollRad: 0, vCoord: 0.8 },
    ];
    root.add(new THREE.Mesh(buildLoftedWing(hStations, side, 0.012), wingMat));
  }

  // Tail White Strobe & Red Anti-Collision Beacons (Top & Belly)
  const tailStrobe = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10), whiteLightMat);
  tailStrobe.position.set(-19.55, 0.62, 0);
  root.add(tailStrobe);

  for (const by of [2.09, -2.14]) {
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 12), redLightMat);
    beacon.position.set(1.2, by, 0);
    root.add(beacon);
  }

  // Continuous looping animation spinning both turbofan fan rotors & spinners smoothly (0.48s / rev)!
  const fanClip = new THREE.AnimationClip('TurbofanSpin', 0.48, [
    createSpinTrack('FanRotor_R', new THREE.Vector3(1, 0, 0), 0.48),
    createSpinTrack('FanRotor_L', new THREE.Vector3(1, 0, 0), 0.48),
  ]);

  return { scene, animations: [fanClip] };
}

function createWingStationsFin(rootChord, tipChord, height, sweep, thick) {
  const stations = [
    { xLE: 0, y: 0, z: 0, chord: rootChord, thick, rollRad: Math.PI / 2 },
    { xLE: -sweep, y: height, z: 0, chord: tipChord, thick: thick * 0.5, rollRad: Math.PI / 2 },
  ];
  return buildLoftedWing(stations, 1, 0.0);
}

/**
 * Build a multi-station lofted Vertical Stabilizer with smooth curved dorsal fin fillet.
 */
function buildVerticalTailGeometry() {
  const stations = [
    // Forward dorsal fin fillet blending smoothly into fuselage spine
    { xLE: -8.6, y: 1.85, z: 0, chord: 8.8, thick: 0.28, rollRad: Math.PI / 2, vCoord: 0.0 },
    { xLE: -10.4, y: 2.02, z: 0, chord: 6.95, thick: 0.54, rollRad: Math.PI / 2, vCoord: 0.06 },
    { xLE: -11.35, y: 2.38, z: 0, chord: 5.95, thick: 0.62, rollRad: Math.PI / 2, vCoord: 0.14 },
    { xLE: -12.35, y: 3.7, z: 0, chord: 4.92, thick: 0.5, rollRad: Math.PI / 2, vCoord: 0.34 },
    { xLE: -13.45, y: 5.3, z: 0, chord: 3.82, thick: 0.38, rollRad: Math.PI / 2, vCoord: 0.58 },
    { xLE: -14.55, y: 6.9, z: 0, chord: 2.75, thick: 0.26, rollRad: Math.PI / 2, vCoord: 0.82 },
    { xLE: -15.42, y: 8.15, z: 0, chord: 1.88, thick: 0.16, rollRad: Math.PI / 2, vCoord: 0.96 },
    { xLE: -15.65, y: 8.38, z: 0, chord: 1.55, thick: 0.09, rollRad: Math.PI / 2, vCoord: 1.0 },
  ];
  return buildLoftedWing(stations, 1, 0.0);
}

/**
 * Build a realistic high-bypass turbofan engine pod:
 * Barrel-curved outer cowling, chrome swept intake lip, acoustic inner duct,
 * 20 twisted 3D titanium fan blades, conical spinner + swirl dot, bypass exhaust sleeve,
 * hot core exhaust cone, and swept aerodynamic wing pylon!
 */
function buildTurbofanEngine({
  rotorName,
  nacelleMat,
  chromeMat,
  titaniumExhaustMat,
  fanBladeMat,
  bellyFairingMat,
  whiteLightMat,
}) {
  const g = new THREE.Group();

  // Barrel-curved outer nacelle cowling (slightly flattened lower cheek like CFM56/LEAP)
  const cowlStations = [];
  const cowlProfile = [
    [-2.05, 0.98],
    [-1.6, 1.08],
    [-0.8, 1.19],
    [0.0, 1.24],
    [0.85, 1.23],
    [1.55, 1.17],
    [1.92, 1.1],
  ];
  for (const [x, r] of cowlProfile) {
    cowlStations.push({
      x,
      yCenter: 0.02,
      ryUpper: r,
      ryLower: r * 0.94, // Subtle flat-bottom ground-clearance cheek!
      rz: r * 0.99,
      superExp: 2.12,
    });
  }
  g.add(new THREE.Mesh(buildLoftedFuselage(cowlStations, 36), nacelleMat));

  // Polished Chrome Intake Lip Ring (outer forward curve -> inner duct wall, monotonic +X per segment so normals stay outward/inward properly!)
  const lipOuterStations = [
    { x: 1.88, yCenter: 0.02, ryUpper: 1.1, ryLower: 1.04, rz: 1.09, superExp: 2.12 },
    { x: 2.14, yCenter: 0.02, ryUpper: 1.05, ryLower: 0.99, rz: 1.04, superExp: 2.12 },
    { x: 2.24, yCenter: 0.02, ryUpper: 0.98, ryLower: 0.93, rz: 0.97, superExp: 2.12 },
  ];
  g.add(new THREE.Mesh(buildLoftedFuselage(lipOuterStations, 36), chromeMat));

  // Inner intake throat (x goes backward from 2.24 down to 1.45 -> inward-facing normals Toward centerline!)
  const lipInnerStations = [
    { x: 2.24, yCenter: 0.02, ryUpper: 0.98, ryLower: 0.93, rz: 0.97, superExp: 2.12 },
    { x: 1.95, yCenter: 0.02, ryUpper: 0.93, ryLower: 0.89, rz: 0.92, superExp: 2.12 },
    { x: 1.42, yCenter: 0.02, ryUpper: 0.93, ryLower: 0.89, rz: 0.92, superExp: 2.12 },
  ];
  const lipInnerMesh = new THREE.Mesh(buildLoftedFuselage(lipInnerStations, 36), chromeMat);
  lipInnerMesh.userData.inwardFacing = true;
  g.add(lipInnerMesh);

  // Dark acoustic inner fan backing disc
  const backDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.94, 0.94, 0.25, 28), fanBladeMat);
  backDisc.rotateZ(-Math.PI / 2);
  backDisc.position.set(1.35, 0.02, 0);
  g.add(backDisc);

  // Rotating Fan Assembly (20 Twisted 3D Titanium Blades + Conical Spinner + White Swirl Mark)
  const rotorGroup = new THREE.Group();
  rotorGroup.name = rotorName;
  rotorGroup.position.set(1.56, 0.02, 0);

  const bladeGeom = new THREE.BoxGeometry(0.16, 0.68, 0.18);
  bladeGeom.translate(0, 0.52, 0);
  const edgeGeom = new THREE.BoxGeometry(0.03, 0.68, 0.04);
  edgeGeom.translate(0.08, 0.52, 0.06);

  const numBlades = 20;
  for (let b = 0; b < numBlades; b++) {
    const holder = new THREE.Group();
    holder.rotation.x = (b * Math.PI * 2) / numBlades;
    const blade = new THREE.Mesh(bladeGeom, fanBladeMat);
    blade.rotation.y = 0.58;
    holder.add(blade);
    // Polished titanium leading edge on each fan blade so rotation gleams vividly!
    const le = new THREE.Mesh(edgeGeom, chromeMat);
    le.rotation.y = 0.58;
    holder.add(le);
    rotorGroup.add(holder);
  }

  // Conical Nose Spinner + High-Contrast White Spiral Swirl Painted Proud on Cone Surface
  const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.72, 24), fanBladeMat);
  spinner.rotateZ(-Math.PI / 2);
  spinner.position.set(0.26, 0, 0);
  rotorGroup.add(spinner);

  // Bold white spiral stripe riding right on the outer surface of the cone (x from -0.04 to +0.54)
  for (let s = 0; s < 10; s++) {
    const f = s / 9;
    const ang = f * Math.PI * 1.65;
    // Cone surface radius at fraction f along length 0.72 (base at x=-0.10, tip at x=+0.62)
    const r = 0.295 * (1 - f * 0.84) + 0.015;
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.048 * (1 - f * 0.4), 8, 8), whiteLightMat);
    dot.position.set(-0.04 + f * 0.58, Math.cos(ang) * r, Math.sin(ang) * r);
    rotorGroup.add(dot);
  }

  g.add(rotorGroup);

  // Aft Titanium Primary Exhaust Nozzle + Inner Core Plug Cone
  const exhaustStations = [
    { x: -2.95, yCenter: 0.02, ryUpper: 0.66, ryLower: 0.66, rz: 0.66 },
    { x: -2.4, yCenter: 0.02, ryUpper: 0.82, ryLower: 0.82, rz: 0.82 },
    { x: -1.95, yCenter: 0.02, ryUpper: 0.95, ryLower: 0.91, rz: 0.94 },
  ];
  g.add(new THREE.Mesh(buildLoftedFuselage(exhaustStations, 28), titaniumExhaustMat));

  const corePlug = new THREE.Mesh(new THREE.ConeGeometry(0.36, 1.15, 20), titaniumExhaustMat);
  corePlug.rotateZ(Math.PI / 2);
  corePlug.position.set(-3.15, 0.02, 0);
  g.add(corePlug);

  // Swept Aerodynamic Engine-to-Wing Pylon
  const pylonStations = [
    { xLE: 1.55, y: 0.95, z: 0, chord: 3.55, thick: 0.36, rollRad: Math.PI / 2 },
    { xLE: 0.85, y: 1.55, z: 0, chord: 3.95, thick: 0.42, rollRad: Math.PI / 2 },
  ];
  g.add(new THREE.Mesh(buildLoftedWing(pylonStations, 1, 0.0), bellyFairingMat));

  return g;
}

/* ============================================================================
 * 2. HIGH-REALISM FIXED-WING MALE RECONNAISSANCE UAV (MQ-9 Reaper Class)
 * ========================================================================== */
function buildFixedWingUavScene(liveryHex) {
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  root.name = 'FixedWingUAV';
  root.rotation.y = -Math.PI / 2;
  scene.add(root);

  const uavFuseTex = createUavFuselageTexture(liveryHex);
  const uavWingTex = createWingTexture(liveryHex, 0.9);
  const uavTailTex = createTailFinTexture(liveryHex);

  const fuseMat = new THREE.MeshStandardMaterial({
    map: uavFuseTex,
    roughness: 0.38,
    metalness: 0.12,
  });
  const wingMat = new THREE.MeshStandardMaterial({
    map: uavWingTex,
    roughness: 0.34,
    metalness: 0.15,
  });
  const tailMat = new THREE.MeshStandardMaterial({
    map: uavTailTex,
    roughness: 0.34,
    metalness: 0.14,
  });
  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.38,
    metalness: 0.48,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.3,
    metalness: 0.82,
  });
  const flirLensMat = new THREE.MeshStandardMaterial({
    color: 0x064e3b,
    emissive: 0x047857,
    emissiveIntensity: 0.45,
    roughness: 0.05,
    metalness: 0.92,
  });
  const opticalLensMat = new THREE.MeshStandardMaterial({
    color: 0x0c4a6e,
    emissive: 0x0369a1,
    emissiveIntensity: 0.4,
    roughness: 0.05,
    metalness: 0.92,
  });
  const redLightMat = new THREE.MeshStandardMaterial({
    color: 0xff2222,
    emissive: 0xff1111,
    emissiveIntensity: 3.0,
  });
  const greenLightMat = new THREE.MeshStandardMaterial({
    color: 0x22ff55,
    emissive: 0x11ee44,
    emissiveIntensity: 3.0,
  });
  const propTipMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    roughness: 0.3,
    metalness: 0.1,
  });

  // 1. 64-Station Lofted Composite Fuselage (Bulbous Forward SATCOM Crown + Chined Belly + Slender Tail Boom)
  const stations = [];
  const N = 64;
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    const x = -5.5 + (0.5 * (1 - Math.cos(t * Math.PI))) * 11.0; // -5.5m .. +5.5m

    // Base slender cylindrical/chined fuselage boom
    let botY = -0.34;
    let topY = 0.36;
    let rz = 0.44;
    let superExp = 2.35; // Stealthy flat-bottom / chined composite cross-section!

    // Raised bulbous Ku-band SATCOM radome crown seamlessly lofted over x in [+0.8m .. +5.5m]
    if (x > 0.6) {
      const u = (x - 0.6) / (5.5 - 0.6); // 0 at aft radome blend, 1 at nose tip
      const bulge = Math.sin(Math.pow(u, 0.72) * Math.PI);
      topY += 0.44 * bulge;
      rz += 0.18 * bulge;
    }

    // Taper smoothly at nose tip (+4.1m .. +5.5m)
    if (x > 4.0) {
      const u = (5.5 - x) / 1.5; // 0 at tip, 1 at +4.0m
      const noseScale = Math.pow(Math.max(0.005, Math.sin(u * (Math.PI / 2))), 0.62);
      const noseTipY = -0.06;
      topY = noseTipY + (topY - noseTipY) * noseScale;
      botY = noseTipY + (botY - noseTipY) * noseScale;
      rz *= noseScale;
    }

    // Taper rear fuselage toward pusher prop spinner (-3.6m .. -5.5m)
    if (x < -3.6) {
      const u = (x - -5.5) / (-3.6 - -5.5); // 0 at prop spinner join, 1 at -3.6m
      const aftScale = 0.34 + 0.66 * Math.pow(Math.max(0, u), 0.7);
      topY *= aftScale;
      botY *= aftScale;
      rz *= aftScale;
      superExp = 2.05;
    }

    const yCenter = 0.5 * (topY + botY);
    stations.push({
      x,
      yCenter,
      ryUpper: Math.max(0.015, topY - yCenter),
      ryLower: Math.max(0.015, yCenter - botY),
      rz: Math.max(0.015, rz),
      superExp,
    });
  }
  root.add(new THREE.Mesh(buildLoftedFuselage(stations, 44), fuseMat));

  // Forward Nose Pitot Air-Data Probe
  const pitot = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.018, 0.55, 8), darkMetalMat);
  pitot.rotateZ(-Math.PI / 2);
  pitot.position.set(5.72, -0.06, 0);
  root.add(pitot);

  // Dorsal Turboprop S-Duct Air Intake Scoop atop aft fuselage (x = -2.85m)
  const scoopStations = [
    { x: -4.2, yCenter: 0.36, ryUpper: 0.14, ryLower: 0.05, rz: 0.16, superExp: 2.2 },
    { x: -3.2, yCenter: 0.44, ryUpper: 0.24, ryLower: 0.12, rz: 0.23, superExp: 2.4 },
    { x: -2.55, yCenter: 0.46, ryUpper: 0.22, ryLower: 0.14, rz: 0.22, superExp: 2.5 },
  ];
  root.add(new THREE.Mesh(buildLoftedFuselage(scoopStations, 20), fuseMat));

  const scoopMouth = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.12, 16), carbonMat);
  scoopMouth.rotateZ(-Math.PI / 2);
  scoopMouth.position.set(-2.54, 0.48, 0);
  root.add(scoopMouth);

  // 2. Multi-Axis Stabilized EO/IR MTS Sensor Gimbal Turret (under forward chin at x = +3.55m)
  const turretGroup = new THREE.Group();
  turretGroup.position.set(3.55, -0.34, 0);

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.21, 0.16, 20), fuseMat);
  collar.position.y = -0.06;
  turretGroup.add(collar);

  for (const side of [1, -1]) {
    const yokeArm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.34, 0.06), carbonMat);
    yokeArm.position.set(0, -0.24, side * 0.21);
    turretGroup.add(yokeArm);
  }

  const sensorBall = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 18), carbonMat);
  sensorBall.position.y = -0.34;
  turretGroup.add(sensorBall);

  // Main emerald-coated FLIR aperture + sapphire optical zoom + laser window
  const flirBezel = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.06, 18), darkMetalMat);
  flirBezel.rotateZ(-Math.PI / 2);
  flirBezel.position.set(0.19, -0.31, -0.05);
  turretGroup.add(flirBezel);

  const flirGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.078, 0.07, 18), flirLensMat);
  flirGlass.rotateZ(-Math.PI / 2);
  flirGlass.position.set(0.195, -0.31, -0.05);
  turretGroup.add(flirGlass);

  const tvGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.07, 16), opticalLensMat);
  tvGlass.rotateZ(-Math.PI / 2);
  tvGlass.position.set(0.195, -0.32, 0.085);
  turretGroup.add(tvGlass);

  const laserWin = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.045, 0.08), opticalLensMat);
  laserWin.position.set(0.19, -0.42, 0.02);
  turretGroup.add(laserWin);

  root.add(turretGroup);

  // 3. High-Aspect-Ratio Laminar-Flow Composite Wings (20.0m Span) + Under-Wing Pylons
  for (const side of [1, -1]) {
    const uavWingStations = [
      { xLE: 0.72, y: -0.14, z: 0.42, chord: 1.48, thick: 0.23, twistRad: 0.025, rollRad: 0, vCoord: 0.0 },
      { xLE: 0.56, y: -0.06, z: 2.4, chord: 1.26, thick: 0.18, twistRad: 0.018, rollRad: 0, vCoord: 0.22 },
      { xLE: 0.36, y: 0.04, z: 4.8, chord: 1.0, thick: 0.135, twistRad: 0.008, rollRad: 0, vCoord: 0.48 },
      { xLE: 0.15, y: 0.15, z: 7.3, chord: 0.72, thick: 0.095, twistRad: -0.005, rollRad: 0, vCoord: 0.74 },
      { xLE: -0.04, y: 0.26, z: 9.45, chord: 0.46, thick: 0.058, twistRad: -0.015, rollRad: 0.05, vCoord: 0.9 },
      // Upturned composite wingtip shear web
      { xLE: -0.18, y: 0.46, z: 9.85, chord: 0.34, thick: 0.042, twistRad: -0.02, rollRad: 0.78, vCoord: 0.96 },
      { xLE: -0.32, y: 0.72, z: 10.02, chord: 0.22, thick: 0.028, twistRad: -0.02, rollRad: 1.15, vCoord: 1.0 },
    ];
    root.add(new THREE.Mesh(buildLoftedWing(uavWingStations, side, 0.028), wingMat));

    // 2 Under-Wing Aerodynamic Hardpoint Pylons per wing
    for (const [px, py, pz, sc] of [
      [0.2, -0.22, 2.35, 1.0],
      [0.05, -0.12, 4.15, 0.82],
    ]) {
      const hpStations = [
        { xLE: 0.38 * sc, y: 0, z: 0, chord: 0.82 * sc, thick: 0.07 * sc, rollRad: Math.PI / 2 },
        { xLE: 0.32 * sc, y: -0.28 * sc, z: 0, chord: 0.68 * sc, thick: 0.06 * sc, rollRad: Math.PI / 2 },
      ];
      const pylon = new THREE.Mesh(buildLoftedWing(hpStations, 1, 0), fuseMat);
      pylon.position.set(px, py, side * pz);
      root.add(pylon);
    }

    // Wingtip Navigation LED
    const tipLed = new THREE.Mesh(
      new THREE.SphereGeometry(0.065, 10, 10),
      side > 0 ? greenLightMat : redLightMat
    );
    tipLed.position.set(-0.22, 0.5, side * 9.95);
    root.add(tipLed);

    // 4a. Authentic Upward V-Tail Stabilizers (40-deg dihedral)
    const vAngle = 0.84; // ~48 deg from vertical => 42 deg upward dihedral
    const vTailStations = [
      { xLE: -4.15, y: 0.12, z: 0.16, chord: 1.15, thick: 0.13, rollRad: vAngle, vCoord: 0.0 },
      { xLE: -4.45, y: 0.82, z: 0.95, chord: 0.88, thick: 0.095, rollRad: vAngle, vCoord: 0.45 },
      { xLE: -4.78, y: 1.56, z: 1.78, chord: 0.58, thick: 0.062, rollRad: vAngle, vCoord: 0.9 },
      { xLE: -4.9, y: 1.72, z: 1.96, chord: 0.46, thick: 0.04, rollRad: vAngle, vCoord: 1.0 },
    ];
    root.add(new THREE.Mesh(buildLoftedWing(vTailStations, side, 0.0), tailMat));
  }

  // 4b. Ventral Y-Tail Lower Fin & Protective Tail Skid (classic MQ-9 Reaper signature!)
  const ventralStations = [
    { xLE: -3.95, y: -0.18, z: 0, chord: 1.32, thick: 0.11, rollRad: Math.PI / 2, vCoord: 0.0 },
    { xLE: -4.48, y: -0.92, z: 0, chord: 0.78, thick: 0.075, rollRad: Math.PI / 2, vCoord: 0.75 },
    { xLE: -4.68, y: -1.16, z: 0, chord: 0.56, thick: 0.048, rollRad: Math.PI / 2, vCoord: 1.0 },
  ];
  root.add(new THREE.Mesh(buildLoftedWing(ventralStations, 1, 0.0), fuseMat));

  // 5. Animated 3-Blade Scimitar Pusher Propeller + Aerodynamic Spinner Cone
  const propHub = new THREE.Group();
  propHub.name = 'PusherProp';
  propHub.position.set(-5.55, 0.0, 0);

  const spinnerStations = [
    { x: -0.46, yCenter: 0, ryUpper: 0.015, ryLower: 0.015, rz: 0.015 },
    { x: -0.25, yCenter: 0, ryUpper: 0.11, ryLower: 0.11, rz: 0.11 },
    { x: 0.05, yCenter: 0, ryUpper: 0.17, ryLower: 0.17, rz: 0.17 },
  ];
  propHub.add(new THREE.Mesh(buildLoftedFuselage(spinnerStations, 20), darkMetalMat));

  // Lofted tapered scimitar propeller blade + yellow safety tip
  const bladeStations = [
    { xLE: 0.03, y: 0.14, z: 0, chord: 0.11, thick: 0.035, twistRad: 0.48, rollRad: Math.PI / 2 },
    { xLE: 0.05, y: 0.52, z: 0.03, chord: 0.16, thick: 0.024, twistRad: 0.32, rollRad: Math.PI / 2 },
    { xLE: 0.04, y: 0.95, z: 0.04, chord: 0.12, thick: 0.015, twistRad: 0.18, rollRad: Math.PI / 2 },
    { xLE: 0.01, y: 1.22, z: 0.02, chord: 0.07, thick: 0.009, twistRad: 0.12, rollRad: Math.PI / 2 },
  ];
  const scimitarGeom = buildLoftedWing(bladeStations, 1, 0.015);
  const tipGeom = new THREE.BoxGeometry(0.012, 0.12, 0.075);

  for (let b = 0; b < 3; b++) {
    const arm = new THREE.Group();
    arm.rotation.x = (b * Math.PI * 2) / 3;
    arm.add(new THREE.Mesh(scimitarGeom, carbonMat));
    const tip = new THREE.Mesh(tipGeom, propTipMat);
    tip.position.set(-0.02, 1.24, 0.02);
    tip.rotation.y = 0.12;
    arm.add(tip);
    propHub.add(arm);
  }
  root.add(propHub);

  const clip = new THREE.AnimationClip('PropSpin', 0.16, [
    createSpinTrack('PusherProp', new THREE.Vector3(1, 0, 0), 0.16),
  ]);

  return { scene, animations: [clip] };
}

function ensureOutwardWinding(scene, label) {
  scene.updateMatrixWorld(true);
  let checked = 0;
  let flipped = 0;
  scene.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry || !obj.geometry.index) return;
    // Skip deliberately inward-facing inner intake throat duct
    if (obj.userData?.inwardFacing) return;
    const g = obj.geometry;
    const pos = g.attributes.position;
    const idx = g.index;
    let signedVol6 = 0;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const cross = new THREE.Vector3();
    for (let t = 0; t < idx.count; t += 3) {
      a.fromBufferAttribute(pos, idx.getX(t)).applyMatrix4(obj.matrixWorld);
      b.fromBufferAttribute(pos, idx.getX(t + 1)).applyMatrix4(obj.matrixWorld);
      c.fromBufferAttribute(pos, idx.getX(t + 2)).applyMatrix4(obj.matrixWorld);
      cross.subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
      signedVol6 += a.dot(cross);
    }
    checked++;
    if (signedVol6 < 0) {
      // Flip index winding so all faces point strictly outward!
      const arr = idx.array;
      for (let t = 0; t < arr.length; t += 3) {
        const tmp = arr[t + 1];
        arr[t + 1] = arr[t + 2];
        arr[t + 2] = tmp;
      }
      idx.needsUpdate = true;
      g.computeVertexNormals();
      flipped++;
    }
  });
  if (flipped > 0) {
    console.log(`  [${label}] Auto-corrected ${flipped}/${checked} inverted meshes to outward winding`);
  }
}

async function exportGLB({ scene, animations }, outPath) {
  ensureOutwardWinding(scene, path.basename(outPath));
  const exporter = new GLTFExporter();
  const arrayBuffer = await exporter.parseAsync(scene, {
    binary: true,
    animations,
    maxTextureSize: 2048,
  });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.from(arrayBuffer));
  console.log(`Generated ${path.basename(outPath)} (${(arrayBuffer.byteLength / 1024).toFixed(1)} KB)`);
}

const liveries = [
  { name: 'sky', hex: 0x0ea5e9 },
  { name: 'amber', hex: 0xf97316 },
  { name: 'emerald', hex: 0x10b981 },
  { name: 'rose', hex: 0xf43f5e },
];

for (const { name, hex } of liveries) {
  await exportGLB(buildAirlinerScene(hex), path.resolve('public', 'models', `airliner-${name}.glb`));
  await exportGLB(buildFixedWingUavScene(hex), path.resolve('public', 'models', `uav-fixedwing-${name}.glb`));
}
