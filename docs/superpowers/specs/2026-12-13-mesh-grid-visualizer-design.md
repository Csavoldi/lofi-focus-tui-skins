# Mesh Grid Visualizer — Design

Date: 2026-12-13
Status: draft — pending approval
Repo: lofi-focus-tui-skins (fork), branch `feat/skin-art`

## Intent and why

The lofi-focus-tui app generates and plays lofi music, and the user wants a
dedicated visualizer window with the look of vizz.fm's **Mesh Grid**
(reference frames committed alongside this doc:
`2026-12-13-meshgrid-reference-1.png` / `-2.png`): a 3D field of glowing dots receding to
the horizon, rippling with the music, starfield above, dark synthwave palette
(their preset is Mesh Grid variant #16 — dark purple, mono-ish, low camera).

The Winamp skin-art experiment (SkinArt viz mode) is scrapped: it fought the
medium and rendered pixelated. vizz.fm is closed-source; this is our own
clean-room scene — same *look* family, our code, self-hosted (user standing
preference: no cloud services).

## Goals

- Browser page served by the existing daemon at `GET /viz`, rendering a
  Mesh-Grid-style dot plane + starfield that reacts to live playback.
- 60 fps on the user's machine; real WebGL pixels — smooth glow, no
  character-cell pixelation.
- Audio reactivity fed by the daemon's existing `/meter` FFT endpoint — the
  same source the TUI spectrum uses, so visuals match what's playing.
- Graceful idle state: synthetic ripple when nothing is playing.
- Remove the SkinArt mode from the TUI (scrapped winamp-style visuals); keep
  the skin palette/import system for deck theming.

## Non-goals (v1)

- Microphone / system-audio sources (daemon feed only).
- Preset save/load UI, video export, MIDI, morph transitions.
- Multiple visualizer types — one beautiful Mesh Grid scene.
- Manual camera control — auto camera only.
- Post-processing bloom chain — glow via additive point sprites instead.

## Anti-goals

- No runtime CDN or cloud dependency (three.js vendored in-repo).
- No vizz.fm UI chrome clone; no code copying (clean room).
- No new long-running processes or ports.

## Constraints

- Stack: Python daemon (existing HTTP JSON API in `serve.py`), vanilla JS +
  vendored Three.js (ES module), Rust TUI (cleanup only).
- Audio contract: `GET /meter?bands=96&wave=64` →
  `{ok, meter: {active, bands[≤96], wave[≤64], rms, peak}}`; bands normalized
  0..1 (verify against `audio/player.py::meter` during planning); when
  paused/stopped the daemon returns an inactive meter. ~30 Hz polling is an
  acceptable load (numpy FFT per call, localhost).
- Same-origin: the page must fetch `/meter` relatively so it works on any
  host:port (daemon runs :8791 normally, :8799 in current sessions).
- Verification gates stay green: pytest + ruff, `cargo test`,
  `cargo clippy -D warnings`.
- `pillow` dependency stays in pyproject even after `skins/art.py` removal —
  `skins/palette.py` uses PIL too.

## Approaches (considered; user picked in conversation)

- **A. Rust terminal renderer + kitty graphics protocol** — real pixels in a
  terminal window, but confined to the terminal world and more Rust surface
  area. Not picked.
- **B. Braille dot-grid in any terminal** — portable but grid-limited;
  re-creates the pixelation complaint. Not picked.
- **C. Self-hosted Three.js web app — PICKED.** Closest to vizz.fm's real
  look (WebGL, glow, shaders), our own code, served by the existing daemon at
  zero new infrastructure. Trade-off: a browser window instead of
  terminal-native, and JS is a new stack in this repo.

## Decided how (calls made, correctable)

1. **Serve from the daemon.** `GET /viz` serves static assets from
   `src/lofi_focus_tui/viz/` (`index.html`, `app.js`, vendored
   `three.module.js`). Follows existing `serve.py` routing patterns + tests.
   Editable install means assets edit live.
2. **Renderer.** One `THREE.Points` draw call with a custom `ShaderMaterial`:
   per-point size, radial glow falloff in the fragment shader, additive
   blending; `BufferGeometry` positions updated per frame from the band map.
   Stars: a second `THREE.Points` (~700), subtle twinkle via shader time.
   No addons — bloom pass chain deliberately avoided.
3. **Scene.** Dot grid default 120×60; camera low at the near edge, looking
   toward the horizon; slow forward drift + gentle bob. Front rows = bass,
   back rows = treble (96 bands mapped onto 60 rows, interpolated). Energy
   drives a color ramp (deep purple base → magenta/cyan peaks), point size,
   and glow intensity. Background: near-black vertical gradient.
   Topology (a visible-design call, not a builder constant): the camera holds
   a bounded station — subtle bob + very slow yaw, never translating forward —
   while the wave field scrolls toward the camera and recycles rows modulo,
   giving the endless-runway feel without edge pop. Per-column phase offsets
   plus a slow flowing-noise term keep ripples organic (no flat wave fronts);
   the same noise system serves the idle state.
4. **Audio client.** `fetch('/meter?bands=96&wave=64')` every ~33 ms;
   per-band exponential smoothing (attack ≈80 ms, release ≈350 ms, tunable).
   `active=false` → idle synthetic ripple (two drifting sines + noise,
   amplitude ≈0.15) so the window never looks dead.
5. **Config.** Single `CONFIG` object at the top of `app.js` (palette, grid
   dims, speeds, smoothing). No UI knobs in v1.
6. **SkinArt removal.** Drop `VizMode::SkinArt` from the `w` cycle (Spectrum →
   Oscilloscope); delete skin-art state/command/renderer (`app.rs`, `ui.rs`,
   `api.rs` types + client method, `main.rs` wiring); delete `/skins/art`
   route, `skins/art.py`, and their tests. Import/palette/museum untouched;
   also drop the now-unused `rgb_of` import in `serve.py` (ruff F401).
7. **Launch.** User opens `http://127.0.0.1:<port>/viz` in a browser; URL
   documented in `docs/usage.md`. No wrapper process.

## Left to the builder

- Exact band→row mapping/weighting; shader tuning (glow radius, size curve);
  star density/twinkle; drift/bob parameters; grid aspect adaptation;
  smoothing constants; three.js version pin + vendoring mechanics (download
  source, checksum, minified vs full).

## Verification

- pytest: `/viz` serves `index.html`/`app.js` with correct content-types;
  existing routes unaffected.
- One-off local visual verification (no new tooling, no CI changes): headless
  browser against the daemon with mock-backend playback — screenshots at two
  timepoints show the field animating and reacting; idle ripple animates with
  nothing playing. Acceptance is visual match to the committed reference
  frames (`2026-12-13-meshgrid-reference-1.png` / `-2.png`, same directory),
  reviewed with the user on the first render — an iterate-with-user loop,
  not a deterministic CI diff.
- `cargo test` + clippy green after SkinArt removal; full pytest suite green.