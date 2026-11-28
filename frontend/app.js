// BorderIQ frontend. Plain JavaScript, no build step. Four screens switched by the URL hash.

// ---------------------------------------------------------------- helpers
const $ = (sel) => document.querySelector(sel);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n, cur = "CAD") => n == null ? "unknown" : `${cur} $${Math.round(n).toLocaleString("en-US")}`;
const unknown = (v) => v == null || v === "" ? `<span class="unknown">unknown</span>` : esc(v);
const statusPill = (s) => `<span class="pill ${esc(s)}">${esc((s || "").replace("_", " "))}</span>`;
const blockerLabel = { price: "Price too high", unavailable: "Car not in stock", other: "Other reason" };
const ago = (iso) => { const s = (Date.now() - new Date(iso)) / 1000; return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : new Date(iso).toLocaleString(); };

function toast(msg, kind = "") {
  const t = $("#toast");
  t.textContent = msg; t.className = `toast ${kind}`; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => (t.hidden = true), 4500);
}

/** Run an async action with a busy button and error toast. */
async function busy(btn, fn) {
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = "Working…"; }
  try { return await fn(); }
  catch (e) { toast(e.message, "error"); }
  finally { if (btn) { btn.disabled = false; btn.textContent = label; } }
}

const errorBox = (e) => `<div class="error-box">${esc(e.message)}</div>`;

// ---------------------------------------------------------------- router
const screens = ["overview", "import", "opportunities", "demo"];
function route() {
  const tab = screens.includes(location.hash.slice(1)) ? location.hash.slice(1) : "overview";
  screens.forEach((s) => ($(`#screen-${s}`).hidden = s !== tab));
  document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
  ({ overview: loadOverview, import: () => {}, opportunities: loadOpportunities, demo: loadDemo })[tab]();
}
window.addEventListener("hashchange", route);

// ---------------------------------------------------------------- 1. overview
async function loadOverview() {
  try {
    const [d, opps] = await Promise.all([api.dashboard(), api.opportunities()]);
    $("#ai-badge").textContent = d.ai_enabled ? "AI extraction on" : "AI off · rule fallback";
    $("#ai-badge").className = `badge ${d.ai_enabled ? "ok" : "warn"}`;
    $("#kpis").innerHTML = [
      ["Restored customers", d.imported_customers, `${d.analyzed_customers} analyzed`],
      ["Ready for review", d.review_ready, `${d.dormant} dormant watches`],
      ["Open sales tasks", d.open_tasks, `${d.approved} approved`],
      ["Potential pipeline", money(d.potential_pipeline_cad), "Projected, not closed sales"],
      ["FX reference", `${d.fx_cad_per_usd} CAD/USD`, d.fx_label],
    ].map(([k, v, sub]) => `<div class="kpi"><div class="kpi-label">${k}</div><div class="kpi-value">${esc(v)}</div><div class="kpi-sub">${esc(sub)}</div></div>`).join("");

    $("#activity").innerHTML = d.recent_activity.length
      ? d.recent_activity.map((a) => `<li><span class="muted small">${ago(a.at)}</span>${esc(a.message)}</li>`).join("")
      : `<li class="muted">Nothing yet. Start on the Legacy import screen.</li>`;

    const ready = opps.filter((x) => x.opportunity.status === "review_ready");
    $("#overview-ready").innerHTML = ready.length
      ? ready.map((x) => `<a class="mini-opp" href="#opportunities" data-open="${esc(x.opportunity.id)}">
          <strong>${esc(x.lead.name || x.lead.email)}</strong> · ${esc(x.vehicle.make)} ${esc(x.vehicle.model)}
          <div class="muted small">${esc(x.opportunity.change)}</div></a>`).join("")
      : `<p class="muted">No recovered deals yet. Import leads, analyze them, then trigger an event.</p>`;
    document.querySelectorAll("[data-open]").forEach((a) => a.addEventListener("click", () => (selectedOpp = a.dataset.open)));
  } catch (e) {
    $("#kpis").innerHTML = errorBox(e);
  }
}

$("#reset-btn").addEventListener("click", (ev) => {
  if (!confirm("Reset the demo? This deletes imported leads, opportunities and events.")) return;
  busy(ev.target, async () => {
    await api.reset();
    csvText = null; $("#preview").innerHTML = ""; $("#import-result").innerHTML = "";
    $("#import-btn").disabled = true; $("#analyze-btn").disabled = true; $("#import-status").textContent = "";
    toast("Demo reset to baseline.", "ok");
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
  const rows = parseCsvPreview(text);
  const total = text.split(/\r?\n/).filter(Boolean).length - 1;
  $("#preview").innerHTML = `<p class="muted small">Preview of <strong>${esc(name)}</strong> (${total} data rows, first ${Math.min(7, total)} shown)</p>
    <div class="table-wrap"><table class="table compact"><thead><tr>${rows[0].map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
    <tbody>${rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  $("#import-btn").disabled = false;
}

$("#file").addEventListener("change", (e) => {
  const f = e.target.files[0]; if (!f) return;
  f.text().then((t) => setCsv(t, f.name));
});
const drop = $("#drop");
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault(); drop.classList.remove("over");
  const f = e.dataTransfer.files[0]; if (f) f.text().then((t) => setCsv(t, f.name));
});
$("#sample-btn").addEventListener("click", (ev) => busy(ev.target, async () => setCsv(await api.sampleCsv(), "legacy_crm_sample.csv (synthetic)")));
$("#full-btn").addEventListener("click", (ev) => busy(ev.target, async () => setCsv(await api.fullCsv(), "legacy_crm.csv (synthetic)")));

$("#import-btn").addEventListener("click", (ev) => busy(ev.target, async () => {
  const r = await api.importCsv(csvText);
  renderImport(r);
  $("#analyze-btn").disabled = r.leads.length === 0;
  $("#import-status").textContent = `${r.summary.customers} customers restored. Next: analyze the notes.`;
  toast("Import finished.", "ok");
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
    <div class="card"><h2>Restored customers <span class="muted small">before → after</span></h2>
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
    ${l.analysis_source ? `<div class="evidence-inline">${Object.entries(l.evidence).map(([k, q]) => `<span class="ev"><b>${esc(k)}</b> “${esc(q)}”</span>`).join("")}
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
  toast("Analysis complete.", failed ? "error" : "ok");
}));

// ---------------------------------------------------------------- 3. opportunities
let oppData = [], selectedOpp = null, sortKey = "status", sortDir = 1;
const statusOrder = { review_ready: 0, dormant: 1, approved: 2, dismissed: 3 };

async function loadOpportunities() {
  $("#opp-table").innerHTML = `<div class="skeleton">Loading…</div>`;
  try { oppData = await api.opportunities(); renderOppTable(); renderDetail(); }
  catch (e) { $("#opp-table").innerHTML = errorBox(e); }
}

const sorters = {
  buyer: (x) => (x.lead.name || x.lead.email || "").toLowerCase(),
  vehicle: (x) => `${x.vehicle.make} ${x.vehicle.model}`,
  blocker: (x) => x.opportunity.previous_blocker || "zzz",
  price: (x) => x.vehicle.price_cad,
  status: (x) => statusOrder[x.opportunity.status],
};

function renderOppTable() {
  const filter = $("#status-filter").value;
  const rows = oppData.filter((x) => !filter || x.opportunity.status === filter)
    .sort((a, b) => (sorters[sortKey](a) > sorters[sortKey](b) ? 1 : -1) * sortDir);
  if (!oppData.length) {
    $("#opp-table").innerHTML = `<div class="empty"><strong>No opportunities yet.</strong><p class="muted">Import and analyze the legacy file, then trigger an event on the Demo events screen.</p></div>`;
    return;
  }
  const th = (k, label) => `<th class="sortable" data-sort="${k}">${label}${sortKey === k ? (sortDir > 0 ? " ▲" : " ▼") : ""}</th>`;
  $("#opp-table").innerHTML = `<table class="table clickable"><thead><tr>${th("buyer", "Buyer")}${th("vehicle", "Vehicle")}${th("blocker", "Previous obstacle")}
    <th>Current change</th>${th("price", "Price")}${th("status", "Status")}</tr></thead><tbody>
    ${rows.map((x) => `<tr data-id="${esc(x.opportunity.id)}" class="${x.opportunity.id === selectedOpp ? "selected" : ""}">
      <td><strong>${esc(x.lead.name || x.lead.email)}</strong><div class="muted small">${esc(x.lead.country || "")}</div></td>
      <td>${esc(x.vehicle.make)} ${esc(x.vehicle.model)}</td>
      <td>${x.opportunity.previous_blocker ? esc(blockerLabel[x.opportunity.previous_blocker]) : unknown(null)}</td>
      <td class="small">${esc(x.opportunity.change)}</td>
      <td>${money(x.vehicle.price_cad)}${x.opportunity.reference_currency && x.opportunity.reference_currency !== "CAD"
        ? `<div class="muted small">≈ ${money(x.opportunity.reference_price, x.opportunity.reference_currency)} ref.</div>` : ""}</td>
      <td>${statusPill(x.opportunity.status)}</td></tr>`).join("")}</tbody></table>
    ${rows.length ? "" : `<p class="muted">No opportunities with this status.</p>`}`;
  document.querySelectorAll("#opp-table th.sortable").forEach((h) => h.addEventListener("click", () => {
    sortDir = sortKey === h.dataset.sort ? -sortDir : 1; sortKey = h.dataset.sort; renderOppTable();
  }));
  document.querySelectorAll("#opp-table tr[data-id]").forEach((r) => r.addEventListener("click", () => {
    selectedOpp = r.dataset.id; renderOppTable(); renderDetail();
  }));
}
$("#status-filter").addEventListener("change", renderOppTable);

function renderDetail() {
  const x = oppData.find((o) => o.opportunity.id === selectedOpp);
  const el = $("#opp-detail");
  if (!x) { el.innerHTML = `<p class="muted">Select an opportunity to see the evidence.</p>`; return; }
  const { opportunity: o, lead: l, vehicle: v, task: t } = x;
  el.innerHTML = `
    <div class="detail-head"><div><h2>${esc(l.name || l.email)}</h2><div class="muted small">${esc(l.id)} · inquiry ${unknown(l.inquiry_date)} · consent ${esc(l.contact_permission)}</div></div>${statusPill(o.status)}</div>
    <h3>What changed</h3><p>${esc(o.change)}</p>
    <h3>Why it matches</h3><p>${esc(o.match_reason)}</p>
    <h3>Evidence from the original note</h3>
    ${Object.keys(o.evidence).length ? Object.entries(o.evidence).map(([k, q]) => `<blockquote><span class="ev-k">${esc(k)}</span>“${esc(q)}”</blockquote>`).join("") : `<p class="muted">No quoted evidence.</p>`}
    <h3>Still to check</h3><ul class="blockers">${o.remaining_blockers.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>
    <h3>Vehicle</h3><p>${esc(v.make)} ${esc(v.model)} · ${money(v.price_cad)}${o.reference_currency && o.reference_currency !== "CAD" ? ` (≈ ${money(o.reference_price, o.reference_currency)} reference, not landed cost)` : ""}</p>
    ${t ? `<h3>Sales task</h3><div class="task"><p>${esc(t.action)}</p><div class="muted small">Task ${esc(t.status)}${t.outreach ? ` · outreach: ${esc(t.outreach.replaceAll("_", " "))}` : ""}</div></div>` : ""}
    ${o.status === "review_ready" ? `<h3>Draft follow-up <span class="muted small">(simulated, never sent)</span></h3><pre class="draft">${esc(o.draft_message)}</pre>` : ""}
    <div class="actions">
      ${t && t.status === "open" && o.status === "review_ready" ? `<button class="btn primary" id="approve-btn">Approve task</button>` : ""}
      ${["review_ready", "dormant"].includes(o.status) ? `<button class="btn ghost" id="dismiss-btn">Dismiss</button>` : ""}
    </div>`;
  $("#approve-btn")?.addEventListener("click", (ev) => busy(ev.target, async () => {
    const r = await api.approveTask(t.id);
    toast(r.task.outreach === "simulated_queued" ? "Approved. Follow-up queued (simulation only, nothing sent)." : "Approved. No outreach queued: consent not confirmed.", "ok");
    await loadOpportunities();
  }));
  $("#dismiss-btn")?.addEventListener("click", (ev) => busy(ev.target, async () => {
    await api.dismiss(o.id); toast("Dismissed."); await loadOpportunities();
  }));
}

// ---------------------------------------------------------------- 4. demo events
let catalogLoaded = false;
async function loadDemo() {
  try {
    const [inv, dash] = await Promise.all([api.inventory(), api.dashboard()]);
    if (!catalogLoaded) {
      const cat = await api.catalog();
      $("#arrival-model").innerHTML = cat.map((c) => `<option value="${esc(c.make)}|${esc(c.model)}" ${c.model === "911 GT3 RS" ? "selected" : ""}>${esc(c.make)} ${esc(c.model)}</option>`).join("");
      catalogLoaded = true;
    }
    const prev = $("#price-vehicle").value;
    $("#price-vehicle").innerHTML = inv.filter((v) => v.available).map((v) => `<option value="${esc(v.id)}">${esc(v.make)} ${esc(v.model)} · ${money(v.price_cad)}</option>`).join("");
    $("#price-vehicle").value = prev || "veh-002";
    const reservedBefore = $("#arrival-reserved").value;
    $("#arrival-reserved").innerHTML = `<option value="">Add a new vehicle</option>` + inv.filter((v) => v.status === "reserved").map((v) =>
      `<option value="${esc(v.id)}">${esc(v.id)} · ${esc(v.year)} ${esc(v.make)} ${esc(v.model)}</option>`).join("");
    $("#arrival-reserved").value = reservedBefore;
    $("#fx-rate").value = dash.fx_cad_per_usd; $("#fx-out").textContent = dash.fx_cad_per_usd;
    $("#inventory").innerHTML = `<table class="table"><thead><tr><th>ID</th><th>Vehicle</th><th>Price (CAD)</th><th>≈ USD ref.</th><th>Status</th><th>Updated</th></tr></thead><tbody>
      ${inv.map((v) => {
        const status = v.status || (v.available ? "available" : "sold");
        const pillClass = status === "available" ? "review_ready" : status === "reserved" ? "dormant" : "dismissed";
        return `<tr><td class="mono small">${esc(v.id)}</td><td>${v.year ? `${esc(v.year)} ` : ""}${esc(v.make)} ${esc(v.model)}</td><td>${money(v.price_cad)}</td>
        <td class="muted">${money(v.price_cad / dash.fx_cad_per_usd, "USD")}</td><td><span class="pill ${pillClass}">${esc(status)}</span></td>
        <td class="muted small">${esc(v.updated_at.slice(0, 10))}</td></tr>`;
      }).join("")}</tbody></table>`;
  } catch (e) { $("#inventory").innerHTML = errorBox(e); }
}

async function fire(btn, event) {
  await busy(btn, async () => {
    const r = await api.sendEvent(event);
    const box = $("#event-result"); box.hidden = false;
    if (r.duplicate) {
      box.innerHTML = `<h2>Replay ignored</h2><p>${esc(r.message)} No duplicate opportunities or tasks were created.</p>`;
    } else {
      box.innerHTML = `<h2>Result</h2><p>${esc(r.message)}</p>${r.changed.length ? `<ul class="changed">${r.changed.map((o) =>
        `<li>${statusPill(o.status)} lead ${esc(o.lead_id)} · ${esc(o.change)} <a href="#opportunities" data-open="${esc(o.id)}">Open →</a></li>`).join("")}</ul>` : ""}`;
      box.querySelectorAll("[data-open]").forEach((a) => a.addEventListener("click", () => (selectedOpp = a.dataset.open)));
    }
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

// ---------------------------------------------------------------- start
api.health().then((h) => {
  $("#ai-badge").textContent = h.ai_enabled ? "AI extraction on" : "AI off · rule fallback";
  $("#ai-badge").className = `badge ${h.ai_enabled ? "ok" : "warn"}`;
}).catch((e) => toast(e.message, "error"));
route();
