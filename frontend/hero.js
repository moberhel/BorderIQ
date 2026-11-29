// BorderIQ landing hero: a rotatable glass cuboid that refracts the "Recover / Lost / Deals" headline with
// chromatic dispersion. Three.js r169 is bundled in vendor/three because the backend's Content-Security-Policy
// only allows scripts from this server. For the same reason (connect-src 'self') the remote cube model cannot be
// fetched, so the cube is the specified fallback: RoundedBoxGeometry(1, 1, 1, 8, 0.12).
import * as THREE from './vendor/three/three.module.min.js';
import { RoundedBoxGeometry } from './vendor/three/RoundedBoxGeometry.js';

const hero = document.getElementById('hero');
const canvas = document.getElementById('scene');
const loader = document.getElementById('loader');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const LINES = ['Recover', 'Lost', 'Deals'];

// ------------------------------------------------------------------ renderer (falls back to plain text without WebGL)
let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
} catch (error) {
  hero.classList.add('no-webgl');
  loader.classList.add('done');
}

if (renderer) {
  renderer.setClearColor(0x000000, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);

  // ---------------------------------------------------------------- 4a. headline drawn into a texture
  const textCanvas = document.createElement('canvas');
  const ctx = textCanvas.getContext('2d');
  const textTexture = new THREE.CanvasTexture(textCanvas);
  textTexture.colorSpace = THREE.SRGBColorSpace;
  textTexture.minFilter = THREE.LinearFilter;
  textTexture.magFilter = THREE.LinearFilter;
  textTexture.generateMipmaps = false;

  const bgScene = new THREE.Scene();
  const background = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { uTex: { value: textTexture } },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uTex;
      varying vec2 vUv;
      void main() {
        gl_FragColor = texture2D(uTex, vUv);
        #include <colorspace_fragment>
      }`,
    depthTest: false,
    depthWrite: false,
  }));
  background.frustumCulled = false;
  bgScene.add(background);

  function drawHeadline(W, H, dpr) {
    textCanvas.width = Math.round(W * dpr);
    textCanvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    const mobile = W < 768 || W / H < 1;
    let fs = Math.min(H * 0.21, W * (mobile ? 0.21 : 0.118));
    ctx.font = `800 ${fs}px Poppins, sans-serif`;
    const maxWidth = W * (mobile ? 0.9 : 0.5);
    const widest = Math.max(...LINES.map((line) => ctx.measureText(line).width));
    if (widest > maxWidth) {
      fs *= maxWidth / widest;
      ctx.font = `800 ${fs}px Poppins, sans-serif`;
    }
    ctx.fillStyle = '#e9e9e9';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const cx = W * (mobile ? 0.5 : 0.505);
    const cy = H * (mobile ? 0.45 : 0.468);
    const gap = fs * 1.07;
    const cap = fs * 0.7;
    LINES.forEach((line, i) => ctx.fillText(line, cx, cy + cap / 2 + (i - 1) * gap));
    textTexture.needsUpdate = true;
  }

  // ---------------------------------------------------------------- 4d. glass: screen-space refraction, 6-band dispersion
  const glassVertex = /* glsl */`
    varying vec3 vNormal;
    varying vec3 vEye;
    void main() {
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vec4 mvPos = viewMatrix * worldPos;
      gl_Position = projectionMatrix * mvPos;
      vNormal = normalize(normalMatrix * normal);
      vEye = normalize(mvPos.xyz);
    }`;

  const glassFragment = /* glsl */`
    uniform sampler2D uTexture;
    uniform vec2 uResolution;
    uniform float uIorR, uIorY, uIorG, uIorC, uIorB, uIorP;
    uniform float uRefractPower, uChromatic, uSaturation, uShininess, uDiffuseness, uFresnelPower, uBackside;
    uniform vec3 uLight;
    varying vec3 vNormal;
    varying vec3 vEye;
    #define LOOP 16

    vec3 saturateColor(vec3 rgb, float adjustment) {
      const vec3 W = vec3(0.2125, 0.7154, 0.0721);
      return mix(vec3(dot(rgb, W)), rgb, adjustment);
    }

    float specular(vec3 light, float shininess, float diffuseness, vec3 n, vec3 eye) {
      vec3 lightVector = normalize(-light);
      vec3 halfVector = normalize(-eye + lightVector);
      return pow(max(dot(n, halfVector), 0.0), shininess) + max(0.0, dot(n, lightVector)) * diffuseness;
    }

    void main() {
      vec2 uv = gl_FragCoord.xy / uResolution;
      vec3 n = normalize(vNormal);
      if (uBackside > 0.5) n = -n;   // not gl_FrontFacing: three.js flips the winding for BackSide
      vec3 eye = normalize(vEye);

      vec3 refR = refract(eye, n, 1.0 / uIorR);
      vec3 refY = refract(eye, n, 1.0 / uIorY);
      vec3 refG = refract(eye, n, 1.0 / uIorG);
      vec3 refC = refract(eye, n, 1.0 / uIorC);
      vec3 refB = refract(eye, n, 1.0 / uIorB);
      vec3 refP = refract(eye, n, 1.0 / uIorP);

      vec3 color = vec3(0.0);
      for (int i = 0; i < LOOP; i++) {
        float slide = float(i) / float(LOOP) * 0.045;
        vec4 tR = texture2D(uTexture, uv + refR.xy * (uRefractPower + slide * 1.0) * uChromatic);
        vec4 tY = texture2D(uTexture, uv + refY.xy * (uRefractPower + slide * 1.0) * uChromatic);
        vec4 tG = texture2D(uTexture, uv + refG.xy * (uRefractPower + slide * 2.0) * uChromatic);
        vec4 tC = texture2D(uTexture, uv + refC.xy * (uRefractPower + slide * 2.5) * uChromatic);
        vec4 tB = texture2D(uTexture, uv + refB.xy * (uRefractPower + slide * 3.0) * uChromatic);
        vec4 tP = texture2D(uTexture, uv + refP.xy * (uRefractPower + slide * 1.0) * uChromatic);
        float r = tR.x * 0.5;
        float y = (tY.x * 2.0 + tY.y * 2.0 - tY.z) / 6.0;
        float g = tG.y * 0.5;
        float c = (tC.y * 2.0 + tC.z * 2.0 - tC.x) / 6.0;
        float b = tB.z * 0.5;
        float p = (tP.z * 2.0 + tP.x * 2.0 - tP.y) / 6.0;
        float R = r + (2.0 * p + 2.0 * y - c) / 3.0;
        float G = g + (2.0 * y + 2.0 * c - p) / 3.0;
        float B = b + (2.0 * c + 2.0 * p - y) / 3.0;
        color += vec3(R, G, B);
      }
      color /= float(LOOP);
      color = saturateColor(color, uSaturation);

      float spec = specular(uLight, uShininess, uDiffuseness, n, eye)
                 + 0.6 * specular(vec3(1.0, 1.0, -1.0), uShininess * 0.6, uDiffuseness * 0.5, n, eye);
      color += spec * (uBackside > 0.5 ? 0.35 : 1.0);

      float f = pow(1.0 + dot(eye, n), uFresnelPower);
      color = mix(color, vec3(1.0), f * (uBackside > 0.5 ? 0.25 : 0.55));
      color += vec3(0.004, 0.005, 0.007);
      gl_FragColor = vec4(color, 1.0);
      #include <colorspace_fragment>
    }`;

  const glassUniforms = (backside) => ({
    uTexture: { value: null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uIorR: { value: 1.15 }, uIorY: { value: 1.16 }, uIorG: { value: 1.18 },
    uIorC: { value: 1.22 }, uIorB: { value: 1.22 }, uIorP: { value: 1.22 },
    uRefractPower: { value: backside ? 0.22 : 0.30 },
    uChromatic: { value: 0.5 },
    uSaturation: { value: 1.08 },
    uShininess: { value: 90 },
    uDiffuseness: { value: 0.02 },
    uFresnelPower: { value: 5.0 },
    uLight: { value: new THREE.Vector3(-1, 1, 1) },
    uBackside: { value: backside ? 1 : 0 },
  });
  const frontMat = new THREE.ShaderMaterial({ uniforms: glassUniforms(false), vertexShader: glassVertex, fragmentShader: glassFragment, side: THREE.FrontSide });
  const backMat = new THREE.ShaderMaterial({ uniforms: glassUniforms(true), vertexShader: glassVertex, fragmentShader: glassFragment, side: THREE.BackSide });

  // ---------------------------------------------------------------- 4e. render targets
  const rtBack = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const rtFront = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  backMat.uniforms.uTexture.value = rtBack.texture;
  frontMat.uniforms.uTexture.value = rtFront.texture;

  // ---------------------------------------------------------------- 4b. the cube: scene → pivot → spinner → mesh
  function normalized(geometry) {
    geometry.computeBoundingBox();
    const box = geometry.boundingBox, center = new THREE.Vector3(), size = new THREE.Vector3();
    box.getCenter(center); box.getSize(size);
    geometry.translate(-center.x, -center.y, -center.z);
    geometry.scale(1 / Math.max(size.x, size.y, size.z), 1 / Math.max(size.x, size.y, size.z), 1 / Math.max(size.x, size.y, size.z));
    return geometry;
  }
  const scene = new THREE.Scene();
  const pivot = new THREE.Group();
  const spinner = new THREE.Group();
  const cube = new THREE.Mesh(normalized(new RoundedBoxGeometry(1, 1, 1, 8, 0.12)), frontMat);
  spinner.add(cube);
  pivot.add(spinner);
  scene.add(pivot);
  spinner.rotation.set(-0.42, 0.62, 0.18);

  // ---------------------------------------------------------------- 4c. layout
  const bufferSize = new THREE.Vector2();
  function layout() {
    const W = hero.clientWidth, H = hero.clientHeight;
    if (!W || !H) return;   // hidden: nothing to size
    const dpr = Math.min(window.devicePixelRatio, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    renderer.getDrawingBufferSize(bufferSize);
    rtBack.setSize(bufferSize.x, bufferSize.y);
    rtFront.setSize(bufferSize.x, bufferSize.y);
    frontMat.uniforms.uResolution.value.copy(bufferSize);
    backMat.uniforms.uResolution.value.copy(bufferSize);
    drawHeadline(W, H, dpr);

    const mobile = W < 768 || W / H < 1;
    const visH = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z;
    const visW = visH * camera.aspect;
    const sx = mobile ? 0.5 : 0.517, sy = mobile ? 0.45 : 0.488;
    pivot.position.set((sx - 0.5) * visW, (0.5 - sy) * visH, 0);
    const px = Math.min(H * 0.44, W * (mobile ? 0.45 : 0.29));
    pivot.scale.setScalar((px / H) * visH);
  }

  function render() {
    renderer.setRenderTarget(rtBack);
    renderer.render(bgScene, camera);

    renderer.setRenderTarget(rtFront);
    renderer.render(bgScene, camera);
    renderer.autoClear = false;
    cube.material = backMat;
    renderer.render(scene, camera);
    renderer.autoClear = true;

    renderer.setRenderTarget(null);
    renderer.render(bgScene, camera);
    renderer.autoClear = false;
    renderer.clearDepth();
    cube.material = frontMat;
    renderer.render(scene, camera);
    renderer.autoClear = true;
  }

  // ---------------------------------------------------------------- 5. interaction and animation
  const AXIS_Y = new THREE.Vector3(0, 1, 0), AXIS_X = new THREE.Vector3(1, 0, 0), turn = new THREE.Quaternion();
  function rotateWorld(aroundY, aroundX) {   // world-space rotation, so a drag always turns the way the pointer moves
    if (aroundY) spinner.quaternion.premultiply(turn.setFromAxisAngle(AXIS_Y, aroundY));
    if (aroundX) spinner.quaternion.premultiply(turn.setFromAxisAngle(AXIS_X, aroundX));
  }

  let dragging = false, lastX = 0, lastY = 0, lastMove = 0;
  let velX = 0, velY = 0;              // radians per 16.67 ms frame
  let spinRemaining = 0;               // radians left of an arrow-button turn
  let driftFrom = performance.now();   // idle drift ramps in from this time (page load, or 0.6 s after a release)

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dragging = true; spinRemaining = 0; velX = velY = 0;
    lastX = e.clientX; lastY = e.clientY; lastMove = e.timeStamp;
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = (e.clientX - lastX) * 0.008, dy = (e.clientY - lastY) * 0.008;
    rotateWorld(dx, dy);
    const frames = Math.max(1, e.timeStamp - lastMove) / 16.67;
    velX = dx / frames; velY = dy / frames;
    lastX = e.clientX; lastY = e.clientY; lastMove = e.timeStamp;
  });
  const release = (e) => {
    if (!dragging) return;
    dragging = false;
    canvas.classList.remove('dragging');
    if (e.timeStamp - lastMove > 80 || reduceMotion.matches) velX = velY = 0;   // held still before letting go: no fling
    driftFrom = performance.now() + 600;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  const turnCube = (angle) => {
    velX = velY = 0;
    if (reduceMotion.matches) { rotateWorld(angle, 0); return; }
    spinRemaining += angle;
  };
  document.getElementById('prev').addEventListener('click', () => turnCube(-Math.PI / 2));
  document.getElementById('next').addEventListener('click', () => turnCube(Math.PI / 2));

  function update(dt, now) {
    if (dragging) return;
    const f = dt * 60;
    if (velX || velY) {
      rotateWorld(velX * f, velY * f);
      const damping = Math.pow(0.94, f);
      velX *= damping; velY *= damping;
      if (Math.abs(velX) + Math.abs(velY) < 1e-5) velX = velY = 0;
    }
    if (spinRemaining) {
      let step = spinRemaining * Math.min(1, 0.09 * f);
      if (Math.abs(spinRemaining - step) < 0.0005) step = spinRemaining;
      rotateWorld(step, 0);
      spinRemaining -= step;
    }
    if (!reduceMotion.matches) {
      const blend = Math.min(1, Math.max(0, (now - driftFrom) / 1000));
      if (blend > 0) rotateWorld(0.0035 * f * blend, 0.0012 * f * blend);
    }
  }

  // The loop only runs while the hero is on screen, so the workspace never pays for the shader.
  let raf = 0, last = 0;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    update(dt, now);
    render();
  }
  let ready = false;
  function start() {
    if (!ready || raf || hero.hidden) return;
    layout();
    last = performance.now();
    raf = requestAnimationFrame(frame);
    hero.dataset.state = 'running';
  }
  function stop() {
    cancelAnimationFrame(raf);
    raf = 0;
    hero.dataset.state = 'paused';
  }
  new MutationObserver(() => (hero.hidden ? stop() : start())).observe(hero, { attributes: true, attributeFilter: ['hidden'] });
  window.addEventListener('resize', () => { if (!hero.hidden) layout(); });
  document.fonts.addEventListener('loadingdone', () => { if (!hero.hidden) layout(); });

  // Wait for Poppins before the first draw (at most 2.5 s), then start.
  Promise.race([
    Promise.all([document.fonts.load('800 100px Poppins'), document.fonts.ready]),
    new Promise((resolve) => setTimeout(resolve, 2500)),
  ]).then(() => {
    ready = true;
    loader.classList.add('done');
    start();
  });
}

// ------------------------------------------------------------------ dots and the live count (work with or without WebGL)
const dots = [...hero.querySelectorAll('.dot')];
dots.forEach((dot) => dot.addEventListener('click', () => {
  dots.forEach((d) => { d.classList.toggle('active', d === dot); d.setAttribute('aria-pressed', String(d === dot)); });
}));

// The outlined number is the real count of opportunities ready for review, refreshed each time the hero is shown.
const countEl = hero.querySelector('.count');
const countLabel = document.getElementById('hero-count-label');
async function refreshCount() {
  if (typeof api === 'undefined' || hero.hidden) return;   // api.js defines the shared client
  try {
    const n = Number((await api.dashboard()).review_ready) || 0;
    countEl.textContent = String(n).padStart(2, '0');
    countLabel.textContent = `${n} ${n === 1 ? 'opportunity' : 'opportunities'} ready for review`;
  } catch { /* no token yet, or the server is down: keep the last value */ }
}
new MutationObserver(() => { if (!hero.hidden) refreshCount(); }).observe(hero, { attributes: true, attributeFilter: ['hidden'] });
refreshCount();
