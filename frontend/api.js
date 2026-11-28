// Every call to the Java backend lives here. Field names match Models.java (snake_case).
// If the frontend is served by the Java server, API_BASE stays "". If you run a separate
// dev server, set it to "http://localhost:8080".
const API_BASE = "";

async function request(method, path, body, contentType = "application/json") {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers["Content-Type"] = contentType;
    opts.body = contentType === "application/json" ? JSON.stringify(body) : body;
  }
  let res;
  try {
    res = await fetch(API_BASE + path, opts);
  } catch (e) {
    throw new Error("Cannot reach the backend. Check that the local server is running, then try again.");
  }
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`);
  return data;
}

const api = {
  health:        ()          => request("GET", "/api/health"),
  dashboard:     ()          => request("GET", "/api/dashboard"),
  importCsv:     (csvText)   => request("POST", "/api/import", csvText, "text/csv"),
  analyze:       (leadId)    => request("POST", "/api/analyze", { lead_id: leadId }),
  opportunities: ()          => request("GET", "/api/opportunities"),
  sendEvent:     (event)     => request("POST", "/api/events", event),
  approveTask:   (taskId)    => request("POST", "/api/tasks/approve", { task_id: taskId }),
  dismiss:       (oppId)     => request("POST", "/api/opportunities/dismiss", { opportunity_id: oppId }),
  inventory:     ()          => request("GET", "/api/inventory"),
  catalog:       ()          => request("GET", "/api/catalog"),
  leads:         ()          => request("GET", "/api/leads"),
  reset:         ()          => request("POST", "/api/reset", {}),
  sampleCsv:     async ()    => {
    const res = await fetch(API_BASE + "/api/fixtures/legacy-crm-sample.csv");
    if (!res.ok) throw new Error("Could not load the sample file. Retry Load sample CSV or choose a CSV file.");
    return res.text();
  },
  fullCsv:       async ()    => {
    const res = await fetch(API_BASE + "/api/fixtures/legacy-crm.csv");
    if (!res.ok) throw new Error("Could not load the full demo file. Retry Load full demo CSV or choose a CSV file.");
    return res.text();
  },
};
