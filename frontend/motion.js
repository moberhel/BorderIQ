// BorderIQ motion. Springs everywhere, a tiny overshoot at most; content swaps with a short blur.
// Plain JS, no dependencies. Everything respects prefers-reduced-motion.

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------------------------------------------------------------- springs
// Closed-form step response of a damped spring (0 → 1). Used to build CSS linear() easings.
function springStep(t, w, z) {
  if (t <= 0) return 0;
  if (z >= 1) return 1 - Math.exp(-w * t) * (1 + w * t);
  const wd = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
}

/** A spring as a WAAPI timing: { duration, easing: "linear(…)" }. */
const easingCache = new Map();
function springTiming(w = 22, z = 0.86) {
  const key = `${w}|${z}`;
  if (!easingCache.has(key)) {
    const dur = Math.min(1.2, 7 / (Math.min(z, 1) * w));     // until it is within ~0.1 %
    const pts = Array.from({ length: 41 }, (_, i) => springStep((i / 40) * dur, w, z).toFixed(4));
    pts[40] = "1";
    easingCache.set(key, { duration: Math.round(dur * 1000), easing: `linear(${pts.join(",")})` });
  }
  return easingCache.get(key);
}

/** Animate with a spring easing. Respects reduced motion (jumps to the end). */
function springAnimate(el, keyframes, { w = 22, z = 0.86, delay = 0, fill = "none" } = {}) {
  if (!el) return null;
  const t = springTiming(w, z);
  return el.animate(keyframes, { duration: reducedMotion ? 1 : t.duration, easing: t.easing, delay: reducedMotion ? 0 : delay, fill });
}

/** Interactive spring: keeps position + velocity so a new target mid-flight stays continuous. */
const liveSprings = new Set();
let rafId = 0;
class Spring {
  constructor(value, { w = 22, z = 0.86, onChange } = {}) {
    this.x = value; this.v = 0; this.target = value; this.w = w; this.z = z; this.onChange = onChange;
  }
  set(target, opts = {}) {
    this.target = target;
    if (opts.w) this.w = opts.w;
    if (opts.z) this.z = opts.z;
    if (reducedMotion || opts.jump) { this.x = target; this.v = 0; this.onChange?.(this.x); return this; }
    liveSprings.add(this);
    if (!rafId) { let last = performance.now(); rafId = requestAnimationFrame(function tick(now) {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      for (const s of liveSprings) s.step(dt);
      rafId = liveSprings.size ? requestAnimationFrame(tick) : 0;
    }); }
    return this;
  }
  step(dt) {
    const n = 4, h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = -this.w * this.w * (this.x - this.target) - 2 * this.z * this.w * this.v;
      this.v += a * h; this.x += this.v * h;
    }
    if (Math.abs(this.x - this.target) < 0.01 && Math.abs(this.v) < 0.01) { this.x = this.target; this.v = 0; liveSprings.delete(this); }
    this.onChange?.(this.x);
  }
}

// ---------------------------------------------------------------- content swaps
/** Enter: a short blur + lift. Stagger children with `stagger` ms. */
function enter(el, { y = 8, blur = 6, delay = 0, w = 20, z = 0.9 } = {}) {
  return springAnimate(el, [
    { opacity: 0, transform: `translateY(${y}px)`, filter: `blur(${blur}px)` },
    { opacity: 1, transform: "none", filter: "blur(0)" },
  ], { w, z, delay, fill: "backwards" });
}
function enterAll(nodes, { stagger = 35, max = 12, ...o } = {}) {
  [...nodes].forEach((n, i) => enter(n, { ...o, delay: (o.delay || 0) + Math.min(i, max) * stagger }));
}
/** Exit quickly, then resolve (so the next content never overlaps the old). */
function exit(el, { ms = 110, blur = 5 } = {}) {
  if (!el || reducedMotion) return Promise.resolve();
  return el.animate([{ opacity: 1, filter: "blur(0)" }, { opacity: 0, filter: `blur(${blur}px)` }],
    { duration: ms, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" }).finished.catch(() => {});
}
/** Replace an element's content with a blur swap. */
async function swapContent(el, html, after) {
  if (el.dataset.filled) await exit(el, { ms: 90 });
  el.innerHTML = html; el.dataset.filled = "1";
  el.getAnimations().forEach((a) => a.cancel());
  after?.();
  enter(el, { y: 4, blur: 5 });
}

/** Count a number up/down on a spring, formatted. */
const counters = new WeakMap();
function countTo(el, to, format = (n) => Math.round(n).toLocaleString("en-US")) {
  const from = counters.get(el)?.x ?? 0;
  const s = new Spring(from, { w: 11, z: 1, onChange: (x) => (el.textContent = format(x)) });
  counters.set(el, s);
  el.textContent = format(from);
  s.set(to);
}

// ---------------------------------------------------------------- liquid indicator
// Two edges on two springs: the leading edge is stiffer, so the indicator stretches ahead
// of itself and then catches up.
function liquidIndicator(container, { axis = "x", fast = 30, slow = 15, inset = 0 } = {}) {
  const ind = document.createElement("span");
  ind.className = "liquid-ind";
  container.prepend(ind);
  const [A, B] = axis === "x" ? ["left", "width"] : ["top", "height"];
  let a, b;
  const draw = () => { ind.style[A] = a.x + "px"; ind.style[B] = Math.max(0, b.x - a.x) + "px"; };
  a = new Spring(0, { onChange: draw }); b = new Spring(0, { onChange: draw });
  let shown = false;
  return {
    el: ind,
    moveTo(target, { jump = false } = {}) {
      if (!target) { ind.style.opacity = 0; shown = false; return; }
      const start = (axis === "x" ? target.offsetLeft : target.offsetTop) + inset;
      const size = (axis === "x" ? target.offsetWidth : target.offsetHeight) - inset * 2;
      const forward = start > a.target;
      const j = jump || !shown;
      a.set(start, { w: forward ? slow : fast, jump: j });
      b.set(start + size, { w: forward ? fast : slow, jump: j });
      if (!shown) { ind.style.opacity = 1; shown = true; draw(); }
    },
  };
}

// ---------------------------------------------------------------- button → loader → check
const ICON_CHECK = `<svg viewBox="0 0 24 24" width="18" height="18"><path class="m-check" d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" pathLength="1"/></svg>`;
const ICON_SPIN = `<svg viewBox="0 0 24 24" width="18" height="18" class="m-spin"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" pathLength="1" stroke-dasharray=".28 1"/></svg>`;
const ICON_X = `<svg viewBox="0 0 24 24" width="18" height="18"><path class="m-check" d="M7 7l10 10M17 7L7 17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" pathLength="1"/></svg>`;

/** Morph a button into a loader while fn runs, then a check (or ✕), then back. Returns fn's result. */
async function morphButton(btn, fn) {
  btn = btn?.closest?.("button") || btn;
  if (!btn || reducedMotion || btn.dataset.morphing) {
    if (!btn) return fn();
    const label = btn.textContent; btn.disabled = true; btn.textContent = "Working…";
    try { return await fn(); } finally { btn.disabled = false; btn.textContent = label; }
  }
  const html = btn.innerHTML;
  const W = btn.offsetWidth, H = btn.offsetHeight;
  btn.dataset.morphing = "1"; btn.disabled = true;
  btn.style.width = W + "px"; btn.style.height = H + "px";
  btn.classList.add("m-busy");
  btn.innerHTML = `<span class="m-label">${html}</span><span class="m-icon">${ICON_SPIN}</span>`;
  const label = btn.querySelector(".m-label"), icon = btn.querySelector(".m-icon");
  const width = new Spring(W, { w: 24, z: 0.88, onChange: (x) => (btn.style.width = x + "px") });

  exit(label, { ms: 90 });
  width.set(H);
  enter(icon, { y: 0, blur: 4, delay: 70 });

  const started = performance.now();
  let result, error;
  try { result = await fn(); } catch (e) { error = e; }
  const wait = 380 - (performance.now() - started);       // let the loader read, even for fast calls
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));

  if (btn.isConnected) {
    await exit(icon, { ms: 80 });
    icon.innerHTML = error ? ICON_X : ICON_CHECK;
    icon.getAnimations().forEach((a) => a.cancel());
    btn.classList.add(error ? "m-error" : "m-done");
    enter(icon, { y: 0, blur: 3 });
    springAnimate(icon.querySelector(".m-check"), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { w: 16, z: 1, fill: "both" });
    springAnimate(btn, [{ transform: "scale(1)" }, { transform: "scale(1.06)" }, { transform: "scale(1)" }], { w: 18, z: 0.9 });
    await new Promise((r) => setTimeout(r, error ? 700 : 620));
    await exit(icon, { ms: 90 });
    btn.classList.remove("m-done", "m-error");
    width.set(W);
    label.getAnimations().forEach((a) => a.cancel());
    enter(label, { y: 0, blur: 4, delay: 90 });
    await new Promise((r) => setTimeout(r, springTiming(24, 0.88).duration));
    width.onChange = null; liveSprings.delete(width);      // stop writing before handing layout back
    btn.innerHTML = html; btn.style.width = ""; btn.style.height = ""; btn.classList.remove("m-busy");
  }
  btn.disabled = false; delete btn.dataset.morphing;
  if (error) throw error;
  return result;
}

// ---------------------------------------------------------------- toast (one pill that morphs)
function makeToaster(el) {
  el.innerHTML = `<span class="t-icon"></span><span class="t-text"></span>`;
  const icon = el.querySelector(".t-icon"), text = el.querySelector(".t-text");
  let timer = 0, visible = false;
  return async function show(msg, kind = "") {
    clearTimeout(timer);
    const iconHtml = kind === "error" ? ICON_X : kind === "ok" ? ICON_CHECK : "";
    if (!visible) {
      el.hidden = false; visible = true;
      el.className = `toast ${kind}`; text.textContent = msg; icon.innerHTML = iconHtml; icon.hidden = !iconHtml;
      el.getAnimations().forEach((a) => a.cancel());
      springAnimate(el, [
        { opacity: 0, transform: "translateY(18px) scale(.96)", filter: "blur(6px)" },
        { opacity: 1, transform: "none", filter: "blur(0)" },
      ], { w: 20, z: 0.86 });
    } else {
      // already showing: morph width, blur-swap the text
      const from = el.offsetWidth;
      await exit(text, { ms: 80 });
      el.className = `toast ${kind}`; text.textContent = msg; icon.innerHTML = iconHtml; icon.hidden = !iconHtml;
      text.getAnimations().forEach((a) => a.cancel());
      const to = el.offsetWidth;
      springAnimate(el, [{ width: from + "px" }, { width: to + "px" }], { w: 22, z: 0.88 });
      enter(text, { y: 0, blur: 4 });
    }
    const path = icon.querySelector(".m-check");
    if (path) springAnimate(path, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { w: 16, z: 1, fill: "both" });
    timer = setTimeout(async () => {
      await springAnimate(el, [
        { opacity: 1, transform: "none", filter: "blur(0)" },
        { opacity: 0, transform: "translateY(10px) scale(.97)", filter: "blur(5px)" },
      ], { w: 24, z: 1, fill: "forwards" }).finished.catch(() => {});
      el.hidden = true; visible = false;
    }, 4500);
  };
}

// ---------------------------------------------------------------- rubber-band slider
/** Upgrade an <input type=range> into a slider that stretches when dragged past its ends. */
function rubberSlider(input) {
  const min = +input.min, max = +input.max, step = +input.step || 0.01;
  const wrap = document.createElement("div");
  wrap.className = "rslider"; wrap.tabIndex = 0; wrap.setAttribute("role", "slider");
  const lbl = input.closest("label")?.childNodes[0]?.textContent?.trim();
  wrap.setAttribute("aria-label", input.getAttribute("aria-label") || lbl || "Value");
  wrap.setAttribute("aria-valuemin", min); wrap.setAttribute("aria-valuemax", max);
  wrap.innerHTML = `<div class="rs-track"><div class="rs-fill"></div></div><div class="rs-knob"></div>`;
  input.after(wrap); input.hidden = true;
  const track = wrap.querySelector(".rs-track"), fill = wrap.querySelector(".rs-fill"), knob = wrap.querySelector(".rs-knob");
  const rubber = (o) => 28 * (1 - 1 / (1 + (o * 0.7) / 28));
  let k = 0, stretchL = 0, stretchR = 0, grab = 0;
  const draw = () => {
    track.style.left = -stretchL + "px"; track.style.right = -stretchR + "px";
    const W = wrap.clientWidth;
    const x = stretchR ? W + stretchR : stretchL ? -stretchL : k * W;
    fill.style.width = (x + stretchL) + "px";
    knob.style.transform = `translate(${x}px, -50%) translateX(-50%) scale(${1 + 0.25 * grab})`;
  };
  const sL = new Spring(0, { w: 18, z: 0.8, onChange: (v) => { stretchL = v; draw(); } });
  const sR = new Spring(0, { w: 18, z: 0.8, onChange: (v) => { stretchR = v; draw(); } });
  const sG = new Spring(0, { w: 30, z: 0.9, onChange: (v) => { grab = v; draw(); } });
  const sK = new Spring(0, { w: 26, z: 0.92, onChange: (v) => { k = v; draw(); } });
  const setValue = (v, emit = true) => {
    v = Math.round(Math.min(max, Math.max(min, v)) / step) * step;
    input.value = v.toFixed(2); wrap.setAttribute("aria-valuenow", input.value);
    if (emit) input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const sync = (jump = true) => sK.set((+input.value - min) / (max - min), { jump });
  let dragging = false;
  const fromPointer = (e) => {
    const r = wrap.getBoundingClientRect();
    const px = e.clientX - r.left;
    const raw = px / r.width;
    sK.set(Math.min(1, Math.max(0, raw)), { jump: true });                 // direct manipulation
    sL.set(px < 0 ? rubber(-px) : 0, { jump: true });
    sR.set(px > r.width ? rubber(px - r.width) : 0, { jump: true });
    setValue(min + Math.min(1, Math.max(0, raw)) * (max - min));
  };
  wrap.addEventListener("pointerdown", (e) => {
    dragging = true; wrap.setPointerCapture(e.pointerId); sG.set(1); fromPointer(e);
  });
  wrap.addEventListener("pointermove", (e) => dragging && fromPointer(e));
  const release = () => { if (!dragging) return; dragging = false; sG.set(0); sL.set(0); sR.set(0); };  // spring back from wherever it was
  wrap.addEventListener("pointerup", release);
  wrap.addEventListener("pointercancel", release);
  wrap.addEventListener("keydown", (e) => {
    const d = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step }[e.key];
    if (!d) return;
    e.preventDefault(); setValue(+input.value + d); sync(false);
  });
  input.addEventListener("sync", () => sync(true));
  new ResizeObserver(draw).observe(wrap);
  sync(true);
  return { sync };
}

// ---------------------------------------------------------------- ⌘K command palette
function commandPalette(getCommands) {
  const root = document.createElement("div");
  root.className = "cmdk-root"; root.hidden = true;
  root.innerHTML = `<div class="cmdk-backdrop"></div>
    <div class="cmdk" role="dialog" aria-label="Command palette">
      <div class="cmdk-input"><svg viewBox="0 0 24 24" width="18" height="18"><g fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></g></svg>
        <input placeholder="Search commands…" spellcheck="false" autocomplete="off"><kbd>esc</kbd></div>
      <div class="cmdk-list"></div>
      <div class="cmdk-empty" hidden>No matching commands</div>
    </div>`;
  document.body.appendChild(root);
  const panel = root.querySelector(".cmdk"), input = root.querySelector("input"), list = root.querySelector(".cmdk-list"), empty = root.querySelector(".cmdk-empty");
  const ind = liquidIndicator(list, { axis: "y", fast: 32, slow: 17 });
  let rows = [], sel = 0, open = false;

  const matches = (label, q) => { // ordered sub-sequence match
    let i = 0; const s = label.toLowerCase();
    for (const c of q.toLowerCase()) { i = s.indexOf(c, i); if (i < 0) return false; i++; }
    return true;
  };
  const visibleRows = () => rows.filter((r) => r.on);
  const highlight = (i, jump) => {
    const vis = visibleRows();
    sel = Math.max(0, Math.min(vis.length - 1, i));
    rows.forEach((r) => r.el.classList.toggle("active", r === vis[sel]));
    ind.moveTo(vis[sel]?.el, { jump });
  };
  // each row's height rides its own spring so filtering collapses rows smoothly
  const ROW_H = 44;
  function build() {
    list.querySelectorAll(".cmdk-row").forEach((n) => n.remove());
    rows = getCommands().map((c) => {
      const el = document.createElement("button");
      el.className = "cmdk-row ui-press ui-press--surface ui-press--on-dark"; el.type = "button";
      el.innerHTML = `<span class="cmdk-ico">${c.icon || ""}</span><span>${c.label}</span>${c.hint ? `<span class="cmdk-hint">${c.hint}</span>` : ""}<span class="cmdk-enter">↵</span>`;
      list.appendChild(el);
      const r = { ...c, el, on: true };
      r.h = new Spring(1, { w: 26, z: 0.9, onChange: (k) => {
        el.style.height = ROW_H * k + "px"; el.style.opacity = k; el.style.filter = k > 0.99 ? "" : `blur(${(1 - k) * 4}px)`;
        highlight(sel, true);
      } });
      el.style.height = ROW_H + "px";
      el.addEventListener("mousemove", () => { const i = visibleRows().indexOf(r); if (i !== sel && i >= 0) highlight(i); });
      el.addEventListener("click", () => run(r));
      return r;
    });
  }
  function filter() {
    const q = input.value.trim();
    rows.forEach((r) => { const on = !q || matches(r.label + " " + (r.keywords || ""), q); if (on !== r.on) { r.on = on; r.h.set(on ? 1 : 0); } });
    empty.hidden = visibleRows().length > 0;
    highlight(0);
  }
  async function run(r) {
    await close();
    r.run();
  }
  async function show() {
    if (open) return; open = true;
    build(); input.value = ""; root.hidden = false; sel = 0;
    requestAnimationFrame(() => highlight(0, true));
    springAnimate(root.querySelector(".cmdk-backdrop"), [{ opacity: 0 }, { opacity: 1 }], { w: 24, z: 1 });
    springAnimate(panel, [
      { opacity: 0, transform: "translateY(-8px) scale(.965)", filter: "blur(6px)" },
      { opacity: 1, transform: "none", filter: "blur(0)" },
    ], { w: 22, z: 0.88 });
    input.focus();
  }
  async function close() {
    if (!open) return; open = false;
    springAnimate(root.querySelector(".cmdk-backdrop"), [{ opacity: 1 }, { opacity: 0 }], { w: 28, z: 1, fill: "forwards" });
    await springAnimate(panel, [
      { opacity: 1, transform: "none", filter: "blur(0)" },
      { opacity: 0, transform: "translateY(6px) scale(.97)", filter: "blur(5px)" },
    ], { w: 28, z: 1, fill: "forwards" }).finished.catch(() => {});
    root.hidden = true;
    root.getAnimations({ subtree: true }).forEach((a) => a.cancel());
  }
  input.addEventListener("input", filter);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); highlight(sel + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); highlight(sel - 1); }
    else if (e.key === "Enter") { e.preventDefault(); const r = visibleRows()[sel]; if (r) run(r); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
  });
  root.querySelector(".cmdk-backdrop").addEventListener("click", close);
  addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); open ? close() : show(); }
  });
  return { show, close };
}
