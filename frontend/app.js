// BorderIQ frontend. Plain JavaScript, no build step. Four screens switched by the URL hash.

// ---------------------------------------------------------------- helpers
const $ = (sel) => document.querySelector(sel);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n, cur = "CAD") => n == null ? "unknown" : `${cur} $${Math.round(n).toLocaleString("en-US")}`;
const unknown = (v) => v == null || v === "" ? `<span class="unknown">unknown</span>` : esc(v);
const sentence = (s) => { s = String(s || "").replaceAll("_", " "); return s.charAt(0).toUpperCase() + s.slice(1); };
const statusPill = (s) => `<span class="pill ${esc(s)}">${esc(sentence(s))}</span>`;
const blockerLabel = { price: "Price too high", unavailable: "Car not in stock", other: "Other reason" };
const ago = (iso) => { const s = (Date.now() - new Date(iso)) / 1000; return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : new Date(iso).toLocaleString(); };

const toast = makeToaster($("#toast"));

/** Run an async action: the button morphs into a loader, then a check (or ✕), then back. */
async function busy(btn, fn) {
  try { return await morphButton(btn, fn); }
  catch (e) { toast(e.message, "error"); }
}

const errorBox = (e) => `<div class="error-box" role="alert">${esc(e.message)}</div>`;

// Skeletons mirror the real layout of each region while its first load is in flight.
const sk = (w, cls = "") => `<span class="sk ${cls}" style="width:${w}"></span>`;
const SKELETON = {
  oppTable: () => `<table class="table" aria-hidden="true"><thead><tr><th>Buyer</th><th>Vehicle</th><th>Previous obstacle</th><th>Current change</th><th>Price</th><th>Status</th></tr></thead><tbody>
    ${Array.from({ length: 6 }, () => `<tr><td>${sk("96px")}${sk("48px", "sk-sm")}</td><td><div class="veh-cell"><span class="sk sk-thumb"></span><div>${sk("56px", "sk-sm")}${sk("80px")}</div></div></td>
      <td>${sk("104px")}</td><td>${sk("140px", "sk-sm")}${sk("112px", "sk-sm")}</td><td>${sk("96px")}</td><td>${sk("80px")}</td></tr>`).join("")}</tbody></table>`,
  inventory: () => `<div class="inv-grid" aria-hidden="true">${Array.from({ length: 4 }, () => `<article class="vcard"><div class="vimg vimg-card sk-block"></div>
    <div class="vcard-body">${sk("88px", "sk-sm")}${sk("120px")}<div class="vcard-meta">${sk("112px")}${sk("64px", "sk-sm")}</div></div></article>`).join("")}</div>`,
};
function busyRegion(el, on) { el.setAttribute("aria-busy", on ? "true" : "false"); }

// ---------------------------------------------------------------- router
const screens = ["overview", "import", "opportunities", "demo"];
const navInd = liquidIndicator($(".tabs"));
let currentTab = null;
async function route() {
  const tab = screens.includes(location.hash.slice(1)) ? location.hash.slice(1) : "overview";
  const link = document.querySelector(`.tabs a[data-tab="${tab}"]`);
  document.querySelectorAll(".tabs a").forEach((a) => { a.classList.toggle("active", a === link); a === link ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"); });
  navInd.moveTo(link);
  if (tab !== currentTab) {
    const prev = currentTab && $(`#screen-${currentTab}`);
    currentTab = tab;
    if (prev) await exit(prev, { ms: 110 });
    if (currentTab !== tab) return;                 // a newer navigation won
    screens.forEach((s) => { const el = $(`#screen-${s}`); el.hidden = s !== tab; el.getAnimations().forEach((a) => a.cancel()); });
    const screen = $(`#screen-${tab}`);
    enter(screen.querySelector(".screen-head"), { y: 10, blur: 6 });
    enterAll(screen.querySelectorAll(":scope > .card, :scope > .grid-2 > .card, :scope > .grid-3 > .card, :scope > .split > .card, :scope > .seg"), { delay: 40, stagger: 45 });
  }
  ({ overview: loadOverview, import: () => {}, opportunities: loadOpportunities, demo: loadDemo })[tab]();
}
window.addEventListener("hashchange", route);
addEventListener("resize", () => { navInd.moveTo($(".tabs a.active"), { jump: true }); segInd.moveTo($("#status-seg .active"), { jump: true }); });

// ---------------------------------------------------------------- 1. overview
async function loadOverview() {
  try {
    const [d, opps] = await Promise.all([api.dashboard(), api.opportunities()]);
    $("#ai-badge").hidden = !d.ai_enabled;
    $("#ai-badge").textContent = "AI extraction on"; $("#ai-badge").className = "badge ok";
    const kpis = [
      ["Restored customers", d.imported_customers, `${d.analyzed_customers} analyzed`],
      ["Ready for review", d.review_ready, `${d.dormant} dormant watches`],
      ["Open sales tasks", d.open_tasks, `${d.approved} approved`],
      ["Potential pipeline", d.potential_pipeline_cad, "Projected, not closed sales", (n) => money(n)],
      ["CAD per USD", d.fx_cad_per_usd, d.fx_label, (n) => n.toFixed(2)],
    ];
    const box = $("#kpis");
    const fresh = !box.querySelector(".kpi:not(.kpi-sk)");
    if (fresh) box.innerHTML = kpis.map(([k]) => `<div class="kpi"><div class="kpi-label">${k}</div><div class="kpi-value"></div><div class="kpi-sub"></div></div>`).join("");
    kpis.forEach(([, v, sub, fmt], i) => {
      const card = box.children[i];
      card.querySelector(".kpi-sub").textContent = sub;
      countTo(card.querySelector(".kpi-value"), Number(v) || 0, fmt);   // numbers spring to their new value
    });
    if (fresh) enterAll(box.children, { stagger: 45 });
    busyRegion(box, false);

    $("#activity").innerHTML = d.recent_activity.length
      ? d.recent_activity.map((a) => `<li><span class="muted small">${ago(a.at)}</span>${esc(a.message)}</li>`).join("")
      : `<li class="muted">Nothing yet. Start on the Legacy import screen.</li>`;

    const ready = opps.filter((x) => x.opportunity.status === "review_ready");
    $("#overview-ready").innerHTML = ready.length
      ? ready.map((x) => `<a class="mini-opp ui-press ui-press--surface ui-press--on-dark ui-focus" href="#opportunities" data-open="${esc(x.opportunity.id)}">
          ${vehicleImg(x.vehicle, "thumb")}
          <div class="mini-opp-text"><strong>${esc(x.lead.name || x.lead.email)}</strong>
          <span>${esc(x.vehicle.make)} ${esc(x.vehicle.model)}</span>
          <span class="muted small">${esc(x.opportunity.change)}</span></div></a>`).join("")
      : `<p class="muted">No recovered deals yet. Import leads, analyze them, then trigger an event.</p>`;
    enterAll($("#overview-ready").children, { stagger: 40, delay: 120 });
    enterAll($("#activity").children, { stagger: 30, delay: 120, max: 8 });
    busyRegion($("#activity"), false); busyRegion($("#overview-ready"), false);
    document.querySelectorAll("[data-open]").forEach((a) => a.addEventListener("click", () => (selectedOpp = a.dataset.open)));
  } catch (e) {
    $("#kpis").innerHTML = errorBox(e); enter($("#kpis")); busyRegion($("#kpis"), false);
  }
}

$("#reset-btn").addEventListener("click", (ev) => {
  if (!confirm("Reset the demo? This deletes imported leads, opportunities and events.")) return;
  busy(ev.target, async () => {
    await api.reset();
    csvText = null; $("#preview").innerHTML = ""; $("#import-result").innerHTML = ""; dropState("", "");
    $("#import-btn").disabled = true; $("#analyze-btn").disabled = true; $("#import-status").textContent = "";
    toast("Demo reset to baseline", "ok");
    loadOverview();
  });
});

// ---------------------------------------------------------------- 2. import
let csvText = null;

function parseCsvPreview(text) { // light preview only; the server does the real parsing
  return text.split(/\r?\n/).filter(Boolean).slice(0, 8).map((line) => {
    const out = []; let cur = "", q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
      else if (c === "," && !q) { out.push(cur); cur = ""; }
      else cur += c;
    }
    out.push(cur); return out;
  });
}

function setCsv(text, name) {
  csvText = text;
  dropState("loaded", `${name} loaded. Drop or choose another CSV to replace it.`);
  const rows = parseCsvPreview(text);
  const total = text.split(/\r?\n/).filter(Boolean).length - 1;
  $("#preview").innerHTML = `<p class="muted small">Preview of <strong>${esc(name)}</strong> (${total} data rows, first ${Math.min(7, total)} shown)</p>
    <div class="table-wrap"><table class="table compact"><thead><tr>${rows[0].map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
    <tbody>${rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  $("#import-btn").disabled = false;
}

// Drop zone: highlighted while a file is anywhere over the window, stronger over the zone,
// rejects non-CSV files with a reason, and never lets a stray drop open the file in the tab.
const drop = $("#drop");
const isCsv = (f) => /\.csv$/i.test(f.name) || f.type === "text/csv";
function dropState(state, msg) {
  drop.dataset.state = state || "";
  if (msg != null) $("#drop-status").textContent = msg;
}
function takeFile(f) {
  if (!f) return;
  if (!isCsv(f)) { dropState("reject", `${f.name} is not a CSV. Choose a .csv export from the old CRM.`); return; }
  f.text().then((t) => setCsv(t, f.name)).catch(() => dropState("reject", `Could not read ${f.name}. Try choosing it again.`));
}
$("#file").addEventListener("change", (e) => { takeFile(e.target.files[0]); e.target.value = ""; });
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
addEventListener("dragenter", (e) => { if (!hasFiles(e)) return; dragDepth++; document.body.classList.add("dragging-file"); });
addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove("dragging-file"); } });
addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener("drop", (e) => { if (hasFiles(e)) e.preventDefault(); dragDepth = 0; document.body.classList.remove("dragging-file"); drop.classList.remove("over"); });
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", (e) => { if (!drop.contains(e.relatedTarget)) drop.classList.remove("over"); });
drop.addEventListener("drop", (e) => {
  e.preventDefault(); drop.classList.remove("over");
  const files = [...e.dataTransfer.files];
  if (files.length > 1) { dropState("reject", "Drop one CSV at a time."); return; }
  takeFile(files[0]);
});
$("#sample-btn").addEventListener("click", (ev) => busy(ev.target, async () => setCsv(await api.sampleCsv(), "legacy_crm_sample.csv (synthetic)")));
$("#full-btn").addEventListener("click", (ev) => busy(ev.target, async () => setCsv(await api.fullCsv(), "legacy_crm.csv (synthetic)")));

$("#import-btn").addEventListener("click", (ev) => busy(ev.target, async () => {
  const r = await api.importCsv(csvText);
  renderImport(r);
  $("#analyze-btn").disabled = r.leads.length === 0;
  $("#import-status").textContent = `${r.summary.customers} customers restored. Next: analyze the notes.`;
  toast("Import finished", "ok");
}));

function renderImport(r) {
  const s = r.summary;
  const tile = (k, v, cls = "") => `<div class="kpi ${cls}"><div class="kpi-label">${k}</div><div class="kpi-value">${v}</div></div>`;
  $("#import-result").innerHTML = `
    <div class="kpis">${tile("Rows read", s.total_rows)}${tile("Accepted", s.accepted, "good")}${tile("Rejected", s.rejected, s.rejected ? "bad" : "")}
      ${tile("Duplicates merged", s.duplicates_merged)}${tile("Possible duplicates", s.possible_duplicates)}</div>
    ${r.rejected.length ? `<div class="card"><h2>Rejected rows</h2><table class="table"><thead><tr><th>Row</th><th>lead_id</th><th>Why</th></tr></thead>
      <tbody>${r.rejected.map((x) => `<tr><td>${x.row}</td><td>${unknown(x.lead_id)}</td><td>${esc(x.error)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    ${r.duplicates.length ? `<div class="card"><h2>Duplicates</h2><table class="table"><thead><tr><th>Row</th><th>lead_id</th><th>Result</th></tr></thead>
      <tbody>${r.duplicates.map((x) => `<tr><td>${x.row}</td><td>${esc(x.lead_id)}</td><td>${x.confirmed
        ? `Merged into <strong>${esc(x.merged_into)}</strong> (${esc(x.reason)})` : `<span class="flag">Check</span> ${esc(x.reason)}`}</td></tr>`).join("")}</tbody></table></div>` : ""}
    <div class="card"><h2>Restored customers</h2>
      <div class="table-wrap"><table class="table" id="restored"><thead><tr><th>Customer</th><th>Old CRM said</th><th>Restored vehicle</th>
      <th>Budget</th><th>Blocker</th><th>Consent</th><th>Missing</th></tr></thead><tbody>${r.leads.map(leadRow).join("")}</tbody></table></div></div>`;
}

function leadRow(l) {
  return `<tr data-lead="${esc(l.id)}">
    <td><strong>${unknown(l.name)}</strong><div class="muted small">${esc(l.id)}${l.merged_from.length ? ` + ${esc(l.merged_from.join(", "))}` : ""}</div></td>
    <td class="mono">${unknown(l.raw_vehicle_interest)}</td>
    <td>${l.desired_model ? `${esc(l.desired_make)} ${esc(l.desired_model)}` : unknown(null)}</td>
    <td>${l.analysis_source ? (l.budget_amount != null ? money(l.budget_amount, l.budget_currency || "?") : unknown(null)) : `<span class="muted">not analyzed</span>`}</td>
    <td>${l.analysis_source ? (l.blocker_type ? esc(blockerLabel[l.blocker_type]) : unknown(null)) : `<span class="muted">not analyzed</span>`}</td>
    <td>${esc(l.contact_permission)}</td>
    <td>${l.missing_fields.map((f) => `<span class="flag">${esc(f)}</span>`).join(" ")}</td>
  </tr>
  <tr class="note-row" data-note="${esc(l.id)}"><td colspan="7"><span class="muted small">Original note:</span> <span class="quote">${unknown(l.source_note)}</span>
    ${l.analysis_source ? `<div class="evidence-inline">${Object.entries(l.evidence).map(([k, q]) => `<span class="ev"><b>${esc(sentence(k))}</b> “${esc(q)}”</span>`).join("")}
    <span class="muted small">via ${l.analysis_source === "ai" ? "AI (validated)" : "rule-based fallback"}</span></div>` : ""}</td></tr>`;
}

$("#analyze-btn").addEventListener("click", (ev) => busy(ev.target, async () => {
  const leads = await api.leads();
  const bar = $("#progress-bar"); $("#progress").hidden = false;
  let done = 0, failed = 0;
  for (const l of leads) {
    $("#import-status").textContent = `Analyzing ${done + 1} of ${leads.length}: ${l.name || l.email}…`;
    try {
      const res = await api.analyze(l.id);
      const row = document.querySelector(`tr[data-lead="${CSS.escape(l.id)}"]`);
      if (row) { const tmp = document.createElement("tbody"); tmp.innerHTML = leadRow(res.lead);
        row.nextElementSibling.replaceWith(tmp.children[1]); row.replaceWith(tmp.children[0]); }
    } catch (e) { failed++; }
    done++; bar.style.width = `${(done / leads.length) * 100}%`;
  }
  $("#import-status").textContent = `Analyzed ${done - failed} of ${leads.length}${failed ? `, ${failed} failed` : ""}. See Recovered opportunities.`;
  setTimeout(() => ($("#progress").hidden = true), 800);
  toast(failed ? `Analysis finished, ${failed} failed` : "Analysis complete", failed ? "error" : "ok");
}));

// ---------------------------------------------------------------- 3. opportunities
let oppData = [], selectedOpp = null, sortKey = "status", sortDir = 1, statusFilter = "";
const segInd = liquidIndicator($("#status-seg"));
$("#status-seg").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  $("#status-seg").querySelectorAll("button").forEach((x) => { x.classList.toggle("active", x === b); x.setAttribute("aria-pressed", String(x === b)); });
  segInd.moveTo(b); statusFilter = b.dataset.v; renderOppTable(true);
});
const statusOrder = { review_ready: 0, dormant: 1, approved: 2, dismissed: 3 };

async function loadOpportunities() {
  requestAnimationFrame(() => segInd.moveTo($("#status-seg .active"), { jump: true }));
  const tbl = $("#opp-table");
  if (!oppData.length) { tbl.innerHTML = SKELETON.oppTable(); busyRegion(tbl, true); }
  try { oppData = await api.opportunities(); renderOppTable(true); renderDetail(); }
  catch (e) { tbl.innerHTML = errorBox(e); }
  finally { busyRegion(tbl, false); }
}

const sorters = {
  buyer: (x) => (x.lead.name || x.lead.email || "").toLowerCase(),
  vehicle: (x) => `${x.vehicle.make} ${x.vehicle.model}`,
  blocker: (x) => x.opportunity.previous_blocker || "zzz",
  price: (x) => x.vehicle.price_cad,
  status: (x) => statusOrder[x.opportunity.status],
};

function renderOppTable(animate = false) {
  const filter = statusFilter;
  const rows = oppData.filter((x) => !filter || x.opportunity.status === filter)
    .sort((a, b) => (sorters[sortKey](a) > sorters[sortKey](b) ? 1 : -1) * sortDir);
  if (!oppData.length) {
    $("#opp-table").innerHTML = `<div class="empty"><strong>No opportunities yet.</strong><p class="muted">Import and analyze the legacy file, then trigger an event on the Demo events screen.</p></div>`;
    return;
  }
  const th = (k, label) => `<th class="sortable" ${sortKey === k ? `aria-sort="${sortDir > 0 ? "ascending" : "descending"}"` : ""}><button type="button" class="th-sort ui-dim ui-focus" data-sort="${k}">${label}<span class="sort-mark" aria-hidden="true">${sortKey === k ? (sortDir > 0 ? "▲" : "▼") : ""}</span></button></th>`;
  $("#opp-table").innerHTML = `<table class="table clickable"><thead><tr>${th("buyer", "Buyer")}${th("vehicle", "Vehicle")}${th("blocker", "Previous obstacle")}
    <th>Current change</th>${th("price", "Price")}${th("status", "Status")}</tr></thead><tbody>
    ${rows.map((x) => `<tr data-id="${esc(x.opportunity.id)}" tabindex="0" class="${x.opportunity.id === selectedOpp ? "selected" : ""}" ${x.opportunity.id === selectedOpp ? `aria-current="true"` : ""} aria-label="${esc(x.lead.name || x.lead.email)}, ${esc(x.vehicle.make)} ${esc(x.vehicle.model)}, ${esc(sentence(x.opportunity.status))}">
      <td><strong>${esc(x.lead.name || x.lead.email)}</strong><div class="muted small">${esc(x.lead.country || "")}</div></td>
      <td><div class="veh-cell">${vehicleImg(x.vehicle, "thumb")}<div><div class="make">${esc(x.vehicle.make)}</div><div class="model">${esc(x.vehicle.model)}</div></div></div></td>
      <td>${x.opportunity.previous_blocker ? esc(blockerLabel[x.opportunity.previous_blocker]) : unknown(null)}</td>
      <td class="small">${esc(x.opportunity.change)}</td>
      <td>${money(x.vehicle.price_cad)}${x.opportunity.reference_currency && x.opportunity.reference_currency !== "CAD"
        ? `<div class="muted small">≈ ${money(x.opportunity.reference_price, x.opportunity.reference_currency)}</div>` : ""}</td>
      <td>${statusPill(x.opportunity.status)}</td></tr>`).join("")}</tbody></table>
    ${rows.length ? "" : `<p class="muted">No opportunities with this status</p>`}`;
  if (animate) enterAll(document.querySelectorAll("#opp-table tbody tr"), { y: 6, blur: 4, stagger: 28 });
  document.querySelectorAll("#opp-table .th-sort").forEach((h) => h.addEventListener("click", () => {
    sortDir = sortKey === h.dataset.sort ? -sortDir : 1; sortKey = h.dataset.sort; renderOppTable();
    $(`#opp-table .th-sort[data-sort="${sortKey}"]`)?.focus();
  }));
  const pick = (r) => { selectedOpp = r.dataset.id; renderOppTable(); renderDetail(); $(`#opp-table tr[data-id="${CSS.escape(selectedOpp)}"]`)?.focus(); };
  document.querySelectorAll("#opp-table tr[data-id]").forEach((r) => {
    r.addEventListener("click", () => pick(r));
    r.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(r); }
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); (e.key === "ArrowDown" ? r.nextElementSibling : r.previousElementSibling)?.focus(); }
    });
  });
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
    ${vehicleImg(v, "hero")}
    <div class="detail-head"><div><h2>${esc(l.name || l.email)}</h2><dl class="meta"><div><dt>Lead</dt><dd>${esc(l.id)}</dd></div><div><dt>Inquiry</dt><dd>${unknown(l.inquiry_date)}</dd></div><div><dt>Consent</dt><dd>${esc(l.contact_permission)}</dd></div></dl></div>${statusPill(o.status)}</div>
    <h3>What changed</h3><p>${esc(o.change)}</p>
    <h3>Why it matches</h3><p>${esc(o.match_reason)}</p>
    <h3>Evidence from the original note</h3>
    ${Object.keys(o.evidence).length ? Object.entries(o.evidence).map(([k, q]) => `<blockquote><span class="ev-k">${esc(k)}</span>“${esc(q)}”</blockquote>`).join("") : `<p class="muted">No quoted evidence</p>`}
    <h3>Still to check</h3><ul class="blockers">${o.remaining_blockers.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>
    <h3>Vehicle</h3><p>${esc(v.make)} ${esc(v.model)}, ${money(v.price_cad)}${o.reference_currency && o.reference_currency !== "CAD" ? ` (≈ ${money(o.reference_price, o.reference_currency)} reference, not landed cost)` : ""}</p>
    ${t ? `<h3>Sales task</h3><div class="task"><p>${esc(t.action)}</p><div class="muted small">Task ${esc(t.status)}${t.outreach ? `, outreach ${esc(t.outreach.replaceAll("_", " "))}` : ""}</div></div>` : ""}
    ${o.status === "review_ready" ? `<h3>Draft follow-up <span class="muted small">(simulated, never sent)</span></h3><pre class="draft">${esc(o.draft_message)}</pre>` : ""}
    <div class="actions">
      ${t && t.status === "open" && o.status === "review_ready" ? `<button class="btn primary ui-press ui-focus" id="approve-btn">Approve task</button>` : ""}
      ${["review_ready", "dormant"].includes(o.status) ? `<button class="btn ghost ui-press ui-press--on-dark ui-focus" id="dismiss-btn">Dismiss</button>` : ""}
    </div>`;
  if (changed) await swapContent(el, html); else el.innerHTML = html;   // blur swap between opportunities
  if (shownDetail !== key) return;
  $("#approve-btn")?.addEventListener("click", (ev) => busy(ev.target, async () => {
    const r = await api.approveTask(t.id);
    toast(r.task.outreach === "simulated_queued" ? "Approved. Follow-up queued (simulation only, nothing sent)." : "Approved. No outreach queued: consent not confirmed.", "ok");
    await loadOpportunities();
  }));
  $("#dismiss-btn")?.addEventListener("click", (ev) => busy(ev.target, async () => {
    await api.dismiss(o.id); toast("Dismissed"); await loadOpportunities();
  }));
}

// ---------------------------------------------------------------- 4. demo events
let catalogLoaded = false;
async function loadDemo() {
  const invBox = $("#inventory");
  if (!invBox.querySelector(".vcard")) { invBox.innerHTML = SKELETON.inventory(); busyRegion(invBox, true); }
  try {
    const [inv, dash] = await Promise.all([api.inventory(), api.dashboard()]);
    if (!catalogLoaded) {
      const cat = await api.catalog();
      $("#arrival-model").innerHTML = cat.map((c) => `<option value="${esc(c.make)}|${esc(c.model)}" ${c.model === "911 GT3 RS" ? "selected" : ""}>${esc(c.make)} ${esc(c.model)}</option>`).join("");
      catalogLoaded = true;
    }
    const prev = $("#price-vehicle").value;
    $("#price-vehicle").innerHTML = inv.filter((v) => v.available).map((v) => `<option value="${esc(v.id)}">${esc(v.make)} ${esc(v.model)} (${money(v.price_cad)})</option>`).join("");
    $("#price-vehicle").value = prev || "veh-002";
    const reservedBefore = $("#arrival-reserved").value;
    $("#arrival-reserved").innerHTML = `<option value="">Add a new vehicle</option>` + inv.filter((v) => v.status === "reserved").map((v) =>
      `<option value="${esc(v.id)}">${esc(v.year)} ${esc(v.make)} ${esc(v.model)} (${esc(v.id)})</option>`).join("");
    $("#arrival-reserved").value = reservedBefore;
    $("#fx-rate").value = dash.fx_cad_per_usd; $("#fx-out").textContent = dash.fx_cad_per_usd;
    $("#fx-rate").dispatchEvent(new Event("sync"));
    const firstInv = !!invBox.querySelector(".sk-block");
    $("#inventory").innerHTML = `<div class="inv-grid">${inv.map((v) => {
      const status = v.status || (v.available ? "available" : "sold");
      const pillClass = status === "available" ? "review_ready" : status === "reserved" ? "dormant" : "dismissed";
      return `<article class="vcard ${status === "available" ? "" : esc(status)}">
      ${vehicleImg(v, "card")}
      <div class="vcard-body"><div class="make">${v.year ? `${esc(v.year)} ` : ""}${esc(v.make)}</div><div class="model">${esc(v.model)}</div>
        <div class="vcard-meta"><div class="vcard-price">${money(v.price_cad)}<small>≈ ${money(v.price_cad / dash.fx_cad_per_usd, "USD")}</small></div>
          <span class="pill ${pillClass}">${esc(status)}</span></div>
        <div class="vcard-foot"><span class="mono">${esc(v.id)}</span><span>Updated ${esc(v.updated_at.slice(0, 10))}</span></div></div></article>`;
    }).join("")}</div>`;
    if (firstInv) enterAll(document.querySelectorAll("#inventory .vcard"), { y: 14, stagger: 40, delay: 80 });
  } catch (e) { invBox.innerHTML = errorBox(e); }
  finally { busyRegion(invBox, false); }
}

async function fire(btn, event) {
  await busy(btn, async () => {
    const r = await api.sendEvent(event);
    const box = $("#event-result"); const wasHidden = box.hidden; box.hidden = false;
    if (r.duplicate) {
      box.innerHTML = `<h2>Replay ignored</h2><p>${esc(r.message)} No duplicate opportunities or tasks were created.</p>`;
    } else {
      box.innerHTML = `<h2>Result</h2><p>${esc(r.message)}</p>${r.changed.length ? `<ul class="changed">${r.changed.map((o) =>
        `<li>${statusPill(o.status)}<span>Lead ${esc(o.lead_id)}: ${esc(o.change)}</span><a class="ui-link ui-focus" href="#opportunities" data-open="${esc(o.id)}">Open opportunity</a></li>`).join("")}</ul>` : ""}`;
      box.querySelectorAll("[data-open]").forEach((a) => a.addEventListener("click", () => (selectedOpp = a.dataset.open)));
    }
    box.getAnimations().forEach((a) => a.cancel()); enter(box, { y: wasHidden ? 10 : 4 });
    toast(r.message, r.duplicate ? "" : "ok");
    loadDemo();
  });
}

$("#arrival-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const [make, model] = $("#arrival-model").value.split("|");
  const id = $("#arrival-id").value.trim();
  const reservedId = $("#arrival-reserved").value;
  fire(e.submitter, { id, type: "inventory.added", vehicle_id: reservedId || (id ? `veh-${id}` : null),
    vehicle: { make, model, price_cad: Number($("#arrival-price").value) } });
});
$("#price-form").addEventListener("submit", (e) => {
  e.preventDefault();
  fire(e.submitter, { id: $("#price-id").value.trim(), type: "vehicle.price_changed", vehicle_id: $("#price-vehicle").value, new_value: $("#price-new").value });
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
  { label: "Overview", hint: "Go to", icon: ICON("M4 13h6V4H4zM14 20h6v-9h-6zM14 4h6v3h-6zM4 20h6v-3H4z"), run: go("overview") },
  { label: "Legacy import", hint: "Go to", icon: ICON("M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19h14"), run: go("import") },
  { label: "Recovered opportunities", hint: "Go to", icon: ICON("M4 17l5-5 4 4 7-8M14 8h6v6"), run: go("opportunities") },
  { label: "Demo events", hint: "Go to", icon: ICON("M13 3L5 13h6l-1 8 8-10h-6z"), run: go("demo") },
  { label: "Use 10-row sample", keywords: "csv load legacy file", icon: ICON("M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5"),
    run: () => { location.hash = "import"; setTimeout(() => $("#sample-btn").click(), 160); } },
  { label: "Use full 100-row dataset", keywords: "csv load legacy file", icon: ICON("M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6"),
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
BetterUI.init(document);   // press, bloom and keyboard-press feedback for .ui-press / .ui-dim
api.health().then((h) => {
  $("#ai-badge").hidden = !h.ai_enabled;
  $("#ai-badge").textContent = "AI extraction on"; $("#ai-badge").className = "badge ok";
}).catch((e) => toast(e.message, "error"));
route();
