# viz — Mesh Grid visualizer assets

Served by the lofi-serve daemon at `/viz` (see `serve.py::_send_file`).

## Vendored dependency

- **three.js 0.187.0** (`three.module.js`) — single-file ES module build.
  - Source: https://unpkg.com/three@0.187.0/build/three.module.js
  - SHA-256: `104f56145899722094556490d787aae0617cc2fc3382f31df02d724ea1aee341`
  - License: MIT (crown copyright notice retained in file header)

Self-hosted on purpose: the visualizer runs on a LAN box with no internet
dependency, and pinning the build keeps renders reproducible.

To upgrade: re-download the same path from unpkg for a new version, update
this README (version + sha256), and re-run the headless screenshot check
(see `docs/superpowers/plans/2026-12-13-mesh-grid-visualizer.md`, Task 7).

No addons are used (no EffectComposer/bloom — glow is done with additive
point sprites in `app.js`), so only the core module is vendored.