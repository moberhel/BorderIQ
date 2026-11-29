// BorderIQ frontend. Plain JavaScript, no build step. Four screens switched by the URL hash.

// ---------------------------------------------------------------- helpers
const $ = (sel) => document.querySelector(sel);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n, cur = "CAD") => n == null ? "unknown" : `${cur} ${new Intl.NumberFormat(undefined, {style:"currency", currency:["CAD","USD","EUR","GBP"].includes(cur) ? cur : "CAD", currencyDisplay:"narrowSymbol", maximumFractionDigits:0}).format(n)}`;
const unknown = (v) => v == null || v === "" ? `<span class="unknown">unknown</span>` : esc(v);
const sentence = (s) => { s = String(s || "").replaceAll("_", " "); return s.charAt(0).toUpperCase() + s.slice(1); };
const statusPill = (s) => `<span class="pill ${esc(s)}">${esc(sentence(s))}</span>`;
const blockerLabel = { price: "Price too high", unavailable: "Car not in stock", other: "Other reason" };
const ago = (iso) => { const s = (Date.now() - new Date(iso)) / 1000; return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : new Intl.DateTimeFormat(undefined, {dateStyle:"medium", timeStyle:"short"}).format(new Date(iso)); };

const toast = makeToaster($("#toast"));
const busyRegion = (el, on) => el.setAttribute("aria-busy", String(on));
const loading = (label) => `<p class="skeleton" role="status">${esc(label)}…</p>`;

// ---------------------------------------------------------------- pagination
// Long lists show one page at a time. Each list keeps its own page and page size across re-renders.
const PAGER = {
  opps:      { label: "Opportunities", noun: "opportunities", sizes: [10, 25, 50], anchor: "#opp-table" },
  restored:  { label: "Restored customers", noun: "customers", sizes: [5, 10, 25, 50], anchor: "#restored" },
  inventory: { label: "Inventory", noun: "vehicles", sizes: [8, 16, 32], anchor: "#inventory" },
};
const pager = Object.fromEntries(Object.entries(PAGER).map(([k, c]) => [k, { page: 1, size: c.sizes[0] }]));
const pagerRender = {};   // key → function that re-renders the list and its pager

function slicePage(key, items) {
  const st = pager[key], pages = Math.max(1, Math.ceil(items.length / st.size));
  st.page = Math.min(Math.max(1, st.page), pages);
  const from = (st.page - 1) * st.size;
  return { rows: items.slice(from, from + st.size), from, to: Math.min(from + st.size, items.length), total: items.length, page: st.page, pages };
}
function pageList(page, pages) {   // always at most 7 slots, so the pager never changes width as you page
  const all = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  if (pages <= 7) return all(1, pages);
  if (page <= 4) return [...all(1, 5), "…", pages];
  if (page >= pages - 3) return [1, "…", ...all(pages - 4, pages)];
  return [1, "…", page - 1, page, page + 1, "…", pages];
}
// The landing hero's arrow icons (same paths and stroke), used on the pager's round Previous / Next buttons.
const PAGER_ARROW = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
function pagerHtml(key, info) {
  const c = PAGER[key], st = pager[key];
  if (info.total <= c.sizes[0]) return "";   // everything fits on the smallest page
  const go = (g, label, text, off) => `<button type="button" class="pager-btn" data-go="${g}" aria-label="${label}"${off ? " disabled" : ""}${g === info.page ? ' aria-current="page"' : ""}>${text}</button>`;
  return `<nav class="pager" aria-label="${c.label} pages" data-pager="${key}">
    <p class="pager-range" role="status">Showing ${info.from + 1}–${info.to} of ${info.total} ${c.noun}</p>
    <label class="pager-size">Per page <select name="${key}_page_size" data-pager-size>${c.sizes.map((n) => `<option${n === st.size ? " selected" : ""}>${n}</option>`).join("")}</select></label>
    <div class="pager-nav">${go("prev", "Previous page", PAGER_ARROW("M19 12H5M11 6l-6 6 6 6"), info.page === 1)}${pageList(info.page, info.pages).map((n) => n === "…" ? `<span class="pager-gap" aria-hidden="true">…</span>` : go(n, `Page ${n}`, n)).join("")}<span class="pager-pos" aria-hidden="true">of ${info.pages}</span>${go("next", "Next page", PAGER_ARROW("M5 12h14M13 6l6 6-6 6"), info.page === info.pages)}</div>
  </nav>`;
}
function changePage(key, focusSel) {
  pagerRender[key]();
  const nav = document.querySelector(`.pager[data-pager="${key}"]`);
  // Keep keyboard focus on the same control, or on the current page when prev/next just ran out.
  let target = nav?.querySelector(focusSel);
  if (!target || target.disabled) target = nav?.querySelector('[aria-current="page"]');
  target?.focus({ preventScroll: true });
  // A new page starts at the top of its list: if the user was at the bottom, bring the top back.
  const top = $(PAGER[key].anchor);
  if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView({ block: "start", behavior: reducedMotion.matches ? "auto" : "smooth" });
}
document.addEventListener("click", (e) => {
  const b = e.target.closest(".pager [data-go]"); if (!b || b.disabled) return;
  const key = b.closest(".pager").dataset.pager, st = pager[key], g = b.dataset.go;
  st.page = g === "prev" ? st.page - 1 : g === "next" ? st.page + 1 : Number(g);
  changePage(key, `[data-go="${g}"]`);
});
document.addEventListener("change", (e) => {
  const sel = e.target.closest(".pager [data-pager-size]"); if (!sel) return;
  const key = sel.closest(".pager").dataset.pager;
  pager[key].size = Number(sel.value); pager[key].page = 1;
  changePage(key, "[data-pager-size]");
});

/** Run an async action: the button morphs into a loader, then a check (or ✕), then back. */
async function busy(btn, fn) {
  try { return await morphButton(btn, fn); }
  catch (e) { toast(`${e.message} Review the inputs and try the action again.`, "error"); }
}

const errorBox = (e) => `<div class="error-box" role="alert">${esc(e.message)} Check the connection and <button class="btn" type="button" data-retry>retry</button>.</div>`;

function confirmAiProcessing() {
  const dialog = $("#ai-consent-dialog");
  const form = $("#ai-consent-form");
  const cancel = $("#ai-consent-cancel");
  return new Promise((resolve) => {
    const finish = (accepted) => {
      form.removeEventListener("submit", submit);
      dialog.removeEventListener("cancel", cancelDialog);
      cancel.removeEventListener("click", cancelClick);
      if (dialog.open) dialog.close();
      resolve(accepted);
    };
    const submit = (event) => { event.preventDefault(); finish(true); };
    const cancelDialog = (event) => { event.preventDefault(); finish(false); };
    const cancelClick = () => finish(false);
    form.addEventListener("submit", submit);
    dialog.addEventListener("cancel", cancelDialog);
    cancel.addEventListener("click", cancelClick);
    dialog.showModal();
  });
}

document.addEventListener("click", (ev) => {
  const target = ev.target instanceof Element ? ev.target.closest("[data-retry], [data-clear-filter]") : null;
  if (!target) return;
  if (target.hasAttribute("data-retry")) route();
  else $("#status-seg [data-v='']").click();
});

// ---------------------------------------------------------------- router
const screens = ["overview", "import", "opportunities", "demo"];
const navInd = liquidIndicator($(".tabs"));
let currentTab = null;
const appChrome = () => [$(".skip"), $(".topbar"), $("#workspace")];
let surfaceEpoch = 0;
let surfaceAnimations = [];
async function changeSurface(toHome, animate = true) {
  const hero = $("#hero"), chrome = appChrome();
  const wasHome = !hero.hidden;
  const interrupted = surfaceAnimations.length > 0;
  const current = interrupted ? [hero, ...chrome.slice(1)].map((el) => {
    const style = getComputedStyle(el);
    return { opacity: style.opacity, transform: style.transform };
  }) : null;
  const epoch = ++surfaceEpoch;
  surfaceAnimations.forEach((animation) => animation.cancel());
  surfaceAnimations = [];
  hero.hidden = false;
  chrome.forEach((el) => (el.hidden = false));
  if ((!interrupted && wasHome === toHome) || !animate || reducedMotion.matches) {
    hero.hidden = !toHome;
    chrome.forEach((el) => (el.hidden = toHome));
    document.body.classList.remove("surface-changing");
    return;
  }
  scrollTo({ top: 0, behavior: "auto" });
  document.body.classList.add("surface-changing");
  const timing = { duration: 420, easing: "cubic-bezier(.4,0,.2,1)", fill: "both" };
  const heroFrames = toHome
    ? [{ opacity: 0, transform: "translateY(-2.5vh) scale(.985)" }, { opacity: 1, transform: "none" }]
    : [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-2.5vh) scale(.985)" }];
  const appFrames = toHome
    ? [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(18px)" }]
    : [{ opacity: 0, transform: "translateY(18px)" }, { opacity: 1, transform: "none" }];
  if (current) heroFrames[0] = current[0];
  surfaceAnimations = [hero.animate(heroFrames, timing), ...chrome.slice(1).map((el, i) => el.animate(current ? [current[i + 1], appFrames[1]] : appFrames, timing))];
  await Promise.allSettled(surfaceAnimations.map((animation) => animation.finished));
  if (epoch !== surfaceEpoch) return;
  surfaceAnimations.forEach((animation) => animation.cancel());
  surfaceAnimations = [];
  hero.hidden = !toHome;
  chrome.forEach((el) => (el.hidden = toHome));
  document.body.classList.remove("surface-changing");
}
// The landing hero is home (no hash, or #home). It hides the workspace chrome; any screen link brings it back.
async function showHome() {
  const initial = currentTab === null;
  const fromApp = currentTab !== null && currentTab !== "home";
  document.title = "BorderIQ · Recover lost deals";
  currentTab = "home";
  await changeSurface(true, !initial);
  if (fromApp) { const h = $("#hero h1"); h.tabIndex = -1; h.focus({ preventScroll: true }); }
}
async function route() {
  const hash = location.hash.slice(1);
  if (hash === "" || hash === "home") { await showHome(); return; }
  const fromHome = currentTab === "home";
  const tab = screens.includes(hash) ? hash : "overview";
  // Put the requested screen behind the outgoing hero before the reveal starts.
  if (fromHome) screens.forEach((s) => { $(`#screen-${s}`).hidden = s !== tab; });
  if (fromHome || !$("#hero").hidden) await changeSurface(false);
  if (location.hash.slice(1) !== hash) return;
  const link = document.querySelector(`.tabs a[data-tab="${tab}"]`);
  document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("active", a === link));
  document.querySelectorAll(".tabs a").forEach(a => a === link ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  navInd.moveTo(link);
  if (tab !== currentTab) {
    const prev = currentTab && $(`#screen-${currentTab}`);
    currentTab = tab;
    if (prev) await exit(prev, { ms: 110 });
    if (currentTab !== tab) return;                 // a newer navigation won
    screens.forEach((s) => { const el = $(`#screen-${s}`); el.hidden = s !== tab; el.getAnimations().forEach((a) => a.cancel()); });
    const screen = $(`#screen-${tab}`);
    const heading = screen.querySelector("h1"); document.title = heading.textContent + " · BorderIQ"; heading.tabIndex = -1; if (prev || fromHome) heading.focus();
    if (!prev) enter(screen.querySelector(".screen-head"));
    enterAll(screen.querySelectorAll(":scope > .card, :scope > .grid-2 > .card, :scope > .grid-3 > .card, :scope > .split > .card, :scope > .seg"), { delay: 40, stagger: 45 });
  }
  ({ overview: loadOverview, import: () => {}, opportunities: loadOpportunities, demo: loadDemo })[tab]();
}
window.addEventListener("hashchange", route);
addEventListener("resize", () => { navInd.moveTo($(".tabs a.active"), { jump: true }); segInd.moveTo($("#status-seg .active"), { jump: true }); });

// ---------------------------------------------------------------- 1. overview
async function loadOverview() {
  busyRegion($("#kpis"), true);
  $("#kpis").innerHTML = loading("Loading recovery metrics");
  try {
    const [d, opps] = await Promise.all([api.dashboard(), api.opportunities()]);
    $("#ai-badge").hidden = false;
    $("#ai-badge").textContent = d.ai_enabled ? "AI extraction on" : "Rule-based extraction"; $("#ai-badge").className = "badge";
    const kpis = [
      ["Restored customers", d.imported_customers, `${d.analyzed_customers} analyzed`],
      ["Ready for review", d.review_ready, `${d.dormant} dormant watches`],
      ["Open sales tasks", d.open_tasks, `${d.approved} approved`],
      ["Potential pipeline", d.potential_pipeline_cad, d.pipeline_label, (n) => money(n)],
      ["CAD per USD", d.fx_cad_per_usd, d.fx_label, (n) => n.toFixed(2)],
    ];
    const box = $("#kpis");
    const fresh = !box.querySelector(".kpi");
    if (fresh) box.innerHTML = kpis.map(([k]) => `<div class="kpi"><div class="kpi-label">${k}</div><div class="kpi-value"></div><div class="kpi-sub"></div></div>`).join("");
    kpis.forEach(([, v, sub, fmt], i) => {
      const card = box.children[i];
      card.querySelector(".kpi-sub").textContent = sub;
      countTo(card.querySelector(".kpi-value"), Number(v) || 0, fmt);   // numbers spring to their new value
    });
    $("#coverage").innerHTML = `<section class="coverage"><div><h2>Note analysis coverage</h2><p>${d.analyzed_customers} of ${d.imported_customers} restored customers analyzed</p></div><progress aria-label="Note analysis coverage" value="${d.analyzed_customers}" max="${d.imported_customers || 1}"></progress><a href="#import">Open legacy import →</a></section>`;
    if (fresh) enterAll(box.children, { stagger: 45 });

    const states = [["Review ready", d.review_ready, "ready"], ["Dormant", d.dormant, "watch"], ["Approved", d.approved, "approved"]];
    $("#recovery-breakdown").innerHTML = `<section class="card recovery-panel"><div><span class="eyebrow">Recovery outlook</span><h2>Recovery status</h2><p class="muted">${opps.length} opportunities returned by the matching service</p></div><div class="distribution" aria-label="Opportunity status breakdown">${states.map(([label,n,cls]) => `<div class="distribution-row"><span>${label}</span><meter class="${cls}" aria-label="${label}" min="0" max="${opps.length || 1}" value="${n}">${n}</meter><strong>${n}</strong></div>`).join("")}</div></section>`;
    revealChart($("#recovery-breakdown"));
    $("#activity").innerHTML = d.recent_activity.length
      ? d.recent_activity.map((a) => `<li><span class="muted small">${ago(a.at)}</span>${esc(a.message)}</li>`).join("")
      : `<li class="muted">Activity will appear as records are restored and market events are applied. <a href="#import">Restore a CRM file</a></li>`;

    const ready = opps.filter((x) => x.opportunity.status === "review_ready");
    $("#overview-ready").innerHTML = ready.length
      ? ready.map((x) => `<a class="mini-opp" href="#opportunities" data-open="${esc(x.opportunity.id)}">
          ${vehicleImg(x.vehicle, "thumb")}
          <div><strong>${esc(x.lead.name || x.lead.email)}</strong> · ${esc(x.vehicle.make)} ${esc(x.vehicle.model)}
          <div class="muted small">${esc(x.opportunity.change)}</div></div></a>`).join("")
      : `<p class="muted">No review-ready opportunities yet. Restore records and analyze their notes, then explore a market change. <a href="#import">Open legacy import</a></p>`;
    enterAll($("#overview-ready").children, { stagger: 40, delay: 120 });
    enterAll($("#activity").children, { stagger: 30, delay: 120, max: 8 });
    document.querySelectorAll("[data-open]").forEach((a) => a.addEventListener("click", () => { selectedOpp = a.dataset.open; oppReveal = true; }));
  } catch (e) {
    $("#kpis").innerHTML = errorBox(e); enter($("#kpis"));
  } finally { busyRegion($("#kpis"), false); }
}

$("#reset-btn").addEventListener("click", (ev) => {
  if (!confirm("Reset the demo? This deletes imported leads, opportunities and events.")) return;
  busy(ev.target, async () => {
    await api.reset();
    csvText = null; $("#drop").dataset.state = ""; $("#drop-status").textContent = ""; $("#preview").innerHTML = ""; $("#import-result").innerHTML = "";
    restoredLeads = []; $("#import-btn").disabled = true; $("#analyze-btn").disabled = true; setFlow("empty", "Choose a CSV or load a sample to begin.");
    toast("Demo reset to baseline", "ok");
    loadOverview();
  });
});

// ---------------------------------------------------------------- 2. import
let csvText = null, restoredLeads = [];

// Import flow: choose → restore → analyze. The next step gets the primary button, a highlighted
// panel and a hint that says what it does, so the path to Recovered opportunities is never hidden.
const FLOW_DONE = { empty: 0, loaded: 1, restored: 2, analyzing: 2, analyzed: 3 };
function setFlow(state, hint) {
  const done = FLOW_DONE[state];
  document.querySelectorAll("#import-steps li").forEach((li, i) => {
    li.toggleAttribute("data-done", i < done);
    if (i === done) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
    li.querySelector("b").textContent = i < done ? "✓" : `0${i + 1}`;
    li.querySelector(".sr-only").textContent = i < done ? " (done)" : "";
  });
  $("#import-btn").classList.toggle("primary", state === "loaded");
  $("#analyze-btn").classList.toggle("primary", state === "restored" || state === "analyzing");
  $("#next-step").dataset.next = state === "loaded" ? "restore" : state === "restored" || state === "analyzing" ? "analyze" : state === "analyzed" ? "done" : "choose";
  if (hint != null) $("#import-status").innerHTML = hint;
}

function parseCsvPreview(text) { // Preview only; backend validation is authoritative.
  const rows = []; let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length && rows.length < 8; i++) {
    const c = text[i];
    if (c === '"') { if (quoted && text[i+1] === '"') {cell += '"'; i++;} else quoted = !quoted; }
    else if (c === "," && !quoted) {row.push(cell); cell = "";}
    else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && text[i+1] === "\n") i++;
      row.push(cell); if (row.some(Boolean)) rows.push(row); row=[]; cell="";
    } else cell += c;
  }
  if (rows.length < 8 && (cell || row.length)) {row.push(cell); rows.push(row);}
  return rows;
}

function setCsv(text, name) {
  $("#file-error").textContent = "";
  $("#file").removeAttribute("aria-invalid"); $("#preview").replaceChildren(); $("#import-result").replaceChildren(); restoredLeads = []; $("#analyze-btn").disabled = true;
  $("#drop").dataset.state = text.trim() ? "loaded" : "";
  $("#drop-status").textContent = text.trim() ? `${name} loaded. Choose another CSV to replace it.` : "";
  csvText = text.trim() ? text : null; $("#import-btn").disabled = !csvText;
  if (!csvText) { setFlow("empty", "This file is empty. Choose a CSV with a header and records."); return; }
  const rows = parseCsvPreview(text);
  if (!rows.length) { $("#import-btn").disabled = true; setFlow("empty", "No records found. Choose a CSV with a header and records."); return; }

  $("#preview").innerHTML = `<details class="preview" open><summary>Preview of <strong>${esc(name)}</strong>: first ${rows.length - 1} records, not yet validated</summary>
    <div class="table-wrap"><table class="table compact"><thead><tr>${rows[0].map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
    <tbody>${rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div></details>`;
  $("#import-btn").disabled = false;
  setFlow("loaded", "Step 2 of 3. Restore records to check the file and merge duplicates.");
}

async function readFile(file) {
  try {
    if (!/\.csv$/i.test(file.name)) throw new Error("Choose a file ending in .csv. Export your CRM records as CSV and try again.");
    setCsv(await file.text(), file.name);
  } catch (e) { $("#drop").dataset.state = "reject"; $("#file-error").textContent = e.message; $("#file").setAttribute("aria-invalid", "true"); $("#file").focus(); }
}
$("#file").addEventListener("change", (e) => {
  const f = e.target.files[0]; if (!f) return;
  readFile(f); e.target.value = "";
});
const drop = $("#drop");
let dragDepth = 0;
const hasFiles = e => Array.from(e.dataTransfer?.types || []).includes("Files");
addEventListener("dragenter", e => { if (hasFiles(e)) { dragDepth++; document.body.classList.add("dragging-file"); } });
addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove("dragging-file"); } });
addEventListener("dragover", e => { if (hasFiles(e)) e.preventDefault(); });
addEventListener("drop", e => { if (hasFiles(e)) e.preventDefault(); dragDepth = 0; document.body.classList.remove("dragging-file"); });
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault(); drop.classList.remove("over");
  if ($("#file").disabled) return;
  if (e.dataTransfer.files.length > 1) { $("#file-error").textContent = "Drop one CSV at a time."; $("#drop").dataset.state = "reject"; return; }
  const f = e.dataTransfer.files[0]; if (f) readFile(f);
});
$("#sample-btn").addEventListener("click", (ev) => busy(ev.target, async () => setCsv(await api.sampleCsv(), "legacy_crm_sample.csv (synthetic)")));
$("#full-btn").addEventListener("click", (ev) => busy(ev.target, async () => setCsv(await api.fullCsv(), "legacy_crm.csv (synthetic)")));

$("#import-btn").addEventListener("click", (ev) => busy(ev.target, async () => {
  const r = await api.importCsv(csvText);
  renderImport(r);
  $("#preview details")?.removeAttribute("open");   // the restored table below supersedes the raw preview
  $("#analyze-btn").disabled = r.leads.length === 0;
  if (r.leads.length) {
    setFlow("restored", `${r.summary.customers} customers restored. Step 3 of 3: analyze notes. Each note is read for a budget and a blocker, and the matches then appear in Recovered opportunities.`);
    $("#analyze-btn").focus();   // the next step, instead of scrolling away to the report
  } else setFlow("loaded", "No customers could be restored. Check the rows listed below, fix the CSV and restore again.");
  toast("Import finished", "ok");
}));

function renderImport(r) {
  const s = r.summary;
  const tile = (k, v, cls = "") => `<div class="kpi ${cls}"><div class="kpi-label">${k}</div><div class="kpi-value">${v}</div></div>`;
  $("#import-result").innerHTML = `
    <section class="restoration-title"><span class="eyebrow">Restoration report</span><h2>Restoration report</h2><p>${s.customers} customers restored from ${s.total_rows} source rows. Original notes remain intact.</p></section>
    <div class="before-after"><section class="card"><span class="eyebrow">Before / CSV export</span><h3>Unstructured source</h3><strong class="comparison-number">${s.total_rows} rows</strong><p>Original vehicle entries, free-text notes and potential duplicates.</p></section><section class="card"><span class="eyebrow">After / Restored records</span><h3>Ready for investigation</h3><strong class="comparison-number">${s.customers} customers</strong><p>${s.duplicates_merged} duplicate rows merged · ${s.rejected} rows held for correction. Missing fields stay unknown.</p><a class="comparison-link" href="#opportunities">See recovered opportunities</a></section></div><h2>Import quality</h2><progress aria-label="Accepted import rows" value="${s.accepted}" max="${s.total_rows || 1}"></progress><div class="kpis">${tile("Rows read", s.total_rows)}${tile("Accepted", s.accepted, "good")}${tile("Rejected", s.rejected, s.rejected ? "bad" : "")}
      ${tile("Duplicates merged", s.duplicates_merged)}${tile("Possible duplicates", s.possible_duplicates)}</div>
    ${r.rejected.length ? `<div class="card"><h2>Rows to correct</h2><p class="muted">Correct the source CSV using the reasons below, then import it again.</p><div class="table-scroll" tabindex="0" role="region" aria-label="Rows to correct"><table class="table"><thead><tr><th>Row</th><th>lead_id</th><th>Why</th></tr></thead>
      <tbody>${r.rejected.map((x) => `<tr><td>${x.row}</td><td>${unknown(x.lead_id)}</td><td>${esc(x.error)}</td></tr>`).join("")}</tbody></table></div></div>` : ""}
    ${r.duplicates.length ? `<div class="card"><h2>Duplicates</h2><div class="table-scroll" tabindex="0" role="region" aria-label="Duplicate rows"><table class="table"><thead><tr><th>Row</th><th>lead_id</th><th>Result</th></tr></thead>
      <tbody>${r.duplicates.map((x) => `<tr><td>${x.row}</td><td>${esc(x.lead_id)}</td><td>${x.confirmed
        ? `Merged into <strong>${esc(x.merged_into)}</strong> (${esc(x.reason)})` : `<span class="flag">Check</span> ${esc(x.reason)}`}</td></tr>`).join("")}</tbody></table></div></div>` : ""}
    <div class="card"><h2>Source → restored record</h2><p class="table-hint">Compare the original vehicle entry with the normalized model. Analyze notes to extract budgets and blockers. Scroll horizontally for all fields.</p>
      <div class="table-wrap"><table class="table" id="restored"><thead><tr><th>Customer</th><th>Original vehicle entry</th><th>Normalized vehicle</th>
      <th>Budget</th><th>Blocker</th><th>Consent</th><th>Missing</th></tr></thead><tbody></tbody></table></div><div id="restored-pager"></div></div>`;
  restoredLeads = r.leads; pager.restored.page = 1; renderRestored();
}
function renderRestored() {
  const info = slicePage("restored", restoredLeads);
  $("#restored tbody").innerHTML = info.rows.map(leadRow).join("");
  $("#restored-pager").innerHTML = pagerHtml("restored", info);
}
pagerRender.restored = () => { renderRestored(); enter($("#restored")); };

function leadRow(l) {
  return `<tr data-lead="${esc(l.id)}">
    <td><strong>${unknown(l.name)}</strong><div class="muted small">${esc(l.id)}${l.merged_from.length ? ` + ${esc(l.merged_from.join(", "))}` : ""}</div></td>
    <td class="mono">${unknown(l.raw_vehicle_interest)}</td>
    <td>${l.desired_model ? `${esc(l.desired_make)} ${esc(l.desired_model)}` : unknown(null)}</td>
    <td>${l.analysis_source ? (l.budget_amount != null ? money(l.budget_amount, l.budget_currency || "?") : unknown(null)) : `<span class="muted">not analyzed</span>`}</td>
    <td>${l.analysis_source ? (l.blocker_type ? esc(blockerLabel[l.blocker_type]) : unknown(null)) : `<span class="muted">not analyzed</span>`}</td>
    <td>${esc(l.contact_permission)}</td>
    <td>${l.missing_fields.map((f) => `<span class="flag">${esc(sentence(f))}</span>`).join(" ")}</td>
  </tr>
  <tr class="note-row" data-note="${esc(l.id)}"><td colspan="7"><span class="muted small">Original note:</span> <span class="quote">${unknown(l.source_note)}</span>
    ${l.analysis_source ? `<div class="evidence-inline">${Object.entries(l.evidence).map(([k, q]) => `<span class="ev"><b>${esc(sentence(k))}</b> “${esc(q)}”</span>`).join("")}
    <span class="muted small">via ${l.analysis_source === "ai" ? "AI (validated)" : "rule-based fallback"}</span></div>` : ""}</td></tr>`;
}

$("#analyze-btn").addEventListener("click", (ev) => busy(ev.target, async () => {
  const { ai_enabled: aiEnabled } = await api.health();
  if (aiEnabled && !(await confirmAiProcessing())) return;
  const leads = await api.leads();
  setFlow("analyzing");
  const bar = $("#progress-bar"); $("#progress").hidden = false; $("#progress").setAttribute("aria-valuenow", "0");
  let done = 0, failed = 0;
  const controls = [$("#file"), $("#sample-btn"), $("#full-btn"), $("#import-btn")];
  const previous = controls.map(c => c.disabled); controls.forEach(c => c.disabled = true);
  for (const l of leads) {
    $("#import-status").textContent = `Analyzing ${done + 1} of ${leads.length}: ${l.name || l.email}…`;
    try {
      const res = await api.analyze(l.id);
      const at = restoredLeads.findIndex((x) => x.id === l.id); if (at >= 0) restoredLeads[at] = res.lead;   // rows on other pages update too
      const row = document.querySelector(`tr[data-lead="${CSS.escape(l.id)}"]`);
      if (row) { const tmp = document.createElement("tbody"); tmp.innerHTML = leadRow(res.lead);
        row.nextElementSibling.replaceWith(tmp.children[1]); row.replaceWith(tmp.children[0]); }
    } catch (e) { failed++; }
    done++; $("#progress").setAttribute("aria-valuenow", String(Math.round(done / leads.length * 100))); bar.style.width = `${(done / leads.length) * 100}%`;
  }
  const to = `<a href="#opportunities">Recovered opportunities</a>`;
  setFlow(failed ? "restored" : "analyzed", failed
    ? `Analyzed ${done - failed} of ${leads.length}, ${failed} failed. Select Analyze notes to retry, or see ${to}.`
    : `Analyzed ${done} of ${leads.length}. See ${to}.`);
  controls.forEach((c,i) => c.disabled = previous[i]);
  $("#progress").hidden = true;
  toast(failed ? `Analysis finished, ${failed} failed. Select Analyze notes to retry` : "Analysis complete", failed ? "error" : "ok");
}));

// ---------------------------------------------------------------- 3. opportunities
let oppData = [], selectedOpp = null, sortKey = "status", sortDir = 1, statusFilter = "", oppReveal = false;
const segInd = liquidIndicator($("#status-seg"));
$("#status-seg").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  $("#status-seg").querySelectorAll("button").forEach((x) => (x.classList.toggle("active", x === b), x.setAttribute("aria-pressed", String(x === b))));
  segInd.moveTo(b); statusFilter = b.dataset.v; pager.opps.page = 1; renderOppTable(true);
});
const statusOrder = { review_ready: 0, dormant: 1, approved: 2, dismissed: 3 };

async function loadOpportunities() {
  const reveal = oppReveal; oppReveal = false;   // jump to the selected row's page only when arriving through an Open link
  busyRegion($("#opp-table"), true);
  requestAnimationFrame(() => segInd.moveTo($("#status-seg .active"), { jump: true }));
  if (!oppData.length) $("#opp-table").innerHTML = `<div class="skeleton">Loading…</div>`;
  try { oppData = await api.opportunities(); renderOppTable(true, reveal); renderDetail(); }
  catch (e) { $("#opp-table").innerHTML = errorBox(e); }
  finally { busyRegion($("#opp-table"), false); }
}

const sorters = {
  buyer: (x) => (x.lead.name || x.lead.email || "").toLowerCase(),
  vehicle: (x) => `${x.vehicle.make} ${x.vehicle.model}`,
  blocker: (x) => x.opportunity.previous_blocker || "zzz",
  price: (x) => x.vehicle.price_cad,
  status: (x) => statusOrder[x.opportunity.status],
};

function renderOppTable(animate = false, reveal = false) {
  const filter = statusFilter;
  const rows = oppData.filter((x) => !filter || x.opportunity.status === filter)
    .sort((a, b) => (sorters[sortKey](a) > sorters[sortKey](b) ? 1 : -1) * sortDir);
  if (reveal && selectedOpp) {   // arriving with a selection (for example from the overview): show its page
    const at = rows.findIndex((x) => x.opportunity.id === selectedOpp);
    if (at >= 0) pager.opps.page = Math.floor(at / pager.opps.size) + 1;
  }
  const info = slicePage("opps", rows);
  $("#opp-pager").innerHTML = pagerHtml("opps", info);
  if (!oppData.length) {
    $("#opp-table").innerHTML = `<div class="empty"><strong>No opportunities yet.</strong><p class="muted">Restore a CRM file and analyze the notes to find matches.</p><a class="btn" href="#import">Open legacy import</a></div>`;
    return;
  }
  const th = (k, label) => `<th class="sortable" data-sort="${k}" aria-sort="${sortKey === k ? (sortDir > 0 ? "ascending" : "descending") : "none"}"><button class="text-action">${label}${sortKey === k ? (sortDir > 0 ? " ▲" : " ▼") : ""}</button></th>`;
  $("#opp-table").innerHTML = `<table class="table clickable"><thead><tr>${th("buyer", "Buyer")}${th("vehicle", "Vehicle")}${th("blocker", "Previous obstacle")}
    <th>Current change</th>${th("price", "Price")}${th("status", "Status")}</tr></thead><tbody>
    ${info.rows.map((x) => `<tr data-id="${esc(x.opportunity.id)}" class="${x.opportunity.id === selectedOpp ? "selected" : ""}">
      <td><button class="text-action">${esc(x.lead.name || x.lead.email)}</button><div class="muted small">${esc(x.lead.country || "")}</div></td>
      <td><div class="veh-cell">${vehicleImg(x.vehicle, "thumb")}<div><div class="make">${esc(x.vehicle.make)}</div><div class="model">${esc(x.vehicle.model)}</div></div></div></td>
      <td>${x.opportunity.previous_blocker ? esc(blockerLabel[x.opportunity.previous_blocker]) : unknown(null)}</td>
      <td class="small">${esc(x.opportunity.change)}</td>
      <td>${money(x.vehicle.price_cad)}${x.opportunity.reference_currency && x.opportunity.reference_currency !== "CAD"
        ? `<div class="muted small">≈ ${money(x.opportunity.reference_price, x.opportunity.reference_currency)}</div>` : ""}</td>
      <td>${statusPill(x.opportunity.status)}</td></tr>`).join("")}</tbody></table>
    ${rows.length ? "" : `<p class="muted">No opportunities with this status. <button class="text-action" type="button" data-clear-filter>Clear status filter</button></p>`}`;
  if (animate) enterAll(document.querySelectorAll("#opp-table tbody tr"), { y: 6, blur: 4, stagger: 28 });
  document.querySelectorAll("#opp-table th.sortable").forEach((h) => h.addEventListener("click", () => {
    sortDir = sortKey === h.dataset.sort ? -sortDir : 1; sortKey = h.dataset.sort; pager.opps.page = 1; renderOppTable();
  }));
  document.querySelectorAll("#opp-table tr[data-id]").forEach((r) => r.addEventListener("click", () => {
    selectedOpp = r.dataset.id; renderOppTable(); renderDetail().then(() => { const heading = $("#opp-detail h2"); heading.tabIndex = -1; heading.focus(); });
  }));
}

pagerRender.opps = () => { renderOppTable(); enter($("#opp-table")); };

function economics(l, v, o) {
  const price = l.budget_currency === "CAD" ? v.price_cad : o.reference_currency === l.budget_currency ? o.reference_price : null;
  if (price == null || l.budget_amount == null || !l.budget_currency) return `<div class="economic-card"><h3>Budget comparison unavailable</h3><p>A quoted budget and a price in the same currency are required. Check the evidence below.</p></div>`;
  const gap = l.budget_amount - price;
  return `<div class="economic-card"><h3>Current budget fit</h3><dl><div><dt>Buyer budget</dt><dd>${money(l.budget_amount, l.budget_currency)}</dd></div><div><dt>Current reference price</dt><dd>${money(price,l.budget_currency)}</dd></div><div><dt>${gap >= 0 ? "Within budget by" : "Above budget by"}</dt><dd>${money(Math.abs(gap),l.budget_currency)}</dd></div></dl><meter aria-label="Current reference price relative to budget" min="0" max="${Math.max(price,l.budget_amount,1)}" value="${price}"></meter><p class="small">Calculated from the backend budget and current reference price. Reference conversion excludes import and landed costs. A historical price is not provided.</p></div>`;
}
let shownDetail;
async function renderDetail() {
  const x = oppData.find((o) => o.opportunity.id === selectedOpp);
  const el = $("#opp-detail");
  const key = x ? `${x.opportunity.id}|${x.opportunity.status}|${x.task?.status}` : "";
  const changed = key !== shownDetail; shownDetail = key;
  if (!x) { el.innerHTML = `<p class="muted">Select an opportunity to see the evidence</p>`; return; }
  const { opportunity: o, lead: l, vehicle: v, task: t } = x;
  const html = `
    <span class="eyebrow">Opportunity case file · ${esc(o.id)}</span>${vehicleImg(v, "hero")}
    <div class="detail-head"><div><h2>${esc(l.name || l.email)}</h2><div class="muted small">${esc(l.id)} · inquiry ${unknown(l.inquiry_date)} · consent ${esc(l.contact_permission)}</div></div>${statusPill(o.status)}</div>
    ${o.manually_promoted ? `<div class="approval-note"><strong>Marked review ready by a rep</strong><p>The matching rules did not clear this one, so the items under Still to check still apply.</p></div>` : ""}
    <section class="case-facts"><h3>Why the deal stalled</h3><p>${unknown(blockerLabel[o.previous_blocker] || o.previous_blocker)}</p><h3>Buyer budget</h3><p>${money(l.budget_amount, l.budget_currency || "?")}</p><h3>Current asking price</h3><p>${money(v.price_cad)}</p></section><h3>What changed</h3><p>${esc(o.change)}</p>${economics(l, v, o)}
    <h3>Why it matches</h3><p>${esc(o.match_reason)}</p>
    <h3>Evidence from the original note</h3>
    ${Object.keys(o.evidence).length ? Object.entries(o.evidence).map(([k, q]) => `<blockquote><span class="ev-k">${esc(sentence(k))}</span>“${esc(q)}”</blockquote>`).join("") : `<p class="muted">No quoted evidence</p>`}
    <h3>Still to check</h3><ul class="blockers">${o.remaining_blockers.length ? "" : "<li>No remaining blockers reported by the matching service.</li>"}${o.remaining_blockers.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>
    <h3>Vehicle</h3><p>${esc(v.make)} ${esc(v.model)} · ${money(v.price_cad)}${o.reference_currency && o.reference_currency !== "CAD" ? ` (≈ ${money(o.reference_price, o.reference_currency)} reference, not landed cost)` : ""}</p>
    ${t ? `<h3>Sales task</h3><div class="task"><p>${esc(t.action)}</p><div class="muted small">Task ${esc(t.status)}${t.outreach ? ` · outreach: ${esc(t.outreach.replaceAll("_", " "))}` : ""}</div></div>` : ""}
    ${o.status === "review_ready" ? `<h3>Draft follow-up <span class="muted small">(simulated, never sent)</span></h3><pre class="draft">${esc(o.draft_message)}</pre>` : ""}
    <div class="approval-note"><strong>Review before approval</strong><p>Approval records a simulated sales task. No message is sent. ${l.contact_permission === "permitted" ? "Contact is permitted; simulated outreach can be queued." : "Contact permission is not confirmed; outreach will not be queued."}</p></div><div class="actions">
      ${t && t.status === "open" && o.status === "review_ready" ? `<button class="btn primary" id="approve-btn">Approve simulated task</button>` : ""}
      ${o.status === "dormant" ? `<button class="btn" id="promote-btn">Mark as review ready</button>` : ""}
      ${["review_ready", "dormant"].includes(o.status) ? `<button class="btn ghost" id="dismiss-btn">Dismiss and remove</button>` : ""}
    </div>`;
  if (changed) await swapContent(el, html); else el.innerHTML = html;   // blur swap between opportunities
  if (shownDetail !== key) return;
  $("#approve-btn")?.addEventListener("click", (ev) => busy(ev.target, async () => {
    if (!confirm("Approve this simulated sales task? No message will be sent. Outreach is queued only when contact is permitted.")) return;
    const r = await api.approveTask(t.id);
    toast(r.task.outreach === "simulated_queued" ? "Approved. Follow-up queued (simulation only, nothing sent)." : "Approved. No outreach queued: consent not confirmed.", "ok");
    await loadOpportunities();
  }));
  $("#promote-btn")?.addEventListener("click", (ev) => busy(ev.target, async () => {
    if (!confirm("Mark this opportunity review ready? The matching rules did not clear it. Items under Still to check still apply, and a sales task is created.")) return;
    await api.promote(o.id);
    toast("Marked review ready. The remaining blockers are still listed", "ok");
    await loadOpportunities();
  }));
  $("#dismiss-btn")?.addEventListener("click", (ev) => busy(ev.target, async () => {
    if (!confirm("Dismiss and permanently remove this opportunity? Its sales task is deleted too, and it will not come back for this buyer and vehicle.")) return;
    await api.dismiss(o.id);
    selectedOpp = null; shownDetail = undefined;   // the case is gone: clear the panel
    toast("Dismissed and removed", "ok");
    await loadOpportunities();
    $("#opp-table .text-action")?.focus({ preventScroll: true });
  }));
}

// ---------------------------------------------------------------- 4. demo events
let catalogLoaded = false;
let inventory = [], currentRate;
function previewFx() {
  const vehicle = inventory.find(v => v.id === $("#fx-vehicle").value);
  const proposed = Number($("#fx-rate").value);
  $("#fx-out").textContent = proposed.toFixed(2);
  $("#fx-rate").setAttribute("aria-valuetext", `${proposed.toFixed(2)} CAD per USD`);
  if (!vehicle || !currentRate) { $("#fx-preview").textContent = "Select a vehicle to compare reference prices."; return; }
  const before = vehicle.price_cad / currentRate, after = vehicle.price_cad / proposed;
  $("#fx-preview").innerHTML = `<span class="small">${esc(vehicle.make)} ${esc(vehicle.model)} · ${money(vehicle.price_cad)}</span><span class="fx-comparison"><span><small>Applied · ${currentRate.toFixed(2)}</small><strong>${money(before,"USD")}</strong></span><span aria-hidden="true">→</span><span><small>Preview · ${proposed.toFixed(2)}</small><strong>${money(after,"USD")}</strong></span></span><span class="small">${money(Math.abs(after-before),"USD")} ${after > before ? "higher" : after < before ? "lower" : "difference"}. Preview only; apply the rate to re-check leads.</span>`;
}
function syncPrice() {
  const v = inventory.find(v => v.id === $("#price-vehicle").value);
  $("#price-current").textContent = v ? `Current asking price: ${money(v.price_cad)}` : "No available vehicles. Add an arrival first.";
  $("#price-new").value = v?.price_cad ?? "";
  $("#price-form button").disabled = !v;
}
$("#price-vehicle").addEventListener("change", syncPrice);
$("#fx-vehicle").addEventListener("change", previewFx);
$("#fx-rate").addEventListener("input", previewFx);
async function loadDemo() {
  busyRegion($("#inventory"), true);
  document.querySelectorAll("#screen-demo form button").forEach(b => b.disabled = true);
  $("#inventory").innerHTML = loading("Loading inventory and applied rate"); $("#inventory-pager").innerHTML = "";
  try {
    const [inv, dash] = await Promise.all([api.inventory(), api.dashboard()]);
    if (!catalogLoaded) {
      const cat = await api.catalog();
      $("#arrival-model").innerHTML = cat.map((c) => `<option value="${esc(c.make)}|${esc(c.model)}" ${c.model === "911 GT3 RS" ? "selected" : ""}>${esc(c.make)} ${esc(c.model)}</option>`).join("");
      catalogLoaded = true;
    }
    const prev = $("#price-vehicle").value;
    $("#price-vehicle").innerHTML = inv.filter((v) => v.available).map((v) => `<option value="${esc(v.id)}">${esc(v.make)} ${esc(v.model)} · ${money(v.price_cad)}</option>`).join("");
    if (inv.some(v => v.available && v.id === prev)) $("#price-vehicle").value = prev;
    inventory = inv; currentRate = dash.fx_cad_per_usd;
    const fxVehicle = $("#fx-vehicle").value;
    $("#fx-vehicle").innerHTML = inv.map(v => `<option value="${esc(v.id)}">${esc(v.make)} ${esc(v.model)}</option>`).join("");
    if (inv.some(v => v.id === fxVehicle)) $("#fx-vehicle").value = fxVehicle;
    syncPrice();
    if (!$("#arrival-price").value) $("#arrival-price").value = inv.find(v => v.make === "Porsche" && v.model === "911 GT3 RS")?.price_cad ?? "";
    const reservedBefore = $("#arrival-reserved").value;
    $("#arrival-reserved").innerHTML = `<option value="">Add a new vehicle</option>` + inv.filter((v) => v.status === "reserved").map((v) =>
      `<option value="${esc(v.id)}">${esc(v.id)} · ${esc(v.year)} ${esc(v.make)} ${esc(v.model)}</option>`).join("");
    $("#arrival-reserved").value = reservedBefore;
    $("#fx-rate").min = Math.min(1.2, dash.fx_cad_per_usd); $("#fx-rate").max = Math.max(1.55, dash.fx_cad_per_usd); $("#fx-rate").value = dash.fx_cad_per_usd; $("#fx-out").textContent = dash.fx_cad_per_usd;
    previewFx();
    $("#fx-rate").dispatchEvent(new Event("sync"));
    renderInventory();
    $("#arrival-form button").disabled = false; $("#fx-form button").disabled = false;
  } catch (e) { $("#inventory").innerHTML = errorBox(e); $("#inventory-pager").innerHTML = ""; }
  finally { busyRegion($("#inventory"), false); }
}
function renderInventory() {
  const info = slicePage("inventory", inventory);
  $("#inventory").innerHTML = `<div class="inv-grid">${inventory.length ? "" : `<p>No inventory yet. Add a vehicle arrival to begin.</p>`}${info.rows.map((v) => {
    const status = v.status || (v.available ? "available" : "sold");
    const pillClass = status === "available" ? "review_ready" : status === "reserved" ? "dormant" : "dismissed";
    return `<article class="vcard ${status === "available" ? "" : esc(status)}">
    ${vehicleImg(v, "card")}
    <div class="vcard-body"><div class="make">${v.year ? `${esc(v.year)} · ` : ""}${esc(v.make)}</div><div class="model">${esc(v.model)}</div>
      <div class="vcard-meta"><div class="vcard-price">${money(v.price_cad)}<small>≈ ${money(v.price_cad / currentRate, "USD")}</small></div>
        <span class="pill ${pillClass}">${esc(status)}</span></div>
      <div class="vcard-foot"><span class="mono">${esc(v.id)}</span><span>Updated ${esc(v.updated_at.slice(0, 10))}</span></div></div></article>`;
  }).join("")}</div>`;
  $("#inventory-pager").innerHTML = pagerHtml("inventory", info);
}
pagerRender.inventory = () => { renderInventory(); enter($("#inventory")); };

async function fire(btn, event) {
  await busy(btn, async () => {
    const r = await api.sendEvent(event);
    const box = $("#event-result"); const wasHidden = box.hidden; box.hidden = false;
    if (r.duplicate) {
      box.innerHTML = `<h2>Replay ignored</h2><p>${esc(r.message)} No duplicate opportunities or tasks were created.</p>`;
    } else {
      box.innerHTML = `<h2>Result</h2><p>${esc(r.message)}</p>${r.changed.length ? `<ul class="changed">${r.changed.map((o) =>
        `<li>${statusPill(o.status)} lead ${esc(o.lead_id)} · ${esc(o.change)} <a href="#opportunities" data-open="${esc(o.id)}">Open →</a></li>`).join("")}</ul>` : ""}`;
      box.querySelectorAll("[data-open]").forEach((a) => a.addEventListener("click", () => { selectedOpp = a.dataset.open; oppReveal = true; }));
    }
    box.getAnimations().forEach((a) => a.cancel()); enter(box, { y: wasHidden ? 10 : 4 });
    toast(r.message, r.duplicate ? "" : "ok");
    await loadDemo();
  });
}

$("#arrival-reserved").addEventListener("change", () => {
 const v = inventory.find(v => v.id === $("#arrival-reserved").value);
 if (v) {$("#arrival-model").value = `${v.make}|${v.model}`; $("#arrival-price").value = v.price_cad;}
});
$("#arrival-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const [make, model] = $("#arrival-model").value.split("|");
  const id = $("#arrival-id").value.trim() || `evt-arrival-${Date.now()}`;
  const reservedId = $("#arrival-reserved").value;
  fire(e.submitter, { id, type: "inventory.added", vehicle_id: reservedId || (id ? `veh-${id}` : null),
    vehicle: { make, model, price_cad: Number($("#arrival-price").value) } });
});
$("#price-form").addEventListener("submit", (e) => {
  e.preventDefault();
  fire(e.submitter, { id: $("#price-id").value.trim() || `evt-price-${Date.now()}`, type: "vehicle.price_changed", vehicle_id: $("#price-vehicle").value, new_value: $("#price-new").value });
});
$("#fx-rate").addEventListener("input", (e) => ($("#fx-out").textContent = e.target.value));
$("#fx-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const rate = $("#fx-rate").value;
  const id = $("#fx-id").value.trim() || `evt-fx-${rate}-${Date.now()}`;
  fire(e.submitter, { id, type: "fx.updated", new_value: rate });
});

// ---------------------------------------------------------------- slider + ⌘K
rubberSlider($("#fx-rate"));

const ICON = (d) => `<svg viewBox="0 0 24 24" width="18" height="18"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const go = (tab) => () => (location.hash = tab);
const palette = commandPalette(() => [
  { label: "Home", hint: "Go to", icon: ICON("M4 11l8-7 8 7M6 9.5V20h12V9.5"), run: go("home") },
  { label: "Overview", hint: "Go to", icon: ICON("M4 13h6V4H4zM14 20h6v-9h-6zM14 4h6v3h-6zM4 20h6v-3H4z"), run: go("overview") },
  { label: "Legacy import", hint: "Go to", icon: ICON("M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19h14"), run: go("import") },
  { label: "Recovered opportunities", hint: "Go to", icon: ICON("M4 17l5-5 4 4 7-8M14 8h6v6"), run: go("opportunities") },
  { label: "Market simulator", hint: "Go to", icon: ICON("M13 3L5 13h6l-1 8 8-10h-6z"), run: go("demo") },
  { label: "Load sample CSV", keywords: "csv load legacy file", icon: ICON("M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5"),
    run: () => { location.hash = "import"; setTimeout(() => $("#sample-btn").click(), 160); } },
  { label: "Load full demo CSV", keywords: "csv load legacy file", icon: ICON("M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6"),
    run: () => { location.hash = "import"; setTimeout(() => $("#full-btn").click(), 160); } },
  { label: "Import loaded file", keywords: "upload csv", icon: ICON("M12 15V4M7.5 8.5L12 4l4.5 4.5M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"),
    run: () => { location.hash = "import"; setTimeout(() => ($("#import-btn").disabled ? toast("Load a CSV first") : $("#import-btn").click()), 160); } },
  { label: "Analyze notes", keywords: "ai extract", icon: ICON("M12 3v3M12 18v3M3 12h3M18 12h3M6 6l2 2M16 16l2 2M6 18l2-2M16 8l2-2"),
    run: () => { location.hash = "import"; setTimeout(() => ($("#analyze-btn").disabled ? toast("Import leads first") : $("#analyze-btn").click()), 160); } },
  ...["review_ready|Review ready", "dormant|Dormant", "approved|Approved"].map((s) => { const [v, l] = s.split("|"); return {
    label: `Show ${l.toLowerCase()} opportunities`, keywords: "filter status", icon: ICON("M4 6h16M7 12h10M10 18h4"),
    run: () => { location.hash = "opportunities"; setTimeout(() => $(`#status-seg [data-v="${v}"]`).click(), 160); } }; }),
  { label: "Reset demo", keywords: "clear delete", icon: ICON("M4 12a8 8 0 1 0 2.5-5.8M4 4v4h4"), run: () => { location.hash = "overview"; setTimeout(() => $("#reset-btn").click(), 160); } },
]);
$("#cmdk-btn").addEventListener("click", () => palette.show());

// ---------------------------------------------------------------- start
api.health().then((h) => {
  $("#ai-badge").hidden = false;
  $("#ai-badge").textContent = h.ai_enabled ? "AI extraction on" : "Rule-based extraction"; $("#ai-badge").className = "badge";
}).catch((e) => toast(e.message, "error"));
route();
