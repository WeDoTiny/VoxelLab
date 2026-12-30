# VoxelLab standalone candidate — PASS audit
Date: 2026-12-30. Candidate: 0.1.0. Source archive: verified private Flow VoxelLab export (original 17 files), preserved without overwriting. No repository/publication was created.

## Verified
- Clean `npm ci` passed (Node v24.24.0, npm 11.21.3; 102 packages added; no ignored lifecycle scripts in this repeated run). Exact direct versions and npm registry integrity hashes in lockfile.
- `npm run typecheck` passed; `npm run build` passed. Vite build warned of a large JS chunk (~1.43 MB), not a failure. No performance guarantee.
- HTTP preview test: entry, CSS and JS served successfully (HTTP 200). See http-preview-results.json. **This is not a GUI execution test.**
- CPU correctness suite: **396/396** passes: 336 storage/codec combinations across eight seeded/fixed volumes, 21 all-256-symbol cases across three sizes, six indexed mesh-closure/finite/index checks, 15 persisted-state controls and 18 built-in validation checks. Timings are not fixed thresholds; nominal wider bit-depth options do not test wider symbols.
- Palette bug: 256 symbols formerly overflowed an 8-bit header to zero and decoded incorrectly. Encoding zero as a 256-entry sentinel (nonempty real blocks) now gives 0 Diff; all six other codecs remained correct in the same controls.
- Mesh bug: negative-axis air-to-solid boundary edges were skipped. Including zero in connectivity loops now produces the expected 12 triangles for a corner voxel and 3072 for a full 16³ solid, for Surface Nets and Dual Contouring; each undirected indexed edge has incidence 2 in these tested closed surfaces.
- Static credential/token screening covered all first-party source files (see static-screen.json); not a proof of absence.
- `npm audit` and `npm audit --omit=dev`: both returned zero known reported vulnerabilities at verification time. JSON reports included; there is no guarantee of future safety.
- GitHub repository structure contains a complete first-party MIT license text, pinned manifest/lock, dependency notices and SPDX SBOM, README, CI, security/contributing docs. Read-only CI permission; no publishing.
- Replaced platform SDK calls with browser-local state and file download functions. Removed remote font link; no first-party direct external HTTP call is present in the scanned source. The VoxelLab program contains no Flow SDK dependency.
- Previous initial 60 FPS placeholder removed. The code only sets FPS after measured frames; unavailable render state is null. GPU memory labels identify geometry buffer payload, not physical VRAM. These source-level fixes are built but not browser-runtime verified.

## Open — NO-GO for unqualified public release
1. Actual browser execution is blocked on this host: Chromium wrapper has no executable, and the official Playwright binary download returned HTTP 403. The provided fallback/download smoke test is unexecuted; no screenshot or claim of UI/GPU performance. Run tests/browser-smoke.mjs on an accessible desktop browser, followed by WebGL2/RTX 4080 validation.
2. Check reproducibility on Windows and other target OS environments; npm CI tested Linux only.
3. Validate wider actual voxel symbols, topology beyond the closed-surface fixtures, and performance on target hardware before broader scientific claims. No direct physical device VRAM or disk performance was measured.
4. Confirm maintainer rights and AI-generated source/Flow terms; MIT is first-party only. Dependency licensing requires applicable notices and obligations for any redistributed bits. All current installed notices were collected where present; optional platform packages need their own checks. No rights transfer or actual public publication.
5. The CI definition and standalone tests were executed locally, not on GitHub Actions. No CI badge or claim of successful cloud CI.
6. The requested 3D screenshot cannot be captured until actual browser runtime is validated.

## Windows follow-up (2026-12-30)

Windows npm ci, typecheck and production build passed. All 396 CPU checks passed. The owner confirmed interactive WebGL rendering, camera movement, three PNG exports and approximately 120 FPS while moving the camera. This supersedes the earlier missing Windows/UI smoke-test evidence; it is not a controlled GPU benchmark. Broader scientific and licensing gates remain unchanged.
