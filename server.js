const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const QRCode = require("qrcode");
const auth = require("./auth");
const Stripe = require("stripe");
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;

const port = Number(process.argv[2] || process.env.PORT) || 9000;
const files = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/display": ["display.html", "text/html; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/script.js": ["script.js", "text/javascript; charset=utf-8"],
  "/display.js": ["display.js", "text/javascript; charset=utf-8"],
  "/admin": ["admin.html", "text/html; charset=utf-8"],
  "/admin.js": ["admin.js", "text/javascript; charset=utf-8"],
};
const timers = new Map();
const authAttempts = new Map();

function json(response, status, value) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

function publicUser(user) {
  const viewMode = user.role === "superadmin" ? user.view_mode || "admin" : null;
  return { email: user.email, tier: user.role === "superadmin" ? (viewMode === "free" ? "free" : "paid") : user.tier, role: user.role, viewMode };
}

function paid(user) {
  return user && (user.role === "superadmin" ? user.view_mode !== "free" : user.tier === "paid");
}

function paymentBaseUrl() {
  const base = process.env.PUBLIC_BASE_URL;
  if (!base || !/^https:\/\//.test(base)) return null;
  return base.replace(/\/$/, "");
}

function shareUrl(request, token) {
  const address = Object.values(os.networkInterfaces()).flat().find((entry) => {
    if (entry.family !== "IPv4" || entry.internal) return false;
    const parts = entry.address.split(".").map(Number);
    return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
  })?.address;
  const host = request.headers.host || `localhost:${port}`;
  const origin = host.startsWith("localhost") || host.startsWith("127.0.0.1")
    ? `http://${address || host}:${port}` : `http://${host}`;
  return `${origin}/display?token=${token}`;
}

async function readJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 65536) throw new Error("Request is too large.");
  }
  return JSON.parse(body);
}

function validSteps(steps, mode) {
  if (!Array.isArray(steps) || !steps.length) return false;
  return steps.every((step, index) => Number.isFinite(step.at) && step.at >= 0 &&
    /^#[0-9a-f]{6}$/i.test(step.color) &&
    (index === 0 || (mode === "up" ? step.at > steps[index - 1].at : step.at < steps[index - 1].at)));
}

http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    const pathname = url.pathname;
    const user = auth.currentUser(request);
    if (request.method === "POST" && pathname.startsWith("/api/") && pathname !== "/api/stripe/webhook") {
      const origin = request.headers.origin;
      if (origin && origin !== `http://${request.headers.host}` && origin !== `https://${request.headers.host}`) {
        return json(response, 403, { error: "Invalid request origin." });
      }
    }
    if (request.method === "POST" && pathname === "/api/stripe/webhook") {
      if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) return json(response, 503, { error: "Billing is not configured." });
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 1048576) return json(response, 413, { error: "Webhook is too large." });
        chunks.push(chunk);
      }
      let event;
      try {
        event = stripe.webhooks.constructEvent(Buffer.concat(chunks), request.headers["stripe-signature"], process.env.STRIPE_WEBHOOK_SECRET);
      } catch {
        return json(response, 400, { error: "Invalid webhook signature." });
      }
      auth.processStripeEvent(event);
      return json(response, 200, { received: true });
    }
    if (request.method === "POST" && ["/api/register", "/api/login"].includes(pathname)) {
      const clientAddress = request.socket.remoteAddress;
      const attempt = authAttempts.get(clientAddress) || { count: 0, until: Date.now() + 15 * 60 * 1000 };
      if (attempt.until < Date.now()) {
        attempt.count = 0;
        attempt.until = Date.now() + 15 * 60 * 1000;
      }
      if (attempt.count >= 20) return json(response, 429, { error: "Too many attempts. Try again later." });
      attempt.count += 1;
      authAttempts.set(clientAddress, attempt);
      const { email, password } = await readJson(request);
      const account = pathname === "/api/register" ? auth.register(email, password) : auth.login(email, password);
      if (!account) return json(response, 401, { error: "Invalid email or password." });
      authAttempts.delete(clientAddress);
      const token = auth.createSession(account.id);
      response.setHeader("Set-Cookie", `tt_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${request.socket.encrypted ? "; Secure" : ""}`);
      return json(response, 200, publicUser(account));
    }
    if (request.method === "GET" && pathname === "/api/me") {
      return json(response, 200, { user: user ? publicUser(user) : null });
    }
    if (request.method === "GET" && pathname === "/api/billing/config") {
      return json(response, 200, { configured: Boolean(stripe && process.env.STRIPE_PRICE_ID && process.env.STRIPE_WEBHOOK_SECRET && paymentBaseUrl()) });
    }
    if (request.method === "POST" && pathname === "/api/billing/checkout") {
      if (!user) return json(response, 401, { error: "Sign in required." });
      if (!stripe || !process.env.STRIPE_PRICE_ID || !process.env.STRIPE_WEBHOOK_SECRET || !paymentBaseUrl()) return json(response, 503, { error: "Billing is not configured." });
      if (user.role === "superadmin" || user.tier === "paid") return json(response, 409, { error: "Account already has paid access." });
      let customerId = user.stripe_customer_id;
      if (!customerId) {
        const customer = await stripe.customers.create({ email: user.email, metadata: { user_id: user.id } });
        customerId = customer.id;
        auth.setStripeCustomer(user.id, customerId);
      }
      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        customer: customerId,
        client_reference_id: user.id,
        line_items: [{ price: process.env.STRIPE_PRICE_ID, quantity: 1 }],
        success_url: `${paymentBaseUrl()}/?checkout=success`,
        cancel_url: `${paymentBaseUrl()}/?checkout=cancelled`,
      });
      return json(response, 200, { url: session.url });
    }
    if (request.method === "POST" && pathname === "/api/billing/portal") {
      if (!user) return json(response, 401, { error: "Sign in required." });
      if (!stripe || !user.stripe_customer_id || !paymentBaseUrl()) return json(response, 503, { error: "Billing portal is unavailable." });
      const session = await stripe.billingPortal.sessions.create({ customer: user.stripe_customer_id, return_url: paymentBaseUrl() });
      return json(response, 200, { url: session.url });
    }
    if (pathname.startsWith("/api/admin/")) {
      if (!user || user.role !== "superadmin") return json(response, 403, { error: "Super admin access required." });
      if (request.method === "POST" && pathname === "/api/admin/view-mode") {
        const { mode } = await readJson(request);
        auth.setViewMode(request, mode);
        timers.delete(user.id);
        return json(response, 200, { mode });
      }
      if (request.method === "GET" && pathname === "/api/admin/dashboard") {
        return json(response, 200, { stats: auth.adminStats(), payments: auth.listPayments(50), actions: auth.listActions(50), billingConfigured: Boolean(stripe && process.env.STRIPE_PRICE_ID && process.env.STRIPE_WEBHOOK_SECRET && paymentBaseUrl()) });
      }
      if (request.method === "GET" && pathname === "/api/admin/subscribers") {
        const query = url.searchParams.get("q") || "";
        const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
        return json(response, 200, { subscribers: auth.listSubscribers(query, 100, offset) });
      }
      if (request.method === "POST" && /^\/api\/admin\/subscribers\/[^/]+\/tier$/.test(pathname)) {
        const targetId = pathname.split("/")[4];
        const { tier } = await readJson(request);
        return json(response, 200, { tier: auth.changeTier(user.id, targetId, tier) });
      }
      if (request.method === "POST" && /^\/api\/admin\/subscribers\/[^/]+\/status$/.test(pathname)) {
        const targetId = pathname.split("/")[4];
        const { status } = await readJson(request);
        auth.changeAccountStatus(user.id, targetId, status);
        timers.delete(targetId);
        return json(response, 200, { ok: true });
      }
      return json(response, 404, { error: "Not found." });
    }
    if (request.method === "POST" && pathname === "/api/logout") {
      auth.deleteSession(request);
      if (user) timers.delete(user.id);
      response.setHeader("Set-Cookie", "tt_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
      return json(response, 200, { ok: true });
    }
    if (request.method === "GET" && pathname === "/api/share") {
      if (!paid(user)) return json(response, 403, { error: "Paid access required." });
      return json(response, 200, { url: shareUrl(request, user.share_token) });
    }
    if (request.method === "GET" && pathname === "/qr.svg") {
      if (!paid(user)) return json(response, 403, { error: "Paid access required." });
      response.writeHead(200, { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "no-store" });
      return response.end(await QRCode.toString(shareUrl(request, user.share_token), { type: "svg", margin: 1, width: 240, color: { dark: "#171815", light: "#ffffff" } }));
    }
    if (request.method === "GET" && pathname === "/api/timer") {
      const viewer = url.searchParams.get("token");
      const owner = viewer ? auth.userByShareToken(viewer) : user;
      if (!owner || (viewer && !paid(owner))) return json(response, 403, { error: "Access denied." });
      return json(response, 200, { ...(timers.get(owner.id) || { active: false }), serverNow: Date.now() });
    }
    if (request.method === "POST" && pathname === "/api/timer") {
      if (!user) return json(response, 401, { error: "Sign in required." });
      const next = await readJson(request);
      const mode = next.mode === "up" ? "up" : "down";
      if (next.active !== true || !Number.isFinite(next.positionMs) || !validSteps(next.steps, mode) ||
          (mode === "up" && next.steps[0].at !== 0) ||
          (mode === "down" && next.steps[0].at <= 0) ||
          (!paid(user) && next.steps.length > 2)) {
        return json(response, 400, { error: "Invalid timer configuration for this tier." });
      }
      timers.set(user.id, {
        active: true,
        mode,
        paused: Boolean(next.paused),
        positionMs: next.positionMs,
        referenceTime: Date.now(),
        steps: next.steps,
      });
      return json(response, 200, { ok: true });
    }
    const file = files[pathname];
    if (request.method !== "GET" || !file) return json(response, 404, { error: "Not found" });
    fs.readFile(path.join(__dirname, file[0]), (error, data) => {
      if (error) return json(response, 500, { error: "File unavailable" });
      response.writeHead(200, { "Content-Type": file[1], "Cache-Control": "no-store" });
      response.end(data);
    });
  } catch (error) {
    json(response, 400, { error: error.message || "Invalid request." });
  }
}).listen(port, "0.0.0.0", () => console.log(`TrafficTimer listening on port ${port}`));
