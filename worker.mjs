import { handleShipsiteAuth } from "./lib/shipsite-auth.mjs";
import { handleShipsiteRelay } from "./lib/shipsite-relay.mjs";

// CSP script-src (CSP_SCRIPT_SRC wrangler var):
//   unset / anything else -> no script-src of either kind (the default). The
//                            enforced header still carries base-uri,
//                            object-src, frame-src, frame-ancestors and
//                            form-action on every response.
//   "enforce"             -> script-src joins the enforced header, by an
//                            explicit per-site decision.
// The default used to be Content-Security-Policy-Report-Only with no report
// endpoint: it enforced nothing, reported nowhere, and every browser logged a
// console error about it on every page, which the QA tester reported as the
// site's defect (Mashup Creator run_0a7bd2d5-2e9-infra-qa, 2026-11-14).
// Enforcing by default is not safe yet: the sites' ad and analytics tags load
// scripts the allowlist cannot foresee, and a blocked script is a broken tool
// or lost revenue that nothing on the page reports.
// The enforce allowlist comes from dist/__shipsite/csp.json (written by the
// postbuild generate-csp-manifest.mjs): per-route sha256 hashes for inline
// scripts plus the sanctioned external script hosts, with 'wasm-unsafe-eval'
// and blob: for the in-browser tools (WebAssembly decoders, blob-URL workers
// and audio worklets). A missing manifest or an unmapped route fails open: no
// script-src is sent for that response, with a console note so the gap is
// observable.
const cspManifestCache = new WeakMap();

// The site's analytics report through its own Content-Security-Policy. A
// feature that reaches another host (sign-in, payments, a model download)
// adds that host to the header's connect-src or script-src; the measurement
// hosts stay beside it, whatever else the header names. Pitch Changer
// (2026-12-10): the build that turned sign-in on wrote `connect-src 'self'`
// plus Google's sign-in hosts, and every GA4 and Plausible hit was refused
// while the page still carried both tags. withMeasurementHosts runs on the
// final header, so the header can grow anywhere above it. A directive the
// header leaves out allows everything already; with default-src only, the
// directive is spelled out from it. Must stay a superset of what
// shared/measurement-csp.ts reads on the live page.
const MEASUREMENT_SCRIPT_HOSTS = [
  "https://www.googletagmanager.com", "https://*.googletagmanager.com",
  "https://www.google-analytics.com", "https://*.google-analytics.com",
  "https://www.clarity.ms", "https://*.clarity.ms",
  "https://static.cloudflareinsights.com",
  "https://plausible.io",
];
const MEASUREMENT_CONNECT_HOSTS = [
  ...MEASUREMENT_SCRIPT_HOSTS,
  "https://*.analytics.google.com", "https://www.google.com",
  "https://cloudflareinsights.com",
];

/** `policy` with the measurement hosts (plus `extraHosts`: the site's own Plausible and ad hosts from csp.json) in its connect-src and script-src. */
export function withMeasurementHosts(policy, extraHosts = []) {
  const parts = String(policy ?? "").split(";").map((part) => part.trim()).filter(Boolean);
  const named = (name) => parts.findIndex((part) => part.split(/\s+/)[0].toLowerCase() === name);
  const fallback = named("default-src");
  for (const [directive, hosts] of [["connect-src", MEASUREMENT_CONNECT_HOSTS], ["script-src", MEASUREMENT_SCRIPT_HOSTS]]) {
    let at = named(directive);
    if (at < 0) {
      if (fallback < 0) continue;
      parts.push(`${directive} ${parts[fallback].split(/\s+/).slice(1).join(" ")}`.trim());
      at = parts.length - 1;
    }
    const [name, ...sources] = parts[at].split(/\s+/);
    const kept = sources.filter((source) => source.toLowerCase() !== "'none'");
    const have = new Set(kept.map((source) => source.toLowerCase()));
    const added = [...hosts, ...extraHosts.filter((host) => /^https:\/\/[a-z0-9*.-]+$/i.test(String(host)))].filter((host) => !have.has(host.toLowerCase()) && have.add(host.toLowerCase()));
    if (!added.length && kept.length === sources.length) continue;
    parts[at] = [name, ...(kept.length || added.length ? [...kept, ...added] : ["'none'"])].join(" ");
  }
  return parts.join("; ");
}

function loadCspManifest(env, requestUrl) {
  let cached = cspManifestCache.get(env.ASSETS);
  if (!cached) {
    cached = env.ASSETS.fetch(new URL("/__shipsite/csp.json", requestUrl))
      .then(async (response) => {
        if (!response.ok) throw new Error(`status_${response.status}`);
        const manifest = await response.json();
        if (!manifest || typeof manifest !== "object" || typeof manifest.routes !== "object" || manifest.routes === null) {
          throw new Error("malformed_manifest");
        }
        return manifest;
      })
      .catch((error) => {
        console.warn(`csp-manifest-unavailable: withholding script-src (fail-open): ${error?.message ?? error}`);
        return null;
      });
    cspManifestCache.set(env.ASSETS, cached);
  }
  return cached;
}

// Request pathname -> manifest route key. Must stay behavior-identical to
// routeKeyForDistPath in scripts/generate-csp-manifest.mjs.
export function cspRouteKey(pathname) {
  let path = pathname;
  if (path.endsWith("/index.html")) path = path.slice(0, -"/index.html".length);
  else if (path.endsWith(".html")) path = path.slice(0, -".html".length);
  while (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return path === "" ? "/" : path;
}

// huggingface.co answers a model download whose Referer is a *.workers.dev
// page with a 404 and no CORS header, while the same request with no Referer,
// or with a custom-domain or pages.dev Referer, gets its CDN redirect and
// Access-Control-Allow-Origin (measured 2026-11-17). Under
// strict-origin-when-cross-origin every preview's on-device model failed to
// load and the tool fell back silently (Mashup Creator HTDemucs). A page on
// workers.dev (previews, dev Workers, a site with no domain yet) therefore
// sends no Referer off its own origin; a site on its own domain keeps the
// default policy, so ad networks, partners' referral reports and API keys
// restricted by referrer still see where the visitor came from. Must stay
// behavior-identical to referrerPolicyFor in worker.backend.mjs.
export function referrerPolicyFor(requestUrl) {
  let host = "";
  try { host = new URL(requestUrl).hostname.toLowerCase(); } catch { /* unparsable: strictest */ return "same-origin"; }
  return host === "workers.dev" || host.endsWith(".workers.dev") ? "same-origin" : "strict-origin-when-cross-origin";
}

// Search hygiene the asset layer leaves out (claude-seo audit of Beat Maker,
// 2026-11-18). Must stay behavior-identical to the same functions in
// worker.backend.mjs.
// - A visitor or crawler on plain http is sent to https once, permanently.
//   HSTS only works after a first https visit, and http answered 200, so
//   every page also existed at a second, insecure URL. Local hosts
//   (wrangler dev, the local stack) keep http.
export function httpsRedirectFor(requestUrl) {
  let url;
  try { url = new URL(requestUrl); } catch { return null; }
  if (url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || /^[\d.]+$/.test(host) || host.startsWith("[")) return null;
  url.protocol = "https:";
  return url.toString();
}

// - A page or crawler request is moved with 301. Any other method (a
//   webhook or form POST sent to http) gets 308, because a 301 lets the
//   client resend it as a GET without its body.
export function httpsRedirectStatus(method) {
  return method === "GET" || method === "HEAD" ? 301 : 308;
}

// - The asset layer's trailing-slash redirect (/pricing -> /pricing/) is a
//   307, which says "temporary"; the slash URL is the canonical one for
//   good, so the redirect says so (308 keeps the method like 307 does).
export function permanentRedirectStatus(status) {
  return status === 307 ? 308 : status;
}

// - Next's hashed build output (/_next/static/), and the platform files
//   emit-static-assets.mjs names by their hash (/__shipsite/static/), never
//   change under their name, yet they were served max-age=0, so every page
//   view re-checked every script and stylesheet. Hashed files are cached for
//   a year, on a 304 too, since a revalidation answer replaces the cached
//   headers.
export function cacheControlFor(pathname, status) {
  return (status === 200 || status === 304) && (pathname.startsWith("/_next/static/") || pathname.startsWith("/__shipsite/static/")) ? "public, max-age=31536000, immutable" : null;
}

export function publicHostRedirect(request, env) {
  if (env.SHIPSITE_ENVIRONMENT !== "production" || !["GET", "HEAD"].includes(request.method)) return null;
  const url = new URL(request.url);
  let site;
  try { site = new URL(env.NEXT_PUBLIC_SITE_URL); } catch { return null; }
  if (site.protocol !== "https:" || site.port || site.pathname !== "/" || url.port || url.protocol !== "https:" ||
      !site.hostname.includes(".") || /(?:^|\.)(?:workers\.dev|pages\.dev|localhost)$/.test(site.hostname)) return null;
  const twin = site.hostname.startsWith("www.") ? site.hostname.slice(4) : "www." + site.hostname;
  if (url.hostname !== twin || !/^\/(?:[a-z0-9-]+\/)*[a-z0-9-]*$|^\/(?:robots\.txt|sitemap\.xml)$/i.test(url.pathname) ||
      /\/(?:api|auth|oauth|callback|login|logout|sign-?in|sign-?up|account|billing|checkout|pay|payment|webhook|admin)(?:\/|$)/i.test(url.pathname) ||
      /(?:^|[?&])(?:code|token|state|session_id)=/i.test(url.search)) return null;
  url.hostname = site.hostname;
  return url.href;
}

// Keep only public content-addressed styles at the edge. Never substitute a
// different version for a replay, or cache the HTML of a missing asset.
async function retainedStyle(request, response, env, ctx) {
  const url = new URL(request.url);
  if (env.SHIPSITE_ENVIRONMENT !== "production" || request.method !== "GET" || url.search ||
      request.headers.has("Authorization") || request.headers.has("Range") ||
      !/^\/(?:_next\/static\/(?:chunks|css)|__shipsite\/static)\/(?:recipe\.)?[a-z0-9_-]{8,}\.css$/i.test(url.pathname)) return response;
  try {
    const cache = globalThis.caches?.default;
    if (!cache) return response;
    if (response.status === 404) {
      const old = await cache.match(url.href);
      if (old?.status === 200 && old.headers.get("X-Shipsite-Style") === "1" && /^text\/css\b/i.test(old.headers.get("Content-Type"))) return old;
    }
    if (ctx?.waitUntil && response.status === 200 && /^text\/css\b/i.test(response.headers.get("Content-Type")) &&
        !response.headers.has("Set-Cookie") && !/private|no-store/i.test(response.headers.get("Cache-Control"))) {
      const copy = new Response(response.clone().body, { headers: {
        "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=2592000, immutable", "X-Shipsite-Style": "1",
      } });
      ctx.waitUntil(cache.put(url.href, copy).catch(() => {}));
    }
  } catch { /* Cache availability never blocks asset delivery. */ }
  return response;
}

// ---------------------------------------------------------------------------
// This site's own API (the Worker is run-first, so /api/* never reaches ASSETS).
//   POST /api/contact          — contact form messages, stored in D1
//   GET  /api/pay/status       — this site sells nothing (owner decision:
//                                free tool only), so the status answers
//                                ready:false and checkout stays disabled
//   /api/auth/*                — unified Google sign-in via the platform kit
//                                (lib/shipsite-auth.mjs) when its broker pair
//                                is bound; honest fallbacks when it is not
// ---------------------------------------------------------------------------
function apiJson(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function storeContactMessage(request, env) {
  let payload;
  try { payload = await request.json(); } catch { return apiJson({ ok: false, error: "invalid_json" }, 400); }
  const email = typeof payload?.email === "string" ? payload.email.trim() : "";
  const message = typeof payload?.message === "string" ? payload.message.trim() : "";
  const subject = typeof payload?.subject === "string" ? payload.subject.trim().slice(0, 200) : "";
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return apiJson({ ok: false, error: "email_required" }, 400);
  if (!message || message.length < 2) return apiJson({ ok: false, error: "message_required" }, 400);
  if (message.length > 10000) return apiJson({ ok: false, error: "message_too_long" }, 413);
  const db = env.DB;
  if (!db) return apiJson({ ok: false, error: "storage_unavailable" }, 503);
  const table = String(env.SHIPSITE_CONTACT_TABLE ?? "shipsite_contact_messages");
  const idBytes = crypto.getRandomValues(new Uint8Array(8));
  const id = "msg_" + Array.from(idBytes).map((b) => b.toString(16).padStart(2, "0")).join("");
  try {
    await db.prepare(
      `INSERT INTO ${table} (id, path, payload, created_at) VALUES (?, ?, ?, ?)`
    ).bind(id, new URL(request.url).pathname, JSON.stringify({ email, message, subject }), new Date().toISOString()).run();
  } catch {
    return apiJson({ ok: false, error: "storage_unavailable" }, 503);
  }
  return apiJson({ ok: true, stored: true, id }, 200);
}

// POST /api/_site/events — the page kit (lib/shipsite-events.ts) reports
// task_start, task_complete, export, export_start, next_step_click and
// page_view here. One row per event in shipsite_events; a failure to store
// never blocks the visitor, so it answers ok:false only when storage is
// genuinely missing. No cleanup side effect: retention is the owner's call.
// Server-only event names are written straight to D1 by the checkout route or
// webhook (with "evs_" ids), never accepted from a browser POST.
const SERVER_ONLY_EVENTS = new Set([
  "purchase",
  "refund",
  "paid_task",
  "checkout_started",
  "checkout_completed",
  "checkout_expired",
  "payment_failed",
]);

async function storeEvent(request, env) {
  const db = env.DB;
  if (!db) return apiJson({ ok: false, error: "storage_unavailable" }, 503);
  let payload;
  try { payload = await request.json(); } catch { return apiJson({ ok: false, error: "invalid_json" }, 400); }
  const name = typeof payload?.name === "string" ? payload.name.trim() : "";
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(name) || SERVER_ONLY_EVENTS.has(name)) {
    return apiJson({ ok: false, error: "invalid_event_name" }, 400);
  }
  const rawPath = typeof payload?.path === "string" ? payload.path.slice(0, 500) : "/";
  const path = rawPath.split("?")[0].split("#")[0] || "/";
  const props = { ...(payload?.props && typeof payload.props === "object" && !Array.isArray(payload.props) ? payload.props : {}) };
  const sid = typeof payload?.sid === "string" && payload.sid ? payload.sid.slice(0, 64) : null;
  if (request.headers.get("x-shipsite-probe") === "1" || request.headers.get("x-shipsite-qa-visit")) {
    props.probe = 1;
  }
  if (!sid) delete props.attempt_id;
  delete props.site_version_id_override;
  const occurredAt = new Date().toISOString();
  const idBytes = crypto.getRandomValues(new Uint8Array(8));
  const id = "evt_" + Array.from(idBytes).map((b) => b.toString(16).padStart(2, "0")).join("");
  try {
    await db.prepare(
      "INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(id, name, path, JSON.stringify(props), occurredAt, sid).run();
  } catch {
    return apiJson({ ok: false, error: "storage_unavailable" }, 503);
  }
  return apiJson({ ok: true, stored: true, id }, 200);
}

// Fallback Google handlers, run only when handleShipsiteAuth returned null
// (the platform bridge pair is unbound on this environment). They keep the
// legacy shape of the routes honest without inventing a new OAuth flow: no
// credentials are looked up, no broker error is fallen back on, and nothing
// here ever creates a session.
function wantsBrowser(request) {
  const mode = request.headers.get("sec-fetch-mode");
  if (mode === "navigate") return true;
  if (mode === "cors" || mode === "no-cors") return false;
  const accept = request.headers.get("accept") ?? "";
  return accept.includes("text/html");
}

// Clears both session cookies (HttpOnly token and its readable hint) with the
// same attributes the auth kit writes them with.
function clearSessionCookieHeaders() {
  const attrs = "Path=/; Max-Age=0; SameSite=Lax";
  return [`shipsite_session=; ${attrs}; HttpOnly; Secure`, `shipsite_session_hint=; ${attrs}`];
}

async function sessionFromRequest(request, env) {
  const db = env.DB;
  if (!db) return null;
  const token = (request.headers.get("cookie") ?? "")
    .split(";").map((part) => part.trim())
    .find((part) => part.startsWith("shipsite_session="))?.slice("shipsite_session=".length) ?? "";
  if (!token) return null;
  const tokenHash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))
    .then((buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join(""));
  try {
    const row = await db.prepare(
      "SELECT user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash=? LIMIT 1"
    ).bind(tokenHash).first();
    if (!row) return null;
    if (!row.expires_at || new Date(row.expires_at).getTime() <= Date.now()) return null;
    return { sub: row.user_sub ?? null, email: row.user_email ?? null };
  } catch {
    return null;
  }
}

function signUnavailableResponse(request, status = 409) {
  if (wantsBrowser(request)) {
    const url = new URL(request.url);
    url.pathname = "/";
    url.search = "sign-in=unavailable";
    return new Response(null, { status: 302, headers: { Location: url.toString(), "Cache-Control": "no-store" } });
  }
  return apiJson({ ok: false, error: "sign_in_not_configured" }, status);
}

// Shared Stripe fulfillment. It receives an ALREADY VERIFIED event: it never
// checks Stripe-Signature or OWNER_RELAY_SECRET, and never parses headers.
// /api/pay/webhook (direct, verified with STRIPE_WEBHOOK_SECRET) and the
// shipsite relay mount (verified by handleShipsiteRelay with
// OWNER_RELAY_SECRET) both call it. Dedupe is by Stripe event id AND the
// order's business effect, across both entry paths. Returns true only after
// the DB writes commit; throws or returns false on failure so Stripe retries.
async function fulfillStripeEvent(event, env) {
  const db = env.DB;
  if (!db) return false;
  const type = String(event?.type ?? "");
  const obj = event?.data?.object ?? {};
  const now = new Date().toISOString();

  // Cross-path dedupe by Stripe event id. If the insert loses the race the
  // event was already processed by the other entry path.
  if (event?.id) {
    try {
      const inserted = await db.prepare(
        "INSERT OR IGNORE INTO shipsite_fulfilled_events (event_id, type, received_at) VALUES (?, ?, ?)"
      ).bind(String(event.id), type, now).run();
      if (!inserted?.meta?.changes) return true; // already fulfilled elsewhere
    } catch (error) {
      console.warn(`fulfill:dedupe-table-unavailable:${error?.message ?? error}`);
    }
  }

  const metadata = obj?.metadata ?? {};
  const projectId = typeof metadata.shipsite_project_id === "string" ? metadata.shipsite_project_id : null;
  const orderId = metadata.order_id ?? obj?.client_reference_id ?? null;
  const tier = typeof metadata.shipsite_tier_id === "string" ? metadata.shipsite_tier_id : null;
  const livemode = event?.livemode === true;
  const amount = typeof obj?.amount_total === "number" ? obj.amount_total : typeof obj?.amount_paid === "number" ? obj.amount_paid : typeof obj?.amount === "number" ? obj.amount : null;
  const currency = typeof obj?.currency === "string" ? obj.currency : null;

  const loadOrder = async () => {
    if (!orderId) return null;
    return db.prepare("SELECT * FROM shipsite_orders WHERE order_id=? LIMIT 1").bind(String(orderId)).first();
  };
  const writeOrder = async (orderIdValue, patch) => {
    const sets = Object.keys(patch).map((k) => `${k}=?`).join(", ");
    await db.prepare(`UPDATE shipsite_orders SET ${sets}, updated_at=? WHERE order_id=?`)
      .bind(...Object.values(patch), now, orderIdValue).run();
  };
  const setEntitlement = async (buyerSub, buyerEmail, tierId, status) => {
    if (!buyerSub && !buyerEmail) return;
    await db.prepare(
      `INSERT INTO shipsite_entitlements (buyer_sub, buyer_email, tier, status, livemode, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(buyer_sub, buyer_email) DO UPDATE SET tier=excluded.tier, status=excluded.status, livemode=excluded.livemode, updated_at=excluded.updated_at`
    ).bind(buyerSub, buyerEmail, tierId, status, livemode ? 1 : 0, now).run();
  };

  switch (type) {
    case "checkout.session.completed": {
      const order = await loadOrder();
      if (!order) {
        console.log(`fulfill:checkout-no-local-order:${orderId ?? "none"}`);
        return true; // acknowledge; never grant from an unknown order
      }
      if (order.project_id !== env.SHIPSITE_PROJECT_ID) return true;
      if (order.livemode !== (livemode ? 1 : 0)) { console.log("fulfill:livemode-mismatch"); return false; }
      if (tier && order.tier && order.tier !== tier) { console.log("fulfill:tier-mismatch"); return false; }
      if (amount != null && order.amount_total != null && order.amount_total !== amount) { console.log("fulfill:amount-mismatch"); return false; }
      if (currency && order.currency && order.currency !== currency) { console.log("fulfill:currency-mismatch"); return false; }
      const buyerSub = obj?.client_details?.user_sub ?? order.buyer_sub ?? null;
      const buyerEmail = obj?.customer_details?.email ?? order.buyer_email ?? null;
      await db.batch([
        db.prepare("UPDATE shipsite_orders SET status='paid', buyer_sub=?, buyer_email=?, stripe_session_id=?, stripe_customer_id=?, stripe_payment_intent=?, updated_at=? WHERE order_id=?")
          .bind(buyerSub, buyerEmail, obj?.id ?? null, obj?.customer ?? null, obj?.payment_intent ?? null, now, String(orderId)),
        db.prepare(
          `INSERT INTO shipsite_entitlements (buyer_sub, buyer_email, tier, status, livemode, updated_at)
           VALUES (?, ?, ?, 'active', ?, ?)
           ON CONFLICT(buyer_sub, buyer_email) DO UPDATE SET tier=excluded.tier, status='active', livemode=excluded.livemode, updated_at=excluded.updated_at`
        ).bind(buyerSub, buyerEmail, order.tier ?? tier, livemode ? 1 : 0, now),
      ]);
      return true;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated": {
      const order = await loadOrder() ?? await db.prepare("SELECT * FROM shipsite_orders WHERE stripe_subscription_id=? LIMIT 1").bind(obj?.id ?? "").first();
      if (!order) { console.log(`fulfill:subscription-no-local-order:${obj?.id ?? "none"}`); return true; }
      const status = ["active", "trialing"].includes(obj?.status) ? "active" : obj?.status === "canceled" ? "canceled" : "past_due";
      await db.batch([
        db.prepare("UPDATE shipsite_orders SET status=?, stripe_subscription_id=?, updated_at=? WHERE order_id=?")
          .bind(status === "active" ? "paid" : status, obj?.id ?? null, now, String(order.order_id)),
        setEntitlement(order.buyer_sub, order.buyer_email, tier ?? order.tier, status),
      ]);
      return true;
    }
    case "customer.subscription.deleted": {
      const order = await loadOrder() ?? await db.prepare("SELECT * FROM shipsite_orders WHERE stripe_subscription_id=? LIMIT 1").bind(obj?.id ?? "").first();
      if (!order) { console.log(`fulfill:subscription-deleted-no-local-order:${obj?.id ?? "none"}`); return true; }
      await writeOrder(order.order_id, { status: "canceled" });
      await setEntitlement(order.buyer_sub, order.buyer_email, null, "canceled");
      return true;
    }
    case "invoice.paid": {
      if (obj?.billing_reason !== "subscription_cycle") return true; // initial invoice: checkout.session.completed fulfils it
      const order = await db.prepare("SELECT * FROM shipsite_orders WHERE stripe_subscription_id=? LIMIT 1").bind(obj?.subscription ?? "").first();
      if (!order) { console.log(`fulfill:renewal-no-local-order:${obj?.subscription ?? "none"}`); return true; }
      await writeOrder(order.order_id, { status: "paid" });
      await setEntitlement(order.buyer_sub, order.buyer_email, order.tier, "active");
      return true;
    }
    case "charge.refunded":
    case "refund.created":
    case "refund.updated": {
      const paymentIntent = obj?.payment_intent ?? obj?.charge?.payment_intent ?? null;
      const order = await loadOrder() ?? (paymentIntent
        ? await db.prepare("SELECT * FROM shipsite_orders WHERE stripe_payment_intent=? LIMIT 1").bind(String(paymentIntent)).first()
        : null);
      if (!order) { console.log(`fulfill:refund-no-local-order:${orderId ?? paymentIntent ?? "none"}`); return true; }
      await writeOrder(order.order_id, { status: "refunded" });
      await setEntitlement(order.buyer_sub, order.buyer_email, null, "refunded");
      return true;
    }
    default:
      // Unrelated notification: acknowledged without side effects.
      return true;
  }
}

// Direct Stripe webhook: verifies STRIPE_WEBHOOK_SECRET, then hands the
// verified event to the shared fulfillStripeEvent.
async function handleStripeWebhook(request, env) {
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return apiJson({ ok: false, error: "webhook_not_configured" }, 503);
  const raw = await request.text();
  const header = request.headers.get("stripe-signature") ?? "";
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=").map((s) => s.trim())).filter((p) => p.length === 2));
  if (!parts.t || !parts.v1) return apiJson({ ok: false, error: "invalid_signature" }, 400);
  let event;
  try {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${parts.t}.${raw}`));
    const expected = Array.from(new Uint8Array(mac)).map((b) => b.toString(16).padStart(2, "0")).join("");
    if (expected.length !== parts.v1.length) return apiJson({ ok: false, error: "invalid_signature" }, 400);
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ parts.v1.charCodeAt(i);
    if (diff !== 0) return apiJson({ ok: false, error: "invalid_signature" }, 400);
    if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return apiJson({ ok: false, error: "stale_signature" }, 400);
    event = JSON.parse(raw);
  } catch {
    return apiJson({ ok: false, error: "invalid_signature" }, 400);
  }
  try {
    const fulfilled = await fulfillStripeEvent(event, env);
    return fulfilled === true ? apiJson({ received: true }, 200) : apiJson({ ok: false, error: "fulfillment_failed" }, 503);
  } catch (error) {
    console.warn(`webhook-fulfill-threw:${error?.message ?? error}`);
    return apiJson({ ok: false, error: "fulfillment_failed" }, 503);
  }
}

async function handleApi(request, env) {
  let pathname = "/";
  try { pathname = new URL(request.url).pathname.replace(/\/+$/, "") || "/"; } catch { /* keep "/" */ }
  // Sign-in not configured yet (broker pair unbound and no legacy Google
  // credentials): the account area stays honest — no session, no sign-in —
  // and nothing here throws. handleShipsiteAuth has already had its chance at
  // the top of fetch; it returned null, so these are the fallbacks.
  if (pathname === "/api/auth/config") return apiJson({ ready: false, reason: "sign_in_not_configured", sign_in_ready: false }, 200);
  if (pathname === "/api/auth/me") {
    const session = await sessionFromRequest(request, env);
    if (!session) return apiJson({ signedIn: false }, 401);
    return apiJson({
      signedIn: true,
      user: { email: session.email, name: session.email?.split("@")[0] ?? null, picture: null },
      plan: "free",
      subscription: false,
    }, 200);
  }
  if (pathname === "/api/auth/logout") {
    const db = env.DB;
    if (db) {
      const token = (request.headers.get("cookie") ?? "")
        .split(";").map((part) => part.trim())
        .find((part) => part.startsWith("shipsite_session="))?.slice("shipsite_session=".length) ?? "";
      if (token) {
        const tokenHash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))
          .then((buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join(""));
        try { await db.prepare("DELETE FROM shipsite_sessions WHERE token_hash=?").bind(tokenHash).run(); } catch { /* best effort */ }
      }
    }
    const headers = new Headers();
    for (const c of clearSessionCookieHeaders()) headers.append("Set-Cookie", c);
    if (wantsBrowser(request)) {
      headers.set("Location", "/");
      headers.set("Cache-Control", "no-store");
      return new Response(null, { status: 303, headers });
    }
    headers.set("Content-Type", "application/json");
    headers.set("Cache-Control", "no-store");
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  }
  if (pathname === "/api/auth/google/start" || pathname === "/api/auth/google/callback") return signUnavailableResponse(request);
  // The site sells nothing (owner decision, 2026-12-26: free tool only), so no
  // keys are bound and checkout must never start.
  if (pathname === "/api/pay/status") {
    return apiJson({ ready: false, mode: "setup", keysBound: false, project: env.SHIPSITE_PROJECT_ID ?? null, products: [] }, 200);
  }
  if (pathname === "/api/contact" && request.method === "POST") return storeContactMessage(request, env);
  if (pathname === "/api/_site/contact" && request.method === "POST") return storeContactMessage(request, env);
  if (pathname === "/api/support-message" && request.method === "POST") return storeContactMessage(request, env);
  if (pathname === "/api/_site/events" && request.method === "POST") return storeEvent(request, env);
  return apiJson({ error: "not_found" }, 404);
}

export default {
  async fetch(request, env, ctx) {
    const secureUrl = httpsRedirectFor(request.url);
    if (secureUrl) return new Response(null, { status: httpsRedirectStatus(request.method), headers: { Location: secureUrl, "Cache-Control": "public, max-age=3600" } });
    const canonical = publicHostRedirect(request, env);
    if (canonical) return Response.redirect(canonical, 308);
    // Platform auth/relay mounts: standard sessions and broker sign-in first,
    // then the payment relay. Both return null when the route is not theirs;
    // the site's own handlers below only run in that case.
    const authResponse = await handleShipsiteAuth(request, env, { projectId: env.SHIPSITE_PROJECT_ID });
    if (authResponse) return authResponse;
    const relayResponse = await handleShipsiteRelay(request, env, { projectId: env.SHIPSITE_PROJECT_ID, fulfill: (event, e) => fulfillStripeEvent(event, e) });
    if (relayResponse) return relayResponse;
    let pathname = "/";
    try { pathname = new URL(request.url).pathname; } catch { /* fall through to assets */ }
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      const apiResponse = await handleApi(request, env);
      const apiHeaders = new Headers(apiResponse.headers);
      const previewApi = env.SHIPSITE_ENVIRONMENT === "preview";
      apiHeaders.set("Content-Security-Policy", `base-uri 'self'; object-src 'none'; frame-ancestors ${previewApi ? "https://shipsite.ai https://www.shipsite.ai" : "'none'"}; form-action 'self' https://accounts.google.com https://connect.stripe.com`);
      apiHeaders.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
      apiHeaders.set("X-Content-Type-Options", "nosniff");
      if (!previewApi) apiHeaders.set("X-Frame-Options", "DENY");
      apiHeaders.set("Referrer-Policy", referrerPolicyFor(request.url));
      apiHeaders.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
      if (previewApi) apiHeaders.set("X-Robots-Tag", "noindex, nofollow");
      return new Response(apiResponse.body, { status: apiResponse.status, headers: apiHeaders });
    }
    const response = await retainedStyle(request, await env.ASSETS.fetch(request), env, ctx);
    const headers = new Headers(response.headers);
    const cacheControl = cacheControlFor(new URL(request.url).pathname, response.status);
    if (cacheControl) headers.set("Cache-Control", cacheControl);
    // The assets layer answers a miss (404) with no Content-Type header at
    // all. Paired with the nosniff header this worker always sets, firefox
    // reports any such script/style miss as `blocked due to MIME type ("")
    // mismatch` — which reads like a serving bug and buried a propagation
    // 404 behind a MIME mystery (run_2873ca24-9c0-infra, 2026-08-12). A body
    // without a declared type is served as plain text, so the block message
    // names an honest type and the 404 stays diagnosable as a 404.
    if (!headers.has("Content-Type")) headers.set("Content-Type", "text/plain; charset=utf-8");
    const preview = env.SHIPSITE_ENVIRONMENT === "preview";
    headers.set("Content-Security-Policy", `base-uri 'self'; object-src 'none'; frame-src 'self' https://www.youtube-nocookie.com; frame-ancestors ${preview ? "https://shipsite.ai https://www.shipsite.ai" : "'none'"}; form-action 'self' https://accounts.google.com https://connect.stripe.com`);
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
    headers.set("X-Content-Type-Options", "nosniff");
    if (!preview) headers.set("X-Frame-Options", "DENY");
    else headers.delete("X-Frame-Options");
    headers.set("Referrer-Policy", referrerPolicyFor(request.url));
    headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
    if (env.CF_VERSION_METADATA?.id) headers.set("X-Shipsite-Worker-Version", env.CF_VERSION_METADATA.id);
    const enforceScriptSrc = String(env.CSP_SCRIPT_SRC ?? "").toLowerCase() === "enforce";
    if (enforceScriptSrc && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      // Unknown paths serve the exported 404 page, so its hashes are the
      // right ones for every 404 response regardless of the requested path.
      const routeKey = response.status === 404 ? "/404" : cspRouteKey(new URL(request.url).pathname);
      const hashes = manifest?.routes?.[routeKey];
      if (Array.isArray(hashes)) {
        const hosts = Array.isArray(manifest.hosts) ? manifest.hosts : [];
        const scriptSrc = ["script-src 'self' 'wasm-unsafe-eval' blob:", ...hosts, ...hashes.map((hash) => `'${hash}'`)].join(" ");
        headers.set("Content-Security-Policy", `${headers.get("Content-Security-Policy")}; ${scriptSrc}; worker-src 'self' blob:`);
      } else if (manifest) {
        console.warn(`csp-route-unmapped:${routeKey} — withholding script-src (fail-open)`);
      }
    }
    const policy = headers.get("Content-Security-Policy") ?? "";
    if (/(^|;)\s*(connect-src|script-src|default-src)\s/i.test(policy) && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      headers.set("Content-Security-Policy", withMeasurementHosts(policy, Array.isArray(manifest?.hosts) ? manifest.hosts : []));
    }
    const status = permanentRedirectStatus(response.status);
    return new Response(response.body, { status, statusText: status === response.status ? response.statusText : "Permanent Redirect", headers });
  },
};
