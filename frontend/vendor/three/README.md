# three.js r169 (bundled)

The landing hero (`frontend/hero.js`) uses three.js. It is bundled here instead of loaded from a CDN because the
backend's Content-Security-Policy only allows scripts from this server (`script-src 'self'`).

- Source: npm package `three@0.169.0` (`https://registry.npmjs.org/three/-/three-0.169.0.tgz`), integrity verified
  against the registry (`sha512-Ed906MA3dR4TS5riErd4QBsRGPcx+HBDX...`).
- `three.module.min.js`: `build/three.module.min.js`, unchanged.
- `RoundedBoxGeometry.js`: `examples/jsm/geometries/RoundedBoxGeometry.js`; its one `from 'three'` import is rewritten
  to `from './three.module.min.js'` (no import maps under this CSP).
- License: MIT, `LICENSE.txt`.
