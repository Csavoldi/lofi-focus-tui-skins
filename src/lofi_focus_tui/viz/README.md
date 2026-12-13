# viz — Mesh Grid visualizer assets

Served by the lofi-serve daemon at `/viz` (see `serve.py::_send_file` — the
asset whitelist there must list every file the module graph needs).

## Vendored dependency

**three.js 0.187.0** — the ESM build is split across two files; both are
required (`three.module.js` imports `three.core.js`, and a 404 there silently
kills the whole module graph — the page renders blank with no console error):

| File | Size | SHA-256 |
|---|---|---|
| `three.module.js` | 658,900 B | `104f56145899722094556490d787aae0617cc2fc3382f31df02d724ea1aee341` |
| `three.core.js` | 1,474,799 B | `613e370f76638fdef83926642bf256dc9615684922de1ce1f63a8583e5d78578` |

- Source: `https://unpkg.com/three@0.187.0/build/<file>`
- License: MIT (copyright notice retained in file headers)

Self-hosted on purpose: the visualizer runs on a LAN box with no internet
dependency, and pinning the build keeps renders reproducible.

To upgrade: re-download both files from the same unpkg path for a new version,
update this README (sizes + sha256), extend the `_VIZ_TYPES` whitelist in
`serve.py` if the file set changed, and re-run the headless screenshot check
(see `docs/superpowers/plans/2026-12-13-mesh-grid-visualizer.md`, Task 7).

No addons are used (no EffectComposer/bloom — glow is done with additive
point sprites in `app.js`), so only the core build is vendored.