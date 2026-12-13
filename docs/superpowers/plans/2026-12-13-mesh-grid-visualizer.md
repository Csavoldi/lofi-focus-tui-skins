# Mesh Grid Visualizer Implementation Plan

> **For Hermes:** Execute task-by-task; design doc of record is
> `docs/superpowers/specs/2026-12-13-mesh-grid-visualizer-design.md` (approved 2026-12-13).

**Goal:** Self-hosted Three.js Mesh-Grid music visualizer served by the lofi-serve
daemon at `/viz`, reacting to live `/meter` FFT, plus removal of the scrapped
SkinArt viz mode from the TUI and daemon.

**Architecture:** Daemon serves static assets from `src/lofi_focus_tui/viz/`
(`index.html`, `app.js`, vendored `three.module.js`). `app.js` renders one
`THREE.Points` dot-grid plane (custom glow shader, additive blending) + a
starfield, polls `GET /meter?bands=96&wave=64` at ~30 Hz, smooths per band,
maps rows→bands (front=bass), scrolls the wave field toward a bounded camera
with per-column noise; idle synth ripple when `active=false`.

**Tech Stack:** Python 3 (http.server-based daemon), vanilla JS ES module,
Three.js 0.187.0 (vendored, no addons), Rust/ratatui (removal only),
headless chromium for visual verification.

---

### Task 1: Vendor three.js

**Objective:** Pin and vendor the single-file ES module build into the package.

**Files:**
- Create: `src/lofi_focus_tui/viz/three.module.js`
- Create: `src/lofi_focus_tui/viz/README.md` (version, source URL, sha256)

**Steps:**
1. `curl -fsSL https://unpkg.com/three@0.187.0/build/three.module.js -o src/lofi_focus_tui/viz/three.module.js`
2. `sha256sum src/lofi_focus_tui/viz/three.module.js` — record in README.md.
3. Sanity: `head -c 200` shows an ES module (contains `export`).
4. Commit: `git add src/lofi_focus_tui/viz && git commit -m "chore(viz): vendor three.js 0.187.0"`

### Task 2: Daemon serves /viz (TDD)

**Objective:** `GET /viz` serves the app shell; assets served by exact name;
unknown viz paths 404. No path traversal.

**Files:**
- Create: `tests/test_serve_viz.py` (mirror `tests/test_serve.py` fixture minus skins)
- Modify: `src/lofi_focus_tui/serve.py` (route + `_send_file` helper)
- Create: `src/lofi_focus_tui/viz/index.html`, `src/lofi_focus_tui/viz/app.js` (stubs first)

**Step 1 — failing tests:**

```python
def test_viz_serves_index(client):
    r = client.get("/viz")
    assert r.status == 200
    assert r.headers["Content-Type"].startswith("text/html")
    assert b"<canvas" in r.body

def test_viz_serves_assets(client):
    for path, ctype in [("/viz/app.js", "javascript"),
                        ("/viz/three.module.js", "javascript")]:
        r = client.get(path)
        assert r.status == 200 and ctype in r.headers["Content-Type"]

def test_viz_unknown_path_404(client):
    r = client.get("/viz/nope.js")
    assert r.status == 404

def test_viz_no_traversal(client):
    r = client.get("/viz/..%2Fserve.py")
    assert r.status in (400, 404)
```

**Step 2 — run:** `.venv/bin/python -m pytest tests/test_serve_viz.py -q` → FAIL (404 unknown path).

**Step 3 — implementation** (in `serve.py`):

```python
_VIZ_DIR = (Path(__file__).resolve().parent / "viz")
_VIZ_TYPES = {
    "index.html": "text/html; charset=utf-8",
    "app.js": "text/javascript; charset=utf-8",
    "three.module.js": "text/javascript; charset=utf-8",
}

def _send_file(self, name: str) -> None:
    ctype = _VIZ_TYPES.get(name)
    path = (_VIZ_DIR / name).resolve() if ctype else None
    if ctype is None or path is None or not path.is_relative_to(_VIZ_DIR) or not path.is_file():
        raise ServeError("unknown viz asset", 404)
    body = path.read_bytes()
    self.send_response(200)
    self.send_header("Content-Type", ctype)
    self.send_header("Content-Length", str(len(body)))
    self.end_headers()
    self.wfile.write(body)
```

Routes in `do_GET`: `elif url.path in ("/viz", "/viz/"): self._send_file("index.html")`
and `elif url.path.startswith("/viz/"): self._send_file(url.path[len("/viz/"):])`.
Add `from pathlib import Path` if absent.

**Step 4 — run tests:** PASS. **Step 5 — commit:** `feat(viz): serve the visualizer app at /viz`

### Task 3: The scene (index.html + app.js)

**Objective:** Full visualizer: dot-grid plane with glow shader, starfield,
bounded camera bob, scrolling wave field with per-column noise, idle ripple.
No audio wiring yet (idle synth only) — verified by screenshot.

**Files:**
- Modify: `src/lofi_focus_tui/viz/index.html` (stub → full page)
- Modify: `src/lofi_focus_tui/viz/app.js` (stub → full app, ~330 lines)

**Key design constants (CONFIG at top of app.js):**
- Grid: 120 columns × 60 rows; x span 34; z from +6 (front) to −46 (horizon).
- Camera: fov 60, station (0, 2.2, 9) looking at (0, 0.4, −16); bob
  `y += 0.15·sin(0.4t)`, sway `x += 1.2·sin(0.05t)`.
- Colors: low `#2a1458` (deep purple), mid `#b03ad9`→`#ff4fd8` (magenta),
  high `#59e8ff` (cyan); stars `#cfd8ff`.
- Scroll: wave phase advances toward camera; per-column noise = summed sines.
- Point glow: `exp(-d²·3.5)` radial falloff, additive blending, `depthWrite:false`;
  distance fade into horizon via `vFade` varying.
- Renderer: `alpha:true` (CSS gradient shows through), pixelRatio ≤ 2, resize handler.

**Verification:** `.venv/bin/python -m pytest tests/test_serve_viz.py -q` still PASS;
headless screenshot (Task 7 harness) shows dot grid + stars; commit
`feat(viz): mesh-grid scene with glow shader and idle ripple`.

### Task 4: Audio reactivity

**Objective:** Wire `/meter` polling + smoothing + band→row mapping; idle
ripple when inactive.

**Files:**
- Modify: `src/lofi_focus_tui/viz/app.js` (meter loop replaces idle-only source)

**Contract:** `GET /meter?bands=96&wave=64` → `{ok, meter:{active, bands[≤96] (0..1), wave, rms, peak}}`;
poll every 33 ms; per-band exponential smoothing attack ≈80 ms / release ≈350 ms;
row r ← band `round(r/(D−1)·95)` (front = bass); fetch errors keep last state.

**Verification:** daemon + mock backend, start session, wait for playback,
two screenshots ≥2 s apart differ visibly (field animating); with nothing
playing, idle ripple animates. Commit `feat(viz): meter-driven reactivity with idle fallback`.

### Task 5: Remove SkinArt from the TUI (Rust)

**Objective:** `w` cycles Spectrum → Oscilloscope only; all skin-art code gone.

**Files / deletions:**
- `ratatui-ui/src/app.rs`: `VizMode::SkinArt` variant + cycle step, `skin_art`,
  `skin_art_for` fields (+Default), `Command::FetchSkinArt`, `InMsg::SkinArt`,
  `request_skin_art`, `apply_skin_art`, tests `request_skin_art_fetches_once_per_skin`,
  `apply_skin_art_caches_and_falls_back`; restore `key_w_toggles_viz_mode` to 2-mode cycle.
- `ratatui-ui/src/api.rs`: `SkinArt`, `ArtRect`, `ThumbTrack`, `u16_field`,
  `parse_art_rect`, `parse_thumb_track`, `parse_skin_art`, `get_skin_art`,
  its 3 tests; `base64` dep stays only if unused elsewhere → remove from Cargo.toml.
- `ratatui-ui/src/main.rs`: `FetchSkinArt` worker arm, `InMsg::SkinArt` handler,
  `request_skin_art` call.
- `ratatui-ui/src/ui.rs`: SkinArt branch in `render_base`, `render_skin_art_base`,
  `render_skin_art`, `avg_region`, `fill_pixels`, `pixel_at`, `luminance`,
  `SPECTRUM_ROWS`, now-unused imports (`Color` if unused), tests
  `skin_art_mode_renders_halfblock_artwork`, `skin_art_mode_placeholder_without_payload`,
  `avg_region_averages_footprints`.

**Verification:** `cargo fmt && cargo test && cargo clippy --all-targets -- -D warnings` → green.
Commit `refactor(tui)!: remove SkinArt mode (scrapped winamp-style visuals)`.

### Task 6: Remove /skins/art + art.py (Python)

**Objective:** Daemon art endpoint and decoder deleted; palette/import untouched.

**Files:**
- `src/lofi_focus_tui/serve.py`: `/skins/art` route, `_skins_art`, `load_skin_art` +
  `rgb_of` imports (rgb_of becomes F401-unused → drop).
- Delete: `src/lofi_focus_tui/skins/art.py`.
- `tests/test_serve_skins.py`: `art_blob` fixture + 4 art tests + now-unused
  imports (`base64`, PIL `Image` if unused elsewhere in file).

**Verification:** `.venv/bin/ruff check src tests` + full pytest (minus live ace-step) green.
Commit `refactor!: remove /skins/art endpoint and artwork decoder`.

### Task 7: Docs, restart, final verification, push

**Steps:**
1. `docs/usage.md`: add "Visualizer" section — open `http://127.0.0.1:<port>/viz`.
2. Full gates: pytest, ruff, cargo test/clippy, `cargo build --release`.
3. Restart the user's daemon (:8799) and TUI window on the new code.
4. Headless visual verification against the live daemon (playback + idle).
5. Commit docs; `git push origin feat/skin-art` (branch push approved in-session).
6. Update `lofi-focus-tui` skill: viz architecture + pitfalls.

---

## Principles applied

TDD for the Python route; screenshot verification for JS (per design doc —
no new tooling); exact paths + commands above; commit after every task;
DRY (one `_send_file`, one CONFIG); YAGNI (no knobs UI, no bloom chain,
no mic input).