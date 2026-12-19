const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const QRCode = require("qrcode");

const root = __dirname;
const port = Number(process.argv[2] || process.env.PORT) || 9000;
const files = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/display": ["display.html", "text/html; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/script.js": ["script.js", "text/javascript; charset=utf-8"],
  "/display.js": ["display.js", "text/javascript; charset=utf-8"],
};

let timer = { active: false, revision: 0 };

function shareUrl(request) {
  const address = Object.values(os.networkInterfaces()).flat().find((entry) => {
    if (entry.family !== "IPv4" || entry.internal) return false;
    const parts = entry.address.split(".").map(Number);
    return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
  })?.address;
  const host = request.headers.host || `localhost:${port}`;
  const origin = host.startsWith("localhost") || host.startsWith("127.0.0.1")
    ? `http://${address || host}:${port}`
    : `http://${host}`;
  return `${origin}/display`;
}

function json(response, status, value) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

http.createServer(async (request, response) => {
  const pathname = new URL(request.url, `http://${request.headers.host || "localhost"}`).pathname;
  if (request.method === "GET" && pathname === "/api/share") {
    return json(response, 200, { url: shareUrl(request) });
  }
  if (request.method === "GET" && pathname === "/api/timer") {
    return json(response, 200, { ...timer, serverNow: Date.now() });
  }
  if (request.method === "POST" && pathname === "/api/timer") {
    let body = "";
    for await (const chunk of request) {
      body += chunk;
      if (body.length > 65536) return json(response, 413, { error: "Timer state is too large" });
    }
    try {
      const next = JSON.parse(body);
      if (typeof next.active !== "boolean" ||
          (next.active && (!Number.isFinite(next.remainingMs) || !Array.isArray(next.steps) ||
          !next.steps.length || next.steps.some((step) => !Number.isFinite(step.at) || !/^#[0-9a-f]{6}$/i.test(step.color))))) {
        return json(response, 400, { error: "Invalid timer state" });
      }
      timer = {
        active: next.active,
        paused: Boolean(next.paused),
        remainingMs: next.remainingMs,
        endTime: next.active && !next.paused ? Date.now() + next.remainingMs : null,
        steps: next.steps,
        revision: timer.revision + 1,
      };
      return json(response, 200, { revision: timer.revision });
    } catch {
      return json(response, 400, { error: "Invalid JSON" });
    }
  }
  if (request.method === "GET" && pathname === "/qr.svg") {
    response.writeHead(200, { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "no-store" });
    return response.end(await QRCode.toString(shareUrl(request), { type: "svg", margin: 1, width: 240, color: { dark: "#171815", light: "#ffffff" } }));
  }
  const file = files[pathname];
  if (request.method !== "GET" || !file) return json(response, 404, { error: "Not found" });
  fs.readFile(path.join(root, file[0]), (error, data) => {
    if (error) return json(response, 500, { error: "File unavailable" });
    response.writeHead(200, { "Content-Type": file[1], "Cache-Control": "no-store" });
    response.end(data);
  });
}).listen(port, "0.0.0.0", () => console.log(`TrafficTimer listening on port ${port}`));
