// Every call to the Java backend lives here. Field names match Models.java (snake_case).
// If the frontend is served by the Java server, API_BASE stays "". If you run a separate
// dev server, set it to "http://localhost:8080".
const API_BASE = "";
const TOKEN_KEY = "borderiq_api_token";
let tokenPrompt = null;

function requestToken() {
  if (tokenPrompt) return tokenPrompt;
  const dialog = document.querySelector("#api-auth-dialog");
  const form = document.querySelector("#api-auth-form");
  const input = document.querySelector("#api-auth-token");
  const error = document.querySelector("#api-auth-error");
  const cancel = document.querySelector("#api-auth-cancel");
  dialog.showModal();
  input.value = "";
  error.textContent = "";

  tokenPrompt = new Promise((resolve) => {
    const finish = (token) => {
      form.removeEventListener("submit", submit);
      dialog.removeEventListener("cancel", cancelDialog);
      cancel.removeEventListener("click", cancelClick);
      if (dialog.open) dialog.close();
      tokenPrompt = null;
      resolve(token);
    };
    const submit = (event) => {
      event.preventDefault();
      const token = input.value.trim();
      if (token.length < 32) {
        error.textContent = "The API token must be at least 32 characters.";
        input.focus();
        return;
      }
      finish(token);
    };
    const cancelDialog = (event) => {
      event.preventDefault();
      finish(null);
    };
    const cancelClick = () => finish(null);
    form.addEventListener("submit", submit);
    dialog.addEventListener("cancel", cancelDialog);
    cancel.addEventListener("click", cancelClick);
    input.focus();
  });
  return tokenPrompt;
}

async function authorizedFetch(url, options = {}) {
  const send = (token) => fetch(url, {
    ...options,
    headers: { ...options.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  let token = sessionStorage.getItem(TOKEN_KEY);
  let res = await send(token);
  if (res.status !== 401) return res;

  sessionStorage.removeItem(TOKEN_KEY);
  token = await requestToken();
  if (!token) return res;
  sessionStorage.setItem(TOKEN_KEY, token);
  res = await send(token);
  if (res.status === 401) sessionStorage.removeItem(TOKEN_KEY);
  return res;
}

async function responseError(res, fallback) {
  const text = await res.text();
  try {
    const data = text ? JSON.parse(text) : null;
    return new Error((data && data.error) || fallback);
  } catch {
    return new Error(fallback);
  }
}

async function request(method, path, body, contentType = "application/json") {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers["Content-Type"] = contentType;
    opts.body = contentType === "application/json" ? JSON.stringify(body) : body;
  }
  let res;
  try {
    res = await authorizedFetch(API_BASE + path, opts);
  } catch (e) {
    throw new Error("Cannot reach the backend. Check that the local server is running, then try again.");
  }
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`);
  return data;
}

async function requestText(path, fallback) {
  const res = await authorizedFetch(API_BASE + path);
  if (!res.ok) throw await responseError(res, fallback);
  return res.text();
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
  sampleCsv:     ()          => requestText("/api/fixtures/legacy-crm-sample.csv", "Could not load the sample CSV."),
  fullCsv:       ()          => requestText("/api/fixtures/legacy-crm.csv", "Could not load the full demo CSV."),
};
