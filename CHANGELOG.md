# Changelog

## 0.1.0 — unpublished standalone candidate
- Imported the verified private Flow VoxelLab source into an independent browser build.
- Added real localStorage persistence and standard file downloads; removed Flow cloud-gallery integration and Google Fonts network fetch.
- Hardened persisted settings, snapshots and custom architecture validation.
- Replaced initial fake 60 FPS with an unavailable state until measured, and provided a WebGL-unavailable diagnostic; no physical VRAM claims.
- Fixed palette headers for all 256 Uint8 symbols; fixed missing negative-boundary quads in Surface Nets and Dual Contouring.
- Added a lockfile, MIT first-party license text, tests, CI and release gates.
