package com.borderiq;

import com.borderiq.Models.Event;
import com.fasterxml.jackson.databind.JsonNode;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

/**
 * Starts the server. API routes live under /api, everything else is served from the frontend folder.
 *
 * Config (environment variables):
 *   PORT               default 8080
 *   STORE              postgres (default) | memory
 *   DATABASE_URL       default jdbc:postgresql://localhost:5432/borderiq
 *   DB_USER            default borderiq
 *   DB_PASSWORD        required when STORE=postgres
 *   BORDERIQ_API_TOKEN required, at least 32 characters
 *   ALLOWED_ORIGIN    optional exact origin for a separate frontend dev server
 *   ANTHROPIC_NOTE_PROCESSING_ENABLED explicitly enables sending CRM notes to Anthropic
 *   ANTHROPIC_API_KEY  required only when note processing is explicitly enabled
 *   BORDERIQ_MODEL     default claude-sonnet-5-5
 *   BIND_ADDRESS       default 127.0.0.1
 *   FRONTEND_DIR       default: ../frontend or ./frontend, whichever exists
 */
public class App {
    private static final int MAX_REQUEST_BYTES = 2 * 1024 * 1024;

    interface Handler { Object handle(HttpExchange ex, String body) throws Exception; }

    public static void main(String[] args) throws IOException {
        int port = Integer.parseInt(env("PORT", "8080"));
        String apiToken = requiredEnv("BORDERIQ_API_TOKEN");
        if (apiToken.length() < 32) throw new IllegalStateException("BORDERIQ_API_TOKEN must be at least 32 characters.");
        String allowedOrigin = configuredOrigin();
        Store store;
        if (env("STORE", "postgres").equalsIgnoreCase("memory")) {
            store = new MemoryStore();
            System.out.println("Using in-memory store (data is lost on restart).");
        } else {
            store = new PostgresStore(env("DATABASE_URL", "jdbc:postgresql://localhost:5432/borderiq"),
                env("DB_USER", "borderiq"), requiredEnv("DB_PASSWORD"));
            System.out.println("Connected to PostgreSQL.");
        }
        String allowAnthropicValue = env("ANTHROPIC_NOTE_PROCESSING_ENABLED", "false");
        if (!"true".equalsIgnoreCase(allowAnthropicValue) && !"false".equalsIgnoreCase(allowAnthropicValue)) {
            throw new IllegalStateException("ANTHROPIC_NOTE_PROCESSING_ENABLED must be true or false.");
        }
        boolean allowAnthropic = Boolean.parseBoolean(allowAnthropicValue);
        String anthropicKey = allowAnthropic ? requiredEnv("ANTHROPIC_API_KEY") : null;
        NoteAnalyzer analyzer = new NoteAnalyzer(anthropicKey, env("BORDERIQ_MODEL", "claude-sonnet-5-5"));
        System.out.println(analyzer.aiEnabled() ? "AI extraction: ON" : "AI extraction: OFF (no explicit note-processing opt-in)");
        RecoveryService svc = new RecoveryService(store, analyzer);
        Path frontend = findFrontend();
        HttpServer server = createServer(env("BIND_ADDRESS", "127.0.0.1"), port, apiToken, allowedOrigin,
            svc, analyzer, frontend, Executors.newFixedThreadPool(8));
        server.start();
        System.out.println("BorderIQ running at http://localhost:" + port
            + (frontend == null ? "  (frontend folder not found; API only)" : "  (frontend: " + frontend + ")"));
    }

    static HttpServer createServer(String bindAddress, int port, String apiToken, String allowedOrigin,
                                   RecoveryService svc, NoteAnalyzer analyzer, Path frontend, Executor executor)
            throws IOException {
        Map<String, Handler> routes = new LinkedHashMap<>();
        routes.put("GET /api/health", (ex, b) -> Map.of("ok", true, "ai_enabled", analyzer.aiEnabled()));
        routes.put("POST /api/import", (ex, b) -> svc.importCsv(csvFrom(b)));
        routes.put("POST /api/analyze", (ex, b) -> {
            JsonNode j = jsonBody(b);
            String id = required(j, "lead_id");
            String note = j.hasNonNull("note") ? j.get("note").asText() : null;
            return svc.analyze(id, note);
        });
        routes.put("GET /api/opportunities", (ex, b) -> svc.opportunities());
        routes.put("POST /api/events", (ex, b) -> svc.handleEvent(Json.read(b, Event.class)));
        routes.put("GET /api/events", (ex, b) -> svc.events());
        routes.put("POST /api/tasks/approve", (ex, b) -> svc.approveTask(required(jsonBody(b), "task_id")));
        routes.put("POST /api/opportunities/dismiss", (ex, b) -> svc.dismiss(required(jsonBody(b), "opportunity_id")));
        routes.put("POST /api/opportunities/promote", (ex, b) -> svc.promote(required(jsonBody(b), "opportunity_id")));
        routes.put("GET /api/dashboard", (ex, b) -> svc.dashboard());
        routes.put("GET /api/leads", (ex, b) -> svc.leads());
        routes.put("GET /api/inventory", (ex, b) -> svc.inventory());
        routes.put("GET /api/catalog", (ex, b) -> VehicleCatalog.all());
        routes.put("POST /api/reset", (ex, b) -> { svc.reset(); return Map.of("ok", true); });
        routes.put("GET /api/fixtures/legacy-crm.csv", (ex, b) -> new Raw("text/csv", RecoveryService.resource("/fixtures/legacy_crm.csv")));
        routes.put("GET /api/fixtures/legacy-crm-sample.csv", (ex, b) -> new Raw("text/csv", RecoveryService.resource("/fixtures/legacy_crm_sample.csv")));

        HttpServer server = HttpServer.create(new InetSocketAddress(bindAddress, port), 0);
        server.setExecutor(executor);
        server.createContext("/", ex -> {
            try {
                String path = ex.getRequestURI().getPath();
                if (path.startsWith("/api/")) {
                    if ("OPTIONS".equals(ex.getRequestMethod())) {
                        preflight(ex, allowedOrigin);
                        return;
                    }
                    if (!validBearer(ex.getRequestHeaders().getFirst("Authorization"), apiToken)) {
                        throw new ApiException(401, "A valid bearer token is required.");
                    }
                    Handler h = routes.get(ex.getRequestMethod() + " " + path);
                    if (h == null) throw new ApiException(404, "No route " + ex.getRequestMethod() + " " + path);
                    byte[] requestBytes = ex.getRequestBody().readNBytes(MAX_REQUEST_BYTES + 1);
                    if (requestBytes.length > MAX_REQUEST_BYTES) throw new ApiException(413, "Request body exceeds the 2 MiB limit.");
                    String body = new String(requestBytes, StandardCharsets.UTF_8);
                    Object result = h.handle(ex, body);
                    if (result instanceof Raw r) send(ex, 200, r.type, r.body, allowedOrigin);
                    else send(ex, 200, "application/json", Json.write(result), allowedOrigin);
                } else {
                    serveStatic(ex, frontend, path, allowedOrigin);
                }
            } catch (ApiException e) {
                send(ex, e.status, "application/json", Json.write(Map.of("error", e.getMessage())), allowedOrigin);
            } catch (Exception e) {
                System.err.println("Request failed for " + ex.getRequestURI().getPath() + ": " + e.getClass().getSimpleName());
                send(ex, 500, "application/json", Json.write(Map.of("error", "Internal server error.")), allowedOrigin);
            }
        });
        return server;
    }

    record Raw(String type, String body) {}

    static boolean validBearer(String authorization, String expectedToken) {
        if (authorization == null || authorization.length() < 8
            || !authorization.regionMatches(true, 0, "Bearer ", 0, 7)) return false;
        String suppliedToken = authorization.substring(7).trim();
        return !suppliedToken.isEmpty() && MessageDigest.isEqual(
            suppliedToken.getBytes(StandardCharsets.UTF_8), expectedToken.getBytes(StandardCharsets.UTF_8));
    }

    private static String configuredOrigin() {
        String origin = System.getenv("ALLOWED_ORIGIN");
        if (origin == null || origin.isBlank()) return null;
        URI uri = URI.create(origin);
        if (!("http".equals(uri.getScheme()) || "https".equals(uri.getScheme()))
            || uri.getHost() == null || (uri.getRawPath() != null && !uri.getRawPath().isEmpty())
            || uri.getQuery() != null || uri.getFragment() != null) {
            throw new IllegalStateException("ALLOWED_ORIGIN must be one exact http(s) origin, without a path.");
        }
        return origin;
    }

    private static void preflight(HttpExchange ex, String allowedOrigin) throws IOException {
        String origin = ex.getRequestHeaders().getFirst("Origin");
        if (allowedOrigin == null || !allowedOrigin.equals(origin)) {
            send(ex, 403, "application/json", Json.write(Map.of("error", "Origin is not allowed.")), allowedOrigin);
            return;
        }
        securityHeaders(ex, allowedOrigin);
        ex.getResponseHeaders().set("Access-Control-Allow-Origin", allowedOrigin);
        ex.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        ex.getResponseHeaders().set("Access-Control-Allow-Headers", "Authorization, Content-Type");
        ex.getResponseHeaders().set("Access-Control-Max-Age", "600");
        ex.getResponseHeaders().set("Vary", "Origin");
        ex.sendResponseHeaders(204, -1);
        ex.close();
    }

    /** Accepts raw CSV text, or JSON {"csv": "..."}. */
    private static String csvFrom(String body) {
        String t = body.trim();
        if (t.startsWith("{")) return required(jsonBody(t), "csv");
        return body;
    }

    private static JsonNode jsonBody(String body) {
        if (body == null || body.isBlank()) throw new ApiException(400, "Request body must be JSON.");
        return Json.read(body, JsonNode.class);
    }

    private static String required(JsonNode j, String field) {
        if (!j.hasNonNull(field) || j.get(field).asText().isBlank()) throw new ApiException(400, "\"" + field + "\" is required.");
        return j.get(field).asText();
    }

    private static void send(HttpExchange ex, int status, String type, String body, String allowedOrigin) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", type + "; charset=utf-8");
        ex.getResponseHeaders().set("Cache-Control", "no-store");
        securityHeaders(ex, allowedOrigin);
        String origin = ex.getRequestHeaders().getFirst("Origin");
        if (allowedOrigin != null) ex.getResponseHeaders().set("Vary", "Origin");
        if (allowedOrigin != null && allowedOrigin.equals(origin)) {
            ex.getResponseHeaders().set("Access-Control-Allow-Origin", allowedOrigin);
        }
        ex.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = ex.getResponseBody()) { os.write(bytes); }
    }

    private static void serveStatic(HttpExchange ex, Path root, String path, String allowedOrigin) throws IOException {
        if (root == null) { send(ex, 404, "text/plain", "Frontend folder not found. Set FRONTEND_DIR.", allowedOrigin); return; }
        if (path.equals("/")) path = "/index.html";
        Path file = root.resolve(path.substring(1)).normalize();
        if (!file.startsWith(root) || !Files.isRegularFile(file)) { send(ex, 404, "text/plain", "Not found", allowedOrigin); return; }
        String name = file.getFileName().toString();
        String type = name.endsWith(".html") ? "text/html" : name.endsWith(".css") ? "text/css"
            : name.endsWith(".js") ? "text/javascript" : name.endsWith(".svg") ? "image/svg+xml"
            : name.endsWith(".png") ? "image/png" : "application/octet-stream";
        byte[] bytes = Files.readAllBytes(file);
        ex.getResponseHeaders().set("Content-Type", type.startsWith("text/") ? type + "; charset=utf-8" : type);
        ex.getResponseHeaders().set("Cache-Control", "no-store"); // edits show up on refresh
        securityHeaders(ex, allowedOrigin);
        ex.sendResponseHeaders(200, bytes.length);
        try (OutputStream os = ex.getResponseBody()) { os.write(bytes); }
    }

    private static void securityHeaders(HttpExchange ex, String allowedOrigin) {
        String scriptPolicy = "script-src 'self'";
        if ("/motion-demo.html".equals(ex.getRequestURI().getPath())) {
            scriptPolicy += " 'sha256-" + motionDemoScriptHash() + "'";
        }
        String connectPolicy = "'self' https://fonts.googleapis.com https://fonts.gstatic.com"
            + (allowedOrigin == null ? "" : " " + allowedOrigin);
        ex.getResponseHeaders().set("Content-Security-Policy", "default-src 'self'; " + scriptPolicy
            + "; script-src-attr 'none'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com"
            + "; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data:; media-src 'self' data:"
            + "; connect-src " + connectPolicy + "; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
        ex.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
        ex.getResponseHeaders().set("X-Frame-Options", "DENY");
        ex.getResponseHeaders().set("Referrer-Policy", "no-referrer");
        ex.getResponseHeaders().set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    }

    private static String motionDemoScriptHash() {
        // This is the SHA-256 CSP hash of the inline script in frontend/motion-demo.html.
        return "sVXduST3RqL8QTORLopM0M0klIPfZ7/khs5NBjXnJ74=";
    }

    private static Path findFrontend() {
        String configured = System.getenv("FRONTEND_DIR");
        for (String p : configured != null ? new String[]{configured} : new String[]{"../frontend", "frontend"}) {
            Path path = Path.of(p).toAbsolutePath().normalize();
            if (Files.isRegularFile(path.resolve("index.html"))) return path;
        }
        return null;
    }

    private static String env(String k, String def) {
        String v = System.getenv(k);
        return v == null || v.isBlank() ? def : v;
    }

    private static String requiredEnv(String key) {
        String value = System.getenv(key);
        if (value == null || value.isBlank()) throw new IllegalStateException(key + " must be configured.");
        return value.trim();
    }
}
