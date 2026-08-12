import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createRouter } from "../backend/src/router.js";
import { registerRoutes } from "../backend/src/routes.js";
import { staticResponseFor } from "../backend/src/static.js";
import {
  isNextAppAsset,
  isNextAppLoginPage,
  patchNextAuthBundle,
  patchNextLoginPage,
} from "../backend/src/next-app.js";
import { canonicalHostRedirect } from "../backend/src/index.js";
import { withSecurityHeaders } from "../backend/src/runtime.js";

const root = process.cwd();
const backend = join(root, "backend");
const required = [
  "README.md",
  "wrangler.jsonc.example",
  "migrations/0001_backend_v2.sql",
  "migrations/0002_graph_outbox.sql",
  "migrations/0003_shell_events.sql",
  "migrations/0004_legacy_staff_auth.sql",
  "migrations/0005_pilot_leads.sql",
  "src/index.js",
  "src/router.js",
  "src/runtime.js",
  "src/auth.js",
  "src/policy.js",
  "src/events.js",
  "src/repositories.js",
  "src/routes.js",
  "src/next-app.js",
  "src/modules/workspace.js",
  "src/modules/pilot-leads.js",
  "src/graph/client.js",
  "src/graph/cypher.js",
  "src/graph/errors.js",
  "src/graph/operations.js",
  "src/graph/sync.js",
  "src/modules/graph.js",
  "src/modules/shell.js",
  "scripts/apply-graph-migrations.mjs",
  "scripts/check-graph.mjs",
  "migrations/graph/0001_neo4j_schema.cypher",
  "migrations/graph/0002_relationship_types_roles.cypher",
  "migrations/graph/0003_departments_access.cypher",
  "migrations/graph/0004_shell_capture_relationships.cypher",
];

for (const file of required) {
  statSync(join(backend, file));
}

const sourceFiles = walk(join(backend, "src")).filter((file) => file.endsWith(".js"));
for (const file of sourceFiles) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout);
    process.exit(result.status || 1);
  }
}

const worker = readFileSync(join(backend, "src/index.js"), "utf8");
const allSource = sourceFiles.map((file) => readFileSync(file, "utf8")).join("\n");
const publicRoutesSource = readFileSync(join(backend, "src/routes.js"), "utf8");
const pricingPageSource = publicRoutesSource.slice(
  publicRoutesSource.indexOf('path: "/pricing"'),
  publicRoutesSource.indexOf('path: "/executive-command-center"'),
);
const migration = readFileSync(join(backend, "migrations/0001_backend_v2.sql"), "utf8");
const graphOutboxMigration = readFileSync(join(backend, "migrations/0002_graph_outbox.sql"), "utf8");
const shellEventsMigration = readFileSync(join(backend, "migrations/0003_shell_events.sql"), "utf8");
const pilotLeadsMigration = readFileSync(join(backend, "migrations/0005_pilot_leads.sql"), "utf8");
const graphSchema = readFileSync(join(backend, "migrations/graph/0001_neo4j_schema.cypher"), "utf8");
const graphAccessSchema = readFileSync(join(backend, "migrations/graph/0002_relationship_types_roles.cypher"), "utf8");
const graphDepartmentSchema = readFileSync(join(backend, "migrations/graph/0003_departments_access.cypher"), "utf8");
const graphShellCaptureSchema = readFileSync(join(backend, "migrations/graph/0004_shell_capture_relationships.cypher"), "utf8");
const config = readFileSync(join(backend, "wrangler.jsonc.example"), "utf8");

assertIncludes(worker, "ctx.waitUntil", "Worker must use ctx.waitUntil for post-response audit work.");
assertIncludes(worker, 'message: "request_failed"', "Worker failures must emit structured runtime diagnostics.");
assertIncludes(worker, "shouldProxyPublicPage", "Worker must proxy public pages to the Azure origin.");
assertIncludes(worker, "proxyPublicPage", "Worker must define a public page proxy helper.");
assertIncludes(allSource, "crypto.randomUUID", "Worker must generate IDs with Web Crypto.");
assertIncludes(migration, "hp_audit_events", "Migration must include audit events table.");
assertIncludes(migration, "hp_outlook_connections", "Migration must include Outlook connection table.");
assertIncludes(migration, "hp_graph_sync_outbox", "Migration must include graph sync outbox table.");
assertIncludes(graphOutboxMigration, "hp_graph_sync_outbox", "Additive graph outbox migration must exist for already-applied D1 databases.");
assertIncludes(shellEventsMigration, "hp_shell_events", "Additive shell event migration must exist.");
assertIncludes(pilotLeadsMigration, "hp_pilot_leads", "Additive pilot lead migration must exist.");
assertIncludes(allSource, "INSERT INTO hp_pilot_leads", "Pilot requests must persist durably in D1.");
assertIncludes(allSource, "PILOT_RATE_LIMITER", "Pilot request intake must use the Cloudflare rate limiter.");
assertIncludes(allSource, 'origin !== "https://highpoints.work"', "Pilot request intake must reject cross-origin browser submissions.");
assertIncludes(allSource, 'import("cloudflare:email")', "Pilot owner notifications must use the Cloudflare email binding.");
assertIncludes(allSource, "Message-ID:", "Pilot owner notifications must include a valid MIME message id.");
assertIncludes(allSource, "/api/v2/shell/events", "Routes must include recovery shell event intake endpoint.");
assertIncludes(allSource, "shell_events_read", "Routes must include secured shell event listing endpoint.");
assertIncludes(allSource, "shell_event", "Shell captures must be scheduled for graph sync.");
assertIncludes(allSource, "workspaceBrief", "Routes must include the workspace brief handler.");
assertIncludes(allSource, "workspaceFlow", "Flow handler must expose workspace flow helpers.");
assertIncludes(allSource, "/api/v2/workspace/brief", "Routes must include the workspace brief endpoint.");
assertIncludes(allSource, "/api/v2/documents/review/batch", "Routes must include the batch review endpoint.");
assertIncludes(allSource, "NEO4J_QUERY_ENDPOINT", "Graph client must validate Neo4j endpoint configuration.");
assertIncludes(allSource, "hp_graph_sync_outbox", "Graph sync must persist failed writes in D1.");
assertIncludes(allSource, "ON CONFLICT(id) DO UPDATE", "Graph outbox must deduplicate idempotent entity sync writes.");
assertIncludes(allSource, "/api/v2/graph/query", "Routes must include graph admin query endpoint.");
assertIncludes(allSource, "role_permissions", "Graph query templates must expose role permissions.");
assertIncludes(allSource, "relationship_catalog", "Graph query templates must expose relationship catalog.");
assertIncludes(allSource, "department_permissions", "Graph query templates must expose department permissions.");
assertIncludes(allSource, "recent_captures", "Graph query templates must expose shell captures.");
assertIncludes(allSource, "function graphRows", "Graph module must normalize Neo4j responses into named rows.");
assertIncludes(allSource, "relationshipTypes", "Graph health must report relationship type catalog counts.");
assertIncludes(graphSchema, "CREATE CONSTRAINT staff_id", "Graph schema must include Staff id constraint.");
assertIncludes(graphSchema, "CREATE CONSTRAINT audit_event_id", "Graph schema must include AuditEvent id constraint.");
assertIncludes(graphAccessSchema, "CREATE CONSTRAINT role_id", "Graph access schema must include Role id constraint.");
assertIncludes(graphAccessSchema, "RelationshipType", "Graph access schema must include relationship type catalog nodes.");
assertIncludes(graphAccessSchema, "HAS_ROLE", "Graph access schema must include Staff-to-Role relationships.");
assertIncludes(graphDepartmentSchema, "ALLOWS", "Graph department schema must include Department-to-Permission relationships.");
assertIncludes(graphShellCaptureSchema, "CAPTURED_AS", "Graph shell schema must include captured entity relationships.");
assertIncludes(config, "NEO4J_QUERY_ENDPOINT", "Wrangler example must include Neo4j Query API endpoint placeholder.");
assertIncludes(config, "NEO4J_DATABASE", "Wrangler example must include Neo4j database placeholder.");
assertIncludes(config, '"GOOGLE_ANALYTICS_ID": "G-Q0R4CKNC7M"', "Wrangler example must preserve the linked HighPoints GA4 web stream.");
assertIncludes(pricingPageSource, 'primaryLabel: "Request a pilot"', "HighPoints pricing must expose a direct pilot-request CTA.");
assertIncludes(allSource, 'mailto:nk@highpoints.work?subject=HighPoints%20Pilot%20Request', "Pilot requests must retain the verified HighPoints business mailbox fallback.");
assertIncludes(allSource, "/api/v2/pilot-leads", "Pricing must submit pilot requests to the durable lead endpoint.");
assertIncludes(allSource, 'track("generate_lead"', "Pilot requests must emit the GA4 generate_lead event.");
assertIncludes(allSource, 'link_url: "mailto:highpoints-business-contact"', "Lead analytics must not expose an email address in GA4 parameters.");
assertIncludes(config, "\"nodejs_compat\"", "Wrangler example must enable nodejs_compat.");
assertIncludes(config, "\"observability\"", "Wrangler example must enable observability.");
assertIncludes(config, '"name": "PILOT_EMAIL"', "Wrangler example must bind owner email notification delivery.");
assertIncludes(config, '"name": "PILOT_RATE_LIMITER"', "Wrangler example must bind pilot request rate limiting.");
assertIncludes(config, "highpoints.work/app.bundle.js", "Wrangler config must route retired app bundle requests through the Worker.");
assertIncludes(config, "highpoints.work/app*", "Wrangler config must route app-entry query strings through the Worker.");
assertIncludes(config, "highpoints.work/vendor/*", "Wrangler config must route retired vendor requests through the Worker.");
assertIncludes(config, "highpoints.work/_next/*", "Wrangler config must route Next app assets through the Worker auth compatibility fix.");
assertIncludes(config, '"pattern": "highpoints.work/login"', "Wrangler config must route the exact login document through the Worker cache fix.");
assertIncludes(config, "highpoints.work/login*", "Wrangler config must route login documents through the Worker cache fix.");
assertIncludes(config, '"pattern": "highpoints.work/next/login"', "Wrangler config must route the exact legacy login alias through the Worker cache fix.");
assertIncludes(config, "highpoints.work/next/login*", "Wrangler config must route the legacy login alias through the Worker cache fix.");
assertIncludes(config, "highpoints.work/favicon.ico", "Wrangler config must route the standard favicon through the Worker.");
assertIncludes(config, "highpoints.work/favicon-16x16.png", "Wrangler config must route the Next app favicon fallback through the Worker.");
assertIncludes(config, '"pattern": "highpoints.work/*"', "Wrangler config must route apex query strings through the Worker.");
assertIncludes(config, "www.highpoints.work/*", "Wrangler config must route www through the canonical-host redirect.");
for (const route of [
  '"pattern": "highpoints.work/"',
  "highpoints.work/robots.txt",
  "highpoints.work/sitemap.xml",
  "highpoints.work/.well-known/*",
  "highpoints.work/healthz",
  "highpoints.work/features",
  "highpoints.work/privacy",
  "highpoints.work/support",
  "highpoints.work/operations-status",
  "highpoints.work/search",
  "highpoints.work/pricing",
  "highpoints.work/executive-command-center",
  "highpoints.work/ai-operations",
  "highpoints.work/workflow-automation",
  "highpoints.work/readiness-assessment",
  "highpoints.work/azure-services",
  "highpoints.work/integrations",
  "highpoints.work/senior-living-operations",
  "highpoints.work/facility-maintenance-software",
  "highpoints.work/survey-readiness",
  "highpoints.work/housekeeping-management",
]) {
  assertIncludes(config, route, `Wrangler config must route ${route} through the Worker.`);
}

assertIncludes(allSource, "const fallbackId = email ? email.split(\"@\")", "Auth fallback must only use trusted Cloudflare Access email.");
assertExcludes(allSource, "const fallbackId = userId ||", "Auth fallback must not trust x-highpoints-user-id without a valid session proof.");
assertIncludes(allSource, "Number(error?.status) !== 403", "Workspace brief must only hide review queue authorization failures.");
assertIncludes(allSource, "Retired HighPoints app loader asset", "Static routes must reject retired loader assets instead of returning HTML as JavaScript.");

for (const [path, status] of [
  ["/app", 307],
  ["/signup", 307],
  ["/app/", 308],
]) {
  const response = staticResponseFor(new URL(`https://highpoints.work${path}`));
  if (!response) throw new Error(`Static app entry smoke check failed for ${path}`);
  if (response.status !== status) throw new Error(`Static app entry ${path} status ${response.status}, expected ${status}`);
  if (response.headers.get("location") !== "https://highpoints.work/login") {
    throw new Error(`Static app entry ${path} redirects to ${response.headers.get("location")}`);
  }
}

const callbackRedirect = staticResponseFor(new URL("https://highpoints.work/app?code=abc&state=xyz"));
if (callbackRedirect.headers.get("location") !== "https://highpoints.work/login?code=abc&state=xyz") {
  throw new Error(`Static app entry must preserve callback query strings, got ${callbackRedirect.headers.get("location")}`);
}

const canonicalRedirect = canonicalHostRedirect(new Request("https://www.highpoints.work/features?source=www"));
if (!canonicalRedirect || canonicalRedirect.status !== 308) {
  throw new Error("www Highpoints requests must permanently redirect to the canonical apex host.");
}
if (canonicalRedirect.headers.get("location") !== "https://highpoints.work/features?source=www") {
  throw new Error(`www redirect target is ${canonicalRedirect.headers.get("location")}`);
}

const hardenedResponse = withSecurityHeaders(new Response("ok"));
for (const header of ["strict-transport-security", "permissions-policy", "referrer-policy", "x-content-type-options", "x-frame-options"]) {
  if (!hardenedResponse.headers.get(header)) throw new Error(`Hardened response is missing ${header}.`);
}

for (const path of ["/next/login", "/api/v2/health"]) {
  if (staticResponseFor(new URL(`https://highpoints.work${path}`))) {
    throw new Error(`Static route must not intercept ${path}`);
  }
}

if (!isNextAppAsset(new URL("https://highpoints.work/_next/static/chunks/app/layout.js"))) {
  throw new Error("Next app assets must be recognized for Worker proxying.");
}
if (isNextAppAsset(new URL("https://highpoints.work/login"))) {
  throw new Error("Next app asset proxy must not intercept page routes.");
}
for (const path of ["/login", "/next/login"]) {
  if (!isNextAppLoginPage(new URL(`https://highpoints.work${path}`))) {
    throw new Error(`Next app login page must recognize ${path}.`);
  }
}
if (isNextAppLoginPage(new URL("https://highpoints.work/dashboard"))) {
  throw new Error("Next app login page proxy must not intercept dashboard routes.");
}

const loginDocument = [
  "<html><head>",
  '<script src="/_next/static/chunks/webpack.js"></script>',
  '<link rel="preload" href="/_next/static/chunks/login.js" as="script">',
  "</head><body><form><input id=\"email\"></form></body></html>",
].join("");
const patchedLoginDocument = patchNextLoginPage(loginDocument);
if (patchedLoginDocument.patches !== 2) {
  throw new Error("Next login document must cache-bust every initial JavaScript asset.");
}
assertIncludes(
  patchedLoginDocument.body,
  "?hp_auth_patch=20260719-1",
  "Next login document must use the current auth patch version.",
);
assertIncludes(
  patchedLoginDocument.body,
  'data-highpoints-login-polish="20260722-1"',
  "Next login document must include the premium login presentation layer.",
);
if (!patchedLoginDocument.polished) {
  throw new Error("Next login document must report the premium presentation layer as applied.");
}
const repatchedLoginDocument = patchNextLoginPage(patchedLoginDocument.body);
if ((repatchedLoginDocument.body.match(/data-highpoints-login-polish=/g) || []).length !== 1) {
  throw new Error("Next login presentation layer must remain idempotent across repeated transforms.");
}
const fragmentWithoutHead = '<script src="/_next/static/chunks/fragment.js"></script>';
const patchedFragment = patchNextLoginPage(fragmentWithoutHead);
if (!patchedFragment.body.includes("?hp_auth_patch=20260719-1") || patchedFragment.polished) {
  throw new Error("Next login transform must preserve cache busting and skip polish safely when </head> is absent.");
}
assertIncludes(
  allSource,
  '"x-highpoints-auth-fix": `legacy-login-redirect-${AUTH_PATCH_VERSION}`',
  "The legacy /next/login alias must redirect to the cache-safe login document.",
);

for (const source of [
  "return await (0,n.BN)(r,{lastLoginAt:(0,n.O5)()},{merge:!0}),{uid:e.uid}",
  "return await (0,i.BN)(t,{lastLoginAt:(0,i.O5)()},{merge:!0}),{uid:e.uid}",
]) {
  const patched = patchNextAuthBundle(source);
  if (patched.patches !== 1) throw new Error("Next auth bundle lastLoginAt write was not patched exactly once.");
  assertIncludes(patched.body, ".catch(error=>console.warn", "Next auth patch must make lastLoginAt best-effort.");
  assertIncludes(patched.body, "{uid:e.uid}", "Next auth patch must preserve the loaded profile.");
}

const unrelatedBundle = "console.log('unrelated Next chunk')";
const unpatched = patchNextAuthBundle(unrelatedBundle);
if (unpatched.patches !== 0 || unpatched.body !== unrelatedBundle) {
  throw new Error("Next auth patch must leave unrelated JavaScript unchanged.");
}

for (const path of ["/app.bundle.js", "/vendor/react.production.min.js"]) {
  const response = staticResponseFor(new URL(`https://highpoints.work${path}`));
  if (!response) throw new Error(`Retired app asset smoke check failed for ${path}`);
  if (response.status !== 410) throw new Error(`Retired app asset ${path} status ${response.status}, expected 410`);
  if (!response.headers.get("content-type")?.includes("text/plain")) {
    throw new Error(`Retired app asset ${path} content type ${response.headers.get("content-type")}`);
  }
}

for (const path of ["/apple-touch-icon.png", "/favicon.ico", "/favicon-16x16.png"]) {
  const icon = staticResponseFor(new URL(`https://highpoints.work${path}`));
  if (!icon || icon.status !== 302 || icon.headers.get("location") !== "https://highpoints.work/icons/icon-192.webp") {
    throw new Error(`Static route must redirect ${path} to the packaged app icon`);
  }
}

const router = createRouter();
registerRoutes(router);
for (const [method, path] of [
  ["GET", "/"],
  ["GET", "/robots.txt"],
  ["GET", "/sitemap.xml"],
  ["GET", "/.well-known/microsoft-identity-association.json"],
  ["GET", "/healthz"],
  ["GET", "/api/v2/health"],
  ["POST", "/api/v2/pilot-leads"],
  ["GET", "/api/v2/outlook/status"],
  ["GET", "/api/v2/documents/review"],
  ["POST", "/api/v2/workspace/brief"],
  ["POST", "/api/v2/outlook/disconnect"],
  ["GET", "/api/v2/shell/events"],
  ["POST", "/api/v2/shell/events"],
  ["POST", "/api/v2/documents/review/abc/decision"],
  ["POST", "/api/v2/documents/review/batch"],
  ["GET", "/api/v2/graph/health"],
  ["GET", "/api/v2/graph/entity/Staff/staff-1"],
]) {
  if (!router.match(method, path)) throw new Error(`Route smoke check failed for ${method} ${path}`);
}

for (const [path, contentType, marker] of [
  ["/", "text/html", "Run every facility workflow"],
  ["/features", "text/html", "HighPoints features"],
  ["/pricing", "text/html", "Pricing"],
  ["/robots.txt", "text/plain", "Sitemap: https://highpoints.work/sitemap.xml"],
  ["/sitemap.xml", "application/xml", "https://highpoints.work/features"],
  ["/.well-known/microsoft-identity-association.json", "application/json", "associatedApplications"],
  ["/healthz", "text/plain", "ok"],
]) {
  const match = router.match("GET", path);
  const response = await match.route.handler({ env: { GOOGLE_ANALYTICS_ID: "G-Q0R4CKNC7M" } });
  const body = await response.text();
  if (response.status !== 200) throw new Error(`Public route ${path} status ${response.status}, expected 200`);
  if (!response.headers.get("content-type")?.includes(contentType)) {
    throw new Error(`Public route ${path} content type ${response.headers.get("content-type")}`);
  }
  assertIncludes(body, marker, `Public route ${path} must include ${marker}.`);
  if (contentType === "text/html") {
    assertIncludes(body, "https://www.googletagmanager.com/gtag/js?id=G-Q0R4CKNC7M", `Public route ${path} must load the linked GA4 web stream.`);
    assertIncludes(body, 'track("workspace_launch"', `Public route ${path} must measure workspace launches.`);
    assertIncludes(body, 'track("engaged_public_visit"', `Public route ${path} must measure qualified engagement.`);
    if (path === "/pricing") {
      assertIncludes(body, 'id="pilot-form"', "Pricing must render the pilot request form.");
      assertIncludes(body, 'fetch("/api/v2/pilot-leads"', "Pilot form must call the durable lead endpoint.");
      assertIncludes(body, 'name="contactConsent"', "Pilot form must require contact consent.");
    }
  }
}

const validPilotRequest = new Request("https://highpoints.work/api/v2/pilot-leads", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    mode: "validate",
    name: "Release Check",
    email: "release-check@example.com",
    organization: "HighPoints Validation",
    facilityCount: "2-5",
    timeline: "planning",
    challenge: "Validate the public pilot intake contract without creating a production lead.",
    contactConsent: true,
  }),
});
const pilotRoute = router.match("POST", "/api/v2/pilot-leads");
const pilotValidation = await pilotRoute.route.handler({ request: validPilotRequest, env: {}, requestId: "validation" });
const pilotValidationBody = await pilotValidation.json();
if (pilotValidation.status !== 200 || !pilotValidationBody.validated || pilotValidationBody.submitted) {
  throw new Error("Pilot intake validation mode must validate without creating or notifying a lead.");
}

console.log(`validated backend: ${sourceFiles.length} source file(s), ${required.length} required artifact(s)`);

function walk(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function assertIncludes(text, needle, message) {
  if (!text.includes(needle)) throw new Error(message);
}

function assertExcludes(text, needle, message) {
  if (text.includes(needle)) throw new Error(message);
}
