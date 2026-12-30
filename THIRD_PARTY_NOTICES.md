# Third-party notices and licensing gate

The first-party MIT license in `LICENSE` does not relicense dependencies. The exact dependency set is pinned in `package-lock.json`. Read `docs/dependency-licenses.json` for the installed package names, versions, declared licenses and evidence paths. Package declarations alone are not legal provenance verification.

Known direct upstream licenses: React and React DOM (MIT), Three.js (MIT), React Three Fiber and Drei (MIT), Lucide React (ISC plus Feather-derived MIT icons), Tailwind CSS (MIT), Vite (MIT), TypeScript (Apache-2.0), Playwright (Apache-2.0). Their original notices remain applicable; copies of installed package notice files are retained in `docs/dependency-notices/` where present. There are no bundled externally sourced images, audio, weights or HDRIs in the source tree. Google Fonts network loading was removed. The hosted Flow SDK/runtime is not redistributed.

The source originated in a private Google Flow project. Confirm the named contributor rights, AI-assisted source provenance and Google Flow terms before public distribution. This candidate does not grant third-party redistribution rights that the maintainer does not hold. No public release or license-rights attestation is implied.

## Transitive findings
- `webgl-constants@1.1.1` omits license metadata, but the installed LICENSE explicitly identifies MIT and its named copyright holder; the original notice is retained.
- LightningCSS build tooling uses MPL-2.0 (file-level copyleft); the tool binaries/source are not included in this archive. Respect its separate license if redistributing the tool.
- Graceful-fs build dependency declares BlueOak-1.0.0; the installed notice is retained.
- The lockfile contains platform-specific optional packages not installed on the Linux verification host; their declared licenses are indexed, and exact platform archive notice verification remains pending if redistributing those binaries.
