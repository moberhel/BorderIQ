// Every call to the Java backend lives here. Field names match Models.java (snake_case).
// If the frontend is served by the Java server, API_BASE stays "". If you run a separate
// dev server, set it to "http://localhost:8080".
const API_BASE = "";
const TOKEN_KEY = "borderiq_api_token";
let tokenPrompt = null;

/** Accepts what people really paste: the whole ".env" line, or a quoted value. */
function cleanToken(raw) {
  let t = raw.trim().replace(/^BORDERIQ_API_TOKEN\s*=\s*/i, "").trim();
  if (/^(["']).*\1$/.test(t)) t = t.slice(1, -1).trim();
  return t;
}

const authError = () => Object.assign(new Error("No valid API token was entered. Reload the page to enter it again."), { auth: true });

/**
 * Asks for the API token. `validate(token)` sends the real request with that token and says whether the
 * server accepted it; a rejected token keeps the prompt open with a message so it can be retried in place.
 * Requests that fail at the same moment share one prompt.
 */
function requestToken(validate) {
  if (tokenPrompt) return tokenPrompt;
  const dialog = document.querySelector("#api-auth-dialog");
  const form = document.querySelector("#api-auth-form");
  const input = document.querySelector("#api-auth-token");
  const error = document.querySelector("#api-auth-error");
  const cancel = document.querySelector("#api-auth-cancel");
  const show = document.querySelector("#api-auth-show");
  const submitButton = form.querySelector("[type=submit]");
  const setError = (message) => {
    error.textContent = message;
    if (message) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid");
  };
  const setShown = (shown) => {
    input.type = shown ? "text" : "password";
    show.textContent = shown ? "Hide token" : "Show token";
    show.setAttribute("aria-pressed", String(shown));
  };
  dialog.showModal();
  input.value = "";
  setError("");
  setShown(false);

  tokenPrompt = new Promise((resolve) => {
    let checking = false, done = false;
    const finish = (token) => {
      if (done) return;
      done = true;
      form.removeEventListener("submit", submit);
      dialog.removeEventListener("cancel", cancelDialog);
      cancel.removeEventListener("click", cancelClick);
      show.removeEventListener("click", toggleShown);
      input.value = ""; setShown(false); setError("");
      if (dialog.open) dialog.close();
      tokenPrompt = null;
      resolve(token);
    };
    const submit = async (event) => {
      event.preventDefault();
      if (checking) return;
      const token = cleanToken(input.value);
      if (token.length < 32) {
        setError("The API token must be at least 32 characters. Paste the whole value from the .env file.");
        input.focus();
        return;
      }
      checking = true; cancel.disabled = true; submitButton.disabled = true; submitButton.textContent = "Checking…"; setError("");
      let accepted = false;
      try { accepted = await validate(token); }
      catch { setError("Could not reach the server. Check that it is running, then try again."); }
      checking = false; cancel.disabled = false; submitButton.disabled = false; submitButton.textContent = "Continue";
      if (accepted) { finish(token); return; }
      if (!error.textContent) setError("That token was not accepted. Copy the BORDERIQ_API_TOKEN value from the .env file: only the part after the equals sign.");
      input.focus(); input.select();
    };
    const cancelDialog = (event) => { event.preventDefault(); if (!checking) finish(null); };
    const cancelClick = () => { if (!checking) finish(null); };
    const toggleShown = () => { setShown(input.type === "password"); input.focus(); };
    form.addEventListener("submit", submit);
    dialog.addEventListener("cancel", cancelDialog);
    cancel.addEventListener("click", cancelClick);
    show.addEventListener("click", toggleShown);
    input.focus();
  });
  return tokenPrompt;
}

async function authorizedFetch(url, options = {}) {
  const send = (token) => fetch(url, {
    ...options,
    headers: { ...options.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const res = await send(sessionStorage.getItem(TOKEN_KEY));
  if (res.status !== 401) return res;

  sessionStorage.removeItem(TOKEN_KEY);
  let accepted = null;
  // The prompt checks a token by sending this very request with it, so a wrong one can be retried in place.
  const token = await requestToken(async (candidate) => {
    const attempt = await send(candidate);
    if (attempt.status === 401) return false;
    accepted = attempt;
    return true;
  });
  if (!token) return res;                          // cancelled: the caller reports the 401
  sessionStorage.setItem(TOKEN_KEY, token);
  return accepted || send(token);                  // another request opened the prompt: replay this one with the new token
}

async function responseError(res, fallback) {
  if (res.status === 401) return authError();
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
  if (res.status === 401) throw authError();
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
  promote:       (oppId)     => request("POST", "/api/opportunities/promote", { opportunity_id: oppId }),
  inventory:     ()          => request("GET", "/api/inventory"),
  catalog:       ()          => request("GET", "/api/catalog"),
  leads:         ()          => request("GET", "/api/leads"),
  reset:         ()          => request("POST", "/api/reset", {}),
  sampleCsv:     ()          => requestText("/api/fixtures/legacy-crm-sample.csv", "Could not load the sample CSV."),
  fullCsv:       ()          => requestText("/api/fixtures/legacy-crm.csv", "Could not load the full demo CSV."),
};
