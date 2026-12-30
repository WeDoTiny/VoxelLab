# VoxelLab

> **Unpublished standalone research release candidate (0.1.0).**
> VoxelLab is an experimental browser laboratory for voxel data structures, codecs,
> meshing and numerical comparisons. It is not a production game engine and is not
> a certification of scientific novelty or physical accuracy.

## Features
- Seeded alpine terrain, caves, island archipelagos and architectural volumes; editable
  grids (16³–48³), level-of-detail selection and visual overlays.
- Seven storage structures and seven lossless Uint8 codecs, with 8-bit round-trip verification.
- Naive, culled and greedy meshing, GPU instancing, Surface Nets and Dual Contouring.
- Experimental gravity/liquid/erosion/collapse modes, streaming models, custom architecture
  experiments, DDA queries and benchmark snapshots.
- Local JSON, CSV, Markdown and PNG downloads (PNG requires working 3D rendering).

## Installation

Use Node.js 24 and npm 11. No Google Flow account, credentials, API key, paid service,
remote model or separate graphics installation is required. WebGL 2 is required for
the interactive 3D viewport; CPU-based experiments remain accessible without it.

```sh
npm ci
npm run dev
```

Open the local address displayed by Vite (normally http://127.0.0.1:5173).
The application defaults to a loopback-only server. For production verification:

```sh
npm run typecheck
npm test
npm run build
npm run preview
```

The test runner uses Node's built-in TypeScript stripping and resolves local extensionless
imports without modifying the source. It runs CPU tests rather than browser/GPU tests.

Optional browser smoke tests use Playwright Core and an installed Chromium binary:
```sh
# Set CHROMIUM_PATH to an installed supported Chromium executable, or
# install a Playwright Chromium headless shell using its official CLI:
npx playwright-core install chromium --only-shell
npm run build
npm run test:browser
```

The browser test deliberately disables WebGL to verify the fallback, a downloadable
benchmark and localPersistence; it does not verify physical GPU speed.

## Scientific boundaries
- The canonical voxel data uses a Uint8Array. All round-trip claims refer to **actual
  8-bit symbols**, even when a 16/32-bit storage estimate is selected. Nominal 16/32-bit
  bytes are calculated projections, not encoded wider values.
- Measured CPU timings depend on environment. Triangle count and byteLength of
  generated arrays are direct observations; GPU buffer layout sizes are calculated,
  not measured physical VRAM residency. Streaming I/O is modeled, not hardware throughput.
- World-size extrapolations are projections. Lossless roundtrips and closed meshes in
  the test cases are not a blanket correctness guarantee.
- This package fixes the earlier 256-symbol palette overflow and negative-boundary
  mesh stitching, with actual regression fixtures. Arbitrary topology and physical
  accuracy beyond those cases remain open.

## Screenshots and checks

See `docs/RELEASE-AUDIT.md` for current validation status, including what was
not verified; `docs/core-results.json` contains the executed numerical tests.
Visual evidence, when available, is an actual screenshot of the running candidate,
not a mockup. Physical RTX 4080 performance is not established by this package.

## Local data and Flow compatibility
Settings and snapshots are saved in namespaced browser localStorage, with validation
on load. Data is retained in the browser's profile and origin until cleared. A failed
storage operation falls back to in-memory state. The Google Flow platform/gallery
is **not** bundled. PNG export replaces gallery saving; JSON, CSV and Markdown
use browser-native downloads. The browser does not guarantee completion to the app.

## License and publication
The MIT license in `LICENSE` applies only to first-party contributions whose
rights are confirmed. See `THIRD_PARTY_NOTICES.md` for independent dependencies,
license evidence and unresolved Flow/AI-source provenance. Do not publicly publish
until the maintainer has cleared the remaining rights and release gates.

See `CONTRIBUTING.md`, `SECURITY.md` and `.github/workflows/ci.yml`.
No repository or deployment was created by this preparation.

## Windows verification (2026-12-30)

- Clean installation and production build passed.
- 396/396 CPU checks passed on Windows.
- Interactive WebGL rendering, camera movement and PNG export confirmed.
- Approximately 120 FPS reported during camera movement; not a controlled benchmark.

![Architecture](docs/screenshots/architecture.png)
![Alpine terrain](docs/screenshots/alpine.png)
![Wireframe](docs/screenshots/wireframe.png)
