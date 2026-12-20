const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const QRCode = require("qrcode");
const auth = require("./auth");

const port = Number(process.argv[2] || process.env.PORT) || 9000;
const files = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/display": ["display.html", "text/html; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/script.js": ["script.js", "text/javascript; charset=utf-8"],
  "/display.js": ["display.js", "text/javascript; charset=utf-8"],
};
const timers = new Map();
const authAttempts = new Map();

function json(response, status, value) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

function publicUser(user) {
  return { email: user.email, tier: user.tier };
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
    if (request.method === "POST" && pathname.startsWith("/api/")) {
      const origin = request.headers.origin;
      if (origin && origin !== `http://${request.headers.host}` && origin !== `https://${request.headers.host}`) {
        return json(response, 403, { error: "Invalid request origin." });
      }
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
    if (request.method === "POST" && pathname === "/api/logout") {
      auth.deleteSession(request);
      if (user) timers.delete(user.id);
      response.setHeader("Set-Cookie", "tt_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
      return json(response, 200, { ok: true });
    }
    if (request.method === "GET" && pathname === "/api/share") {
      if (!user || user.tier !== "paid") return json(response, 403, { error: "Paid access required." });
      return json(response, 200, { url: shareUrl(request, user.share_token) });
    }
    if (request.method === "GET" && pathname === "/qr.svg") {
      if (!user || user.tier !== "paid") return json(response, 403, { error: "Paid access required." });
      response.writeHead(200, { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "no-store" });
      return response.end(await QRCode.toString(shareUrl(request, user.share_token), { type: "svg", margin: 1, width: 240, color: { dark: "#171815", light: "#ffffff" } }));
    }
    if (request.method === "GET" && pathname === "/api/timer") {
      const viewer = url.searchParams.get("token");
      const owner = viewer ? auth.userByShareToken(viewer) : user;
      if (!owner || (viewer && owner.tier !== "paid")) return json(response, 403, { error: "Access denied." });
      return json(response, 200, { ...(timers.get(owner.id) || { active: false }), serverNow: Date.now() });
    }
    if (request.method === "POST" && pathname === "/api/timer") {
      if (!user) return json(response, 401, { error: "Sign in required." });
      const next = await readJson(request);
      const mode = next.mode === "up" ? "up" : "down";
      if (next.active !== true || !Number.isFinite(next.positionMs) || !validSteps(next.steps, mode) ||
          (mode === "up" && next.steps[0].at !== 0) ||
          (mode === "down" && next.steps[0].at <= 0) ||
          (user.tier === "free" && next.steps.length > 2)) {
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
