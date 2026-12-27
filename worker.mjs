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

async function handleApi(request, env) {
  let pathname = "/";
  try { pathname = new URL(request.url).pathname.replace(/\/+$/, "") || "/"; } catch { /* keep "/" */ }
  // Reached only when handleShipsiteAuth returned null (broker pair unbound).
  // Site's own handlers: session routes read the shipsite_sessions table the
  // auth module writes; Google start/callback fall back to "sign-in
  // unavailable" and never create a session on a failed or unconfigured
  // provider; the Stripe webhook verifies STRIPE_WEBHOOK_SECRET then shares
  // fulfillStripeEvent with the platform relay.
  if (pathname === "/api/auth/config") return apiJson({ ready: false, provider: "google", reason: "sign_in_not_configured" }, 200);
  if (pathname === "/api/auth/me") {
    try { return await siteSessionMe(request, env); } catch { return apiJson({ signedIn: false }, 401); }
  }
  if (pathname === "/api/auth/logout") {
    try { return await siteSessionLogout(request, env); } catch { return apiJson({ ok: false }, 500); }
  }
  if (pathname === "/api/auth/google/start") {
    if (wantsJson(request)) return apiJson({ error: "sign_in_unavailable" }, 409);
    return new Response(null, { status: 303, headers: { Location: new URL(request.url).origin + "/?sign_in=unavailable", "Cache-Control": "no-store" } });
  }
  if (pathname === "/api/auth/google/callback") {
    // Never fall back on a broker error: no session is created here.
    if (wantsJson(request)) return apiJson({ error: "sign_in_unavailable" }, 409);
    return new Response(null, { status: 303, headers: { Location: new URL(request.url).origin + "/?sign_in=unavailable", "Cache-Control": "no-store" } });
  }
  if (pathname === "/api/pay/webhook") return handlePayWebhook(request, env);
  // The site sells nothing (owner decision, 2026-12-26: free tool only), so no
  // keys are bound and checkout must never start.
  if (pathname === "/api/pay/status") {
    return apiJson({ ready: false, mode: "setup", keysBound: false, project: env.SHIPSITE_PROJECT_ID ?? null, products: [] }, 200);
  }
  if (pathname === "/api/contact" && request.method === "POST") return storeContactMessage(request, env);
  if (pathname === "/api/_site/contact" && request.method === "POST") return storeContactMessage(request, env);
  if (pathname === "/api/support-message" && request.method === "POST") return storeContactMessage(request, env);
  return apiJson({ error: "not_found" }, 404);
}

// ---------------------------------------------------------------
// Site's own session + fulfillment handlers (broker pair unbound)
// ---------------------------------------------------------------
function wantsJson(request) {
  const accept = request.headers.get("accept") || "";
  return (request.headers.get("x-requested-with") || "").toLowerCase() === "fetch" || accept.includes("application/json");
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sessionCookieHeaders(request, value, maxAgeSec) {
  const url = new URL(request.url);
  const base = `Path=/; SameSite=Lax${url.protocol === "https:" ? "; Secure" : ""}`;
  return [
    `shipsite_session=${value}; ${base}; HttpOnly; Max-Age=${maxAgeSec}`,
    `shipsite_session_hint=; Path=/; SameSite=Lax; Max-Age=0`,
  ];
}

// Reads a standard shipsite_sessions row (id, token_hash = SHA-256 hex of the
// shipsite_session cookie token, user_sub, user_email, expires_at ISO).
async function siteSessionMe(request, env) {
  const cookie = request.headers.get("cookie") || "";
  const token = (cookie.match(/(?:^|;\s*)shipsite_session=([^;]+)/) || [])[1] || "";
  if (!token || !env.DB) return apiJson({ signedIn: false }, 401);
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    "SELECT id, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash=? LIMIT 1"
  ).bind(tokenHash).first();
  if (!row) return apiJson({ signedIn: false }, 401);
  const rawExp = row.expires_at;
  let expMs = typeof rawExp === "number" ? rawExp : Date.parse(String(rawExp || ""));
  if (typeof rawExp === "number" && expMs < 1e12) expMs *= 1000;
  if (!Number.isFinite(expMs) || expMs <= Date.now()) return apiJson({ signedIn: false }, 401);
  let name = null, picture = null;
  try {
    const identity = await env.DB.prepare("SELECT name, picture FROM shipsite_auth_identities WHERE user_sub=? LIMIT 1").bind(row.user_sub).first();
    if (identity) { name = identity.name || null; picture = identity.picture || null; }
  } catch { /* identity table optional */ }
  let plan = "free", subscription = false;
  try {
    const ent = await env.DB.prepare("SELECT tier FROM shipsite_plans WHERE client_ref=? AND status='active' ORDER BY current_period_end DESC LIMIT 1").bind(row.id).first();
    if (ent && ent.tier) { plan = String(ent.tier); subscription = true; }
  } catch { /* plan table optional */ }
  return apiJson({ signedIn: true, user: { email: row.user_email, name, picture }, plan, subscription }, 200);
}

async function siteSessionLogout(request, env) {
  const cookie = request.headers.get("cookie") || "";
  const token = (cookie.match(/(?:^|;\s*)shipsite_session=([^;]+)/) || [])[1] || "";
  if (token && env.DB) {
    try {
      const tokenHash = await sha256Hex(token);
      await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash=?").bind(tokenHash).run();
    } catch { /* best-effort session cleanup */ }
  }
  const headers = new Headers({ "Cache-Control": "no-store", Pragma: "no-cache" });
  for (const c of sessionCookieHeaders(request, "", 0)) headers.append("Set-Cookie", c);
  if (wantsJson(request)) {
    headers.set("Content-Type", "application/json");
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  }
  headers.set("Location", new URL(request.url).origin + "/");
  return new Response(null, { status: 303, headers });
}

// Verifies STRIPE_WEBHOOK_SECRET, then hands the ALREADY VERIFIED event to
// fulfillStripeEvent (shared with the platform relay). No fulfillment logic
// lives here.
async function handlePayWebhook(request, env) {
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return apiJson({ error: "webhook_secret_missing" }, 503);
  const signature = request.headers.get("stripe-signature") || "";
  let raw;
  try { raw = await request.text(); } catch { return apiJson({ error: "invalid_body" }, 400); }
  let event;
  try { event = await verifyStripeSignature(raw, signature, secret); }
  catch (error) { return apiJson({ error: "invalid_signature", detail: String(error?.message || error).slice(0, 120) }, 400); }
  try {
    const result = await fulfillStripeEvent(event, env);
    if (result && result.received === false) return apiJson({ error: "fulfillment_failed" }, 500);
    return apiJson({ received: true }, 200);
  } catch (error) {
    console.warn("stripe_fulfillment_failed", String(error?.message || error).slice(0, 200));
    return apiJson({ error: "fulfillment_failed" }, 500);
  }
}

// Constant-time-ish Stripe signature check (v1 scheme, t=timestamp,v1=hex).
async function verifyStripeSignature(payload, header, secret) {
  const parts = Object.fromEntries(String(header).split(",").map((p) => p.split("=").map((s) => s.trim())).filter((p) => p.length === 2));
  if (!parts.t || !parts.v1) throw new Error("malformed_signature_header");
  const signed = `${parts.t}.${payload}`;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signed));
  const expected = Array.from(new Uint8Array(mac)).map((b) => b.toString(16).padStart(2, "0")).join("");
  const a = new Uint8Array(Buffer.from(expected, "hex"));
  const b = new Uint8Array(Buffer.from(parts.v1, "hex"));
  if (a.length !== b.length || a.length === 0) throw new Error("signature_mismatch");
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  if (diff !== 0) throw new Error("signature_mismatch");
  const age = Math.abs(Date.now() / 1000 - Number(parts.t));
  if (!Number.isFinite(age) || age > 60 * 15) throw new Error("timestamp_out_of_range");
  return JSON.parse(payload);
}

// Shared Stripe fulfillment (webhook + platform relay). `event` is ALREADY
// VERIFIED: no Stripe-Signature or OWNER_RELAY_SECRET check happens here.
// Dedupes by Stripe event id and by provider order (business effect) across
// both entry points; returns { received: true } only after DB writes commit.
async function fulfillStripeEvent(event, env) {
  if (!env || !env.DB) throw new Error("db_unavailable");
  const db = env.DB;
  const eventId = String(event?.id || "");
  const type = String(event?.type || "");
  if (!eventId || !type) throw new Error("malformed_event");
  if (!["checkout.session.completed", "payment_intent.succeeded", "charge.refunded", "customer.subscription.deleted", "customer.subscription.updated"].includes(type)) {
    // Unrelated notification: acknowledge without side effects.
    return { received: true, ignored: type };
  }
  // Event-id dedupe across webhook and relay.
  const seen = await db.prepare("INSERT OR IGNORE INTO shipsite_stripe_events (event_id, event_type, processed_at) VALUES (?, ?, ?)")
    .bind(eventId, type, Date.now()).run();
  if (!seen || seen.meta?.changes === 0) return { received: true, duplicate: true };

  const obj = event.data?.object ?? {};
  const livemode = event.livemode ? 1 : 0;
  const now = new Date().toISOString();
  const projectId = env.SHIPSITE_PROJECT_ID ?? null;
  try {
    if (type === "checkout.session.completed" || type === "payment_intent.succeeded") {
      const orderId = String(obj.metadata?.order_id || obj.client_reference_id || obj.id || "");
      const metaProject = obj.metadata?.shipsite_project_id || null;
      // Reject events that belong to another project.
      if (metaProject && projectId && metaProject !== projectId) return { received: true, rejected: "project_mismatch" };
      const tier = obj.metadata?.shipsite_tier_id || obj.metadata?.tier || null;
      const email = obj.customer_details?.email || obj.customer_email || obj.receipt_email || null;
      const amount = typeof obj.amount_total === "number" ? obj.amount_total : (typeof obj.amount === "number" ? obj.amount : null);
      const currency = obj.currency || null;
      const providerOrderId = obj.subscription || obj.payment_intent || obj.id || orderId;
      const isSubscription = Boolean(obj.subscription) || type === "customer.subscription.deleted" || obj.mode === "subscription";
      const inserted = await db.prepare(
        `INSERT INTO shipsite_orders (id, provider, provider_order_id, stripe_event_id, buyer_email, tier, currency, amount_cents, livemode, status, period, subscription_id, metadata, created_at, updated_at)
         VALUES (?, 'stripe', ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?, ?, ?)
         ON CONFLICT (provider, provider_order_id) DO NOTHING`
      ).bind(orderId || `ord_${eventId}`, providerOrderId, eventId, email, tier, currency, amount, livemode,
        isSubscription ? "subscription" : "one_time", obj.subscription || null, JSON.stringify(obj.metadata ?? {}), now, now).run();
      const isNew = inserted && inserted.meta?.changes !== 0;
      if (isNew && tier && orderId) {
        // Atomic, idempotent grant keyed by order.
        await db.prepare(
          `INSERT INTO shipsite_entitlements (id, order_id, buyer_email, tier, status, livemode, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'active', ?, ?, ?)
           ON CONFLICT (id) DO NOTHING`
        ).bind(`ent_${orderId}`, orderId, email, tier, livemode, now, now).run();
      }
      return { received: true };
    }
    if (type === "charge.refunded") {
      const refundId = obj.id || null;
      const paymentIntent = obj.payment_intent || null;
      const refundAmount = typeof obj.amount_refunded === "number" ? obj.amount_refunded : null;
      const orders = await db.prepare("SELECT id FROM shipsite_orders WHERE provider='stripe' AND provider_order_id=? LIMIT 1").bind(paymentIntent).all();
      for (const row of orders.results ?? []) {
        await db.prepare("UPDATE shipsite_orders SET status='refunded', updated_at=? WHERE id=?").bind(now, row.id).run();
        await db.prepare("UPDATE shipsite_entitlements SET status='refunded', updated_at=? WHERE order_id=?").bind(now, row.id).run();
      }
      if (refundId) {
        await db.prepare("INSERT OR IGNORE INTO shipsite_stripe_events (event_id, event_type, processed_at) VALUES (?, ?, ?)")
          .bind(`refund_${refundId}`, "refund_recorded", Date.now()).run();
      }
      void refundAmount;
      return { received: true };
    }
    if (type === "customer.subscription.deleted") {
      const subId = obj.id || null;
      if (subId) {
        await db.prepare("UPDATE shipsite_orders SET status='canceled', updated_at=? WHERE provider='stripe' AND subscription_id=?").bind(now, subId).run();
        await db.prepare(
          `UPDATE shipsite_entitlements SET status='canceled', updated_at=? WHERE order_id IN
           (SELECT id FROM shipsite_orders WHERE provider='stripe' AND subscription_id=?)`
        ).bind(now, subId).run();
      }
      return { received: true };
    }
    // customer.subscription.updated: keep status honest without granting.
    const subId = obj.id || null;
    const status = obj.status || null;
    if (subId && status) {
      await db.prepare("UPDATE shipsite_orders SET status=?, updated_at=? WHERE provider='stripe' AND subscription_id=?").bind(status === "active" ? "paid" : status, now, subId).run();
    }
    return { received: true };
  } catch (error) {
    // Fulfillment failed: let the caller answer 5xx so Stripe retries, but do
    // not poison the event-id dedupe row.
    try { await db.prepare("DELETE FROM shipsite_stripe_events WHERE event_id=?").bind(eventId).run(); } catch { /* best effort */ }
    throw error;
  }
}


export default {
  async fetch(request, env, ctx) {
    const secureUrl = httpsRedirectFor(request.url);
    if (secureUrl) return new Response(null, { status: httpsRedirectStatus(request.method), headers: { Location: secureUrl, "Cache-Control": "public, max-age=3600" } });
    const canonical = publicHostRedirect(request, env);
    if (canonical) return Response.redirect(canonical, 308);
    let pathname = "/";
    try { pathname = new URL(request.url).pathname; } catch { /* fall through to assets */ }
    // Platform kit mounts (owner-accounts.md): unified Google broker sign-in
    // and the payment relay run before any static fallback, catch-all 404 or
    // this site's own handleApi. Each returns null when the route is not
    // theirs (or the broker pair is unbound), and the site's own handlers
    // below then serve /api/auth/me, /api/auth/logout and /api/pay/webhook.
    const authResponse = await handleShipsiteAuth(request, env, { projectId: env.SHIPSITE_PROJECT_ID });
    if (authResponse) return authResponse;
    const relayResponse = await handleShipsiteRelay(request, env, { projectId: env.SHIPSITE_PROJECT_ID, fulfill: (event, e) => fulfillStripeEvent(event, e) });
    if (relayResponse) return relayResponse;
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
