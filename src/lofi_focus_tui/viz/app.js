// lofi viz — mesh-grid music visualizer.
// Design doc: docs/superpowers/specs/2026-12-13-mesh-grid-visualizer-design.md
// All tunables live in CONFIG; everything else is intentionally hard-wired.

import * as THREE from '/viz/three.module.js';

const CONFIG = {
  // spanX = spectrum width: bands run left(bass) -> right(treble) along X.
  // 24 keeps the full span on-screen from mid-depth forward at 16:9 (only the
  // nearest foreground rows crop, like the old lateral layout did).
  grid: { cols: 120, rows: 130, spanX: 24, zNear: 6, zFar: -46 },
  camera: {
    fov: 60, y: 3.4, z: 9, lookY: -3.2, lookZ: -18,
    bobAmp: 0.14, bobSpeed: 0.4, swayAmp: 1.2, swaySpeed: 0.05,
  },
  colors: { low: '#3b1f6e', mid: '#d94ae8', high: '#5ceaff', star: '#cfd8ff' },
  motion: {
    heightScale: 2.2, waveAmp: 0.5, scrollSpeed: 1.15, rowPhaseStep: 0.22,
    noiseAmp: 0.3,
  },
  points: { size: 1.7, sizeScale: 26.0 },
  stars: { count: 1300, twinkleSpeed: 1.6 },
  audio: {
    bands: 96, pollMs: 33, attackTau: 0.08, releaseTau: 0.35, idleAmp: 0.3,
    gain: 2.6, // raw FFT magnitudes run quiet (~0.1-0.3 for lofi); lift them
  },
  fade: { start: 30, span: 62 }, // distance fade into the horizon (pushed far so the field covers ~60-65% of screen like the reference)
};

const { cols: COLS, rows: ROWS, spanX, zNear, zFar } = CONFIG.grid;
const COUNT = COLS * ROWS;
const BANDS = CONFIG.audio.bands;
const M = CONFIG.motion;
const C = CONFIG.camera;

// ------------------------------------------------------------------ renderer/scene
const canvas = document.querySelector('canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setClearColor(0x07040e, 1);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(C.fov, 1, 0.1, 500);

// ------------------------------------------------------------------ grid buffers
const positions = new Float32Array(COUNT * 3);
const energies = new Float32Array(COUNT);
const seeds = new Float32Array(COUNT);
const xs = new Float32Array(COLS);
const zs = new Float32Array(ROWS);
const colEnergy = new Float32Array(COLS); // smoothed band energy per column (spectrum axis)
for (let c = 0; c < COLS; c++) xs[c] = -spanX / 2 + spanX * (c / (COLS - 1));
for (let r = 0; r < ROWS; r++) zs[r] = zNear + (zFar - zNear) * (r / (ROWS - 1));
let vi = 0;
for (let r = 0; r < ROWS; r++) {
  for (let c = 0; c < COLS; c++, vi++) {
    positions[vi * 3] = xs[c];
    positions[vi * 3 + 1] = 0;
    positions[vi * 3 + 2] = zs[r];
    seeds[vi] = Math.random() * Math.PI * 2;
  }
}
const gridGeo = new THREE.BufferGeometry();
gridGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
gridGeo.setAttribute('aEnergy', new THREE.BufferAttribute(energies, 1));
gridGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

// ------------------------------------------------------------------ grid material
// Glow comes from additive radial-falloff point sprites — no bloom chain.
const gridMat = new THREE.ShaderMaterial({
  uniforms: {
    uTime: { value: 0 },
    uSize: { value: CONFIG.points.size },
    uSizeScale: { value: CONFIG.points.sizeScale },
    uColorLow: { value: new THREE.Color(CONFIG.colors.low) },
    uColorMid: { value: new THREE.Color(CONFIG.colors.mid) },
    uColorHigh: { value: new THREE.Color(CONFIG.colors.high) },
    uFadeStart: { value: CONFIG.fade.start },
    uFadeSpan: { value: CONFIG.fade.span },
  },
  vertexShader: `
    attribute float aEnergy;
    uniform float uTime;
    uniform float uSize;
    uniform float uSizeScale;
    uniform float uFadeStart;
    uniform float uFadeSpan;
    varying float vEnergy;
    varying float vFade;
    void main() {
      vEnergy = aEnergy;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      float dist = max(-mv.z, 0.001);
      vFade = clamp(1.0 - (dist - uFadeStart) / uFadeSpan, 0.05, 1.0);
      float pulse = 1.0 + 0.06 * sin(uTime * 2.0 + aEnergy * 9.0);
      // 1/dist keeps far rows at sub-2px so horizon compression accumulates
      // into a soft haze instead of a blown-out band (additive blending).
      float ps = uSize * uSizeScale * (0.45 + aEnergy * 1.5) * pulse / dist;
      gl_PointSize = clamp(ps, 0.9, 26.0);
      gl_Position = projectionMatrix * mv;
    }
  `,
  fragmentShader: `
    uniform vec3 uColorLow;
    uniform vec3 uColorMid;
    uniform vec3 uColorHigh;
    varying float vEnergy;
    varying float vFade;
    void main() {
      vec2 uv = gl_PointCoord - 0.5;
      float d = length(uv) * 2.0;
      float glow = exp(-d * d * 3.2);
      if (glow < 0.02) discard;
      vec3 col = vEnergy < 0.55
        ? mix(uColorLow, uColorMid, vEnergy / 0.55)
        : mix(uColorMid, uColorHigh, (vEnergy - 0.55) / 0.45);
      gl_FragColor = vec4(col * (0.6 + vEnergy), glow * vFade * (0.4 + vEnergy * 0.6));
    }
  `,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});

const grid = new THREE.Points(gridGeo, gridMat);
grid.frustumCulled = false;
scene.add(grid);

// ------------------------------------------------------------------ starfield
const starCount = CONFIG.stars.count;
const starPos = new Float32Array(starCount * 3);
const starSeed = new Float32Array(starCount);
for (let s = 0; s < starCount; s++) {
  starPos[s * 3] = (Math.random() - 0.5) * 300;
  starPos[s * 3 + 1] = 6 + Math.random() * 110;
  starPos[s * 3 + 2] = -40 - Math.random() * 180;
  starSeed[s] = Math.random();
}
const starGeo = new THREE.BufferGeometry();
starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
starGeo.setAttribute('aSeed', new THREE.BufferAttribute(starSeed, 1));
const starMat = new THREE.ShaderMaterial({
  uniforms: {
    uTime: { value: 0 },
    uTwinkle: { value: CONFIG.stars.twinkleSpeed },
    uColor: { value: new THREE.Color(CONFIG.colors.star) },
  },
  vertexShader: `
    attribute float aSeed;
    uniform float uTime;
    uniform float uTwinkle;
    varying float vTw;
    void main() {
      vTw = 0.55 + 0.45 * sin(uTime * uTwinkle + aSeed * 40.0);
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      float dist = max(-mv.z, 0.001);
      gl_PointSize = (0.8 + aSeed * 1.6) * 90.0 / dist;
      gl_Position = projectionMatrix * mv;
    }
  `,
  fragmentShader: `
    uniform vec3 uColor;
    varying float vTw;
    void main() {
      vec2 uv = gl_PointCoord - 0.5;
      float d = length(uv) * 2.0;
      float glow = exp(-d * d * 4.5);
      if (glow < 0.03) discard;
      gl_FragColor = vec4(uColor, glow * vTw * 0.8);
    }
  `,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});
const stars = new THREE.Points(starGeo, starMat);
stars.frustumCulled = false;
scene.add(stars);

// ------------------------------------------------------------------ audio feed
const target = new Float32Array(BANDS);
const smooth = new Float32Array(BANDS);
let audioActive = false;

async function pollMeter() {
  try {
    const res = await fetch('/meter?bands=' + BANDS + '&wave=64', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    const meter = data && data.meter;
    if (!meter) return;
    audioActive = !!meter.active;
    const bands = Array.isArray(meter.bands) ? meter.bands : [];
    const gain = CONFIG.audio.gain;
    target.fill(0);
    const n = Math.min(BANDS, bands.length);
    for (let b = 0; b < n; b++) {
      const v = Number(bands[b]);
      target[b] = Number.isFinite(v) ? Math.max(0, Math.min(1, v * gain)) : 0;
    }
  } catch (err) {
    // Daemon unreachable: keep the last state; idle ripple covers the
    // never-connected case (audioActive stays false).
  }
}
setInterval(pollMeter, CONFIG.audio.pollMs);
pollMeter();

// ------------------------------------------------------------------ field update
function updateField(t, dt) {
  // Exponential smoothing: fast attack, slow release (per-band).
  const kA = 1 - Math.exp(-dt / CONFIG.audio.attackTau);
  const kR = 1 - Math.exp(-dt / CONFIG.audio.releaseTau);
  for (let b = 0; b < BANDS; b++) {
    smooth[b] += (target[b] - smooth[b]) * (target[b] > smooth[b] ? kA : kR);
  }

  const idle = !audioActive;
  const idleAmp = CONFIG.audio.idleAmp;
  // Spectrum runs left -> right: column -> band linear interpolation
  // (bass at the left edge, treble at the right). Depth rows carry texture,
  // not frequency.
  for (let c = 0; c < COLS; c++) {
    const bandF = (c / (COLS - 1)) * (BANDS - 1);
    const b0 = bandF | 0;
    const b1 = Math.min(BANDS - 1, b0 + 1);
    const frac = bandF - b0;
    colEnergy[c] = smooth[b0] * (1 - frac) + smooth[b1] * frac;
  }
  vi = 0;
  for (let r = 0; r < ROWS; r++) {
    const z = zs[r];
    // The wave field scrolls toward the camera (crests move to decreasing r);
    // rows recycle through the phase term, so the runway is endless without
    // moving geometry.
    const waveBase = Math.sin(t * M.scrollSpeed + r * M.rowPhaseStep) * M.waveAmp;

    for (let c = 0; c < COLS; c++, vi++) {
      const x = xs[c];
      const seed = seeds[vi];
      const eC = colEnergy[c];
      let y;
      if (idle) {
        const ripple = Math.sin(z * 0.4 + t * 0.9 + seed * 0.35)
          * Math.cos(x * 0.22 - t * 0.5);
        y = idleAmp * (0.6 + 0.4 * ripple) * 2.2;
      } else {
        // Per-column noise keeps ripples organic instead of flat wavefronts.
        const nz = Math.sin(x * 0.5 + t * 0.8 + seed)
          * Math.cos(x * 0.19 - t * 0.37 + z * 0.11);
        const wave = waveBase * (0.35 + 0.65 * eC);
        y = eC * M.heightScale + wave + nz * M.noiseAmp * (0.3 + 0.7 * eC);
      }
      // Color/size energy: a visible floor glow plus normalized displacement.
      const sparkle = 0.05 * Math.sin(t * 3.1 + seed * 5.0);
      energies[vi] = Math.max(0, Math.min(1, 0.16 + y / (M.heightScale * 1.2) + sparkle));
      positions[vi * 3 + 1] = y;
    }
  }
  gridGeo.attributes.position.needsUpdate = true;
  gridGeo.attributes.aEnergy.needsUpdate = true;
}

// ------------------------------------------------------------------ camera
function updateCamera(t) {
  camera.position.set(
    Math.sin(t * C.swaySpeed) * C.swayAmp,
    C.y + Math.sin(t * C.bobSpeed) * C.bobAmp,
    C.z,
  );
  camera.lookAt(0, C.lookY, C.lookZ);
}

// ------------------------------------------------------------------ resize + loop
function resize() {
  const w = window.innerWidth || 1;
  const h = window.innerHeight || 1;
  // updateStyle must stay ON (default): with setPixelRatio(2) and updateStyle=false
  // the canvas paints at 2x CSS pixels and overflows the window (content clipped).
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// Paint one frame synchronously so the canvas is never blank (instant first
// paint in the browser; deterministic content for screenshot verification).
updateCamera(0);
updateField(0, 1 / 60);
gridMat.uniforms.uTime.value = 0;
starMat.uniforms.uTime.value = 0;
renderer.render(scene, camera);
// E2E hook: set once the first frame is painted (used by headless checks).
document.body.setAttribute('data-viz', 'ready');

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  const t = clock.elapsedTime;
  gridMat.uniforms.uTime.value = t;
  starMat.uniforms.uTime.value = t;
  updateCamera(t);
  updateField(t, dt);
  renderer.render(scene, camera);
});

// fade the hint away after a few seconds
const hint = document.getElementById('hint');
if (hint) setTimeout(() => { hint.style.opacity = '0'; }, 7000);