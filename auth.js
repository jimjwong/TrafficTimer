const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const dataDir = path.join(__dirname, ".data");
fs.mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, "traffictimer.sqlite"));
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    tier TEXT NOT NULL DEFAULT 'free',
    share_token TEXT NOT NULL UNIQUE
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    expires_at INTEGER NOT NULL
  );
`);
const sessionColumns = new Set(db.prepare("PRAGMA table_info(sessions)").all().map((column) => column.name));
if (!sessionColumns.has("view_mode")) db.exec("ALTER TABLE sessions ADD COLUMN view_mode TEXT NOT NULL DEFAULT 'admin'");

const userColumns = new Set(db.prepare("PRAGMA table_info(users)").all().map((column) => column.name));
for (const [name, definition] of Object.entries({
  role: "TEXT NOT NULL DEFAULT 'subscriber'",
  manual_tier: "TEXT",
  stripe_customer_id: "TEXT",
  stripe_subscription_id: "TEXT",
  subscription_status: "TEXT NOT NULL DEFAULT 'none'",
  created_at: "INTEGER NOT NULL DEFAULT 0",
  account_status: "TEXT NOT NULL DEFAULT 'active'",
})) {
  if (!userColumns.has(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${definition}`);
}
db.exec(`
  CREATE TABLE IF NOT EXISTS payments (
    invoice_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    amount INTEGER NOT NULL,
    currency TEXT NOT NULL,
    status TEXT NOT NULL,
    receipt_url TEXT,
    paid_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS webhook_events (id TEXT PRIMARY KEY, received_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS admin_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id TEXT NOT NULL,
    target_id TEXT,
    action TEXT NOT NULL,
    detail TEXT,
    created_at INTEGER NOT NULL
  );
`);
db.prepare("UPDATE users SET manual_tier = 'paid' WHERE tier = 'paid' AND manual_tier IS NULL AND stripe_customer_id IS NULL").run();

function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function register(email, password) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 254) throw new Error("Enter a valid email address.");
  if (typeof password !== "string" || password.length < 8 || password.length > 1024) throw new Error("Password must be at least 8 characters.");
  const salt = crypto.randomBytes(16).toString("hex");
  const passwordHash = `${salt}:${crypto.scryptSync(password, salt, 64).toString("hex")}`;
  const id = crypto.randomUUID();
  try {
    db.prepare("INSERT INTO users (id, email, password_hash, share_token, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, normalized, passwordHash, crypto.randomBytes(24).toString("hex"), Date.now());
  } catch (error) {
    if (error.message.includes("UNIQUE constraint failed: users.email")) throw new Error("That email is already registered.");
    throw error;
  }
  return db.prepare("SELECT id, email, tier, role, share_token FROM users WHERE id = ?").get(id);
}

function login(email, password) {
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(String(email || "").trim().toLowerCase());
  if (!user || user.account_status !== "active" || typeof password !== "string") return null;
  const [salt, expected] = user.password_hash.split(":");
  const actual = crypto.scryptSync(password, salt, 64);
  if (!crypto.timingSafeEqual(actual, Buffer.from(expected, "hex"))) return null;
  return { id: user.id, email: user.email, tier: user.tier, role: user.role, share_token: user.share_token };
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .run(hash(token), userId, Date.now() + 30 * 24 * 60 * 60 * 1000);
  return token;
}

function currentUser(request) {
  const token = /(?:^|;\s*)tt_session=([a-f0-9]{64})(?:;|$)/.exec(request.headers.cookie || "")?.[1];
  if (!token) return null;
  return db.prepare("SELECT users.id, users.email, users.tier, users.role, users.share_token, users.stripe_customer_id, sessions.view_mode FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > ? AND users.account_status = 'active'")
    .get(hash(token), Date.now()) || null;
}

function setViewMode(request, mode) {
  if (!["admin", "free", "paid"].includes(mode)) throw new Error("Invalid view mode.");
  const token = /(?:^|;\s*)tt_session=([a-f0-9]{64})(?:;|$)/.exec(request.headers.cookie || "")?.[1];
  if (!token) throw new Error("Session missing.");
  db.prepare("UPDATE sessions SET view_mode = ? WHERE token_hash = ?").run(mode, hash(token));
}

function userByShareToken(token) {
  return db.prepare("SELECT id, tier, role FROM users WHERE share_token = ? AND account_status = 'active'").get(token) || null;
}

function deleteSession(request) {
  const token = /(?:^|;\s*)tt_session=([a-f0-9]{64})(?:;|$)/.exec(request.headers.cookie || "")?.[1];
  if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash(token));
}

function setTier(email, tier) {
  if (!["free", "paid"].includes(tier)) throw new Error("Tier must be free or paid.");
  return db.prepare("UPDATE users SET tier = ?, manual_tier = ? WHERE email = ?").run(tier, tier, email.trim().toLowerCase()).changes;
}

function setAdmin(email) {
  return db.prepare("UPDATE users SET role = 'superadmin' WHERE email = ?").run(email.trim().toLowerCase()).changes;
}

function listSubscribers(query = "", limit = 100, offset = 0) {
  const pattern = `%${query.trim().toLowerCase()}%`;
  return db.prepare("SELECT id, email, tier, role, manual_tier, account_status, subscription_status, stripe_customer_id, stripe_subscription_id, created_at FROM users WHERE email LIKE ? ORDER BY created_at DESC LIMIT ? OFFSET ?").all(pattern, limit, offset);
}

function adminStats() {
  const users = db.prepare("SELECT COUNT(*) total, SUM(tier = 'free') free, SUM(tier = 'paid') paid, SUM(subscription_status = 'active') active, SUM(subscription_status = 'past_due') past_due FROM users").get();
  const revenue = db.prepare("SELECT currency, SUM(amount) total, COUNT(*) invoices FROM payments WHERE status = 'paid' GROUP BY currency").all();
  return { users, revenue };
}

function listPayments(limit = 100) {
  return db.prepare("SELECT payments.*, users.email FROM payments JOIN users ON users.id = payments.user_id ORDER BY paid_at DESC LIMIT ?").all(limit);
}

function listActions(limit = 50) {
  return db.prepare("SELECT admin_actions.*, actor.email actor_email, target.email target_email FROM admin_actions JOIN users actor ON actor.id = admin_actions.actor_id LEFT JOIN users target ON target.id = admin_actions.target_id ORDER BY admin_actions.id DESC LIMIT ?").all(limit);
}

function changeTier(actorId, targetId, tier) {
  if (!["free", "paid", "auto"].includes(tier)) throw new Error("Invalid tier.");
  const target = db.prepare("SELECT id, role, subscription_status FROM users WHERE id = ?").get(targetId);
  if (!target || target.role === "superadmin") throw new Error("Subscriber not found.");
  const effective = tier === "auto" ? (["active", "trialing"].includes(target.subscription_status) ? "paid" : "free") : tier;
  db.prepare("UPDATE users SET tier = ?, manual_tier = ? WHERE id = ?").run(effective, tier === "auto" ? null : tier, targetId);
  db.prepare("INSERT INTO admin_actions (actor_id, target_id, action, detail, created_at) VALUES (?, ?, 'tier_changed', ?, ?)").run(actorId, targetId, tier, Date.now());
  return effective;
}

function changeAccountStatus(actorId, targetId, status) {
  if (!["active", "suspended"].includes(status)) throw new Error("Invalid account status.");
  const target = db.prepare("SELECT id, role FROM users WHERE id = ?").get(targetId);
  if (!target || target.role === "superadmin") throw new Error("Subscriber not found.");
  db.prepare("UPDATE users SET account_status = ? WHERE id = ?").run(status, targetId);
  if (status === "suspended") db.prepare("DELETE FROM sessions WHERE user_id = ?").run(targetId);
  db.prepare("INSERT INTO admin_actions (actor_id, target_id, action, detail, created_at) VALUES (?, ?, 'account_status_changed', ?, ?)").run(actorId, targetId, status, Date.now());
}

function setStripeCustomer(userId, customerId) {
  db.prepare("UPDATE users SET stripe_customer_id = ? WHERE id = ?").run(customerId, userId);
}

function processStripeEvent(event) {
  if (db.prepare("SELECT 1 FROM webhook_events WHERE id = ?").get(event.id)) return;
  const object = event.data.object;
  if (event.type === "checkout.session.completed" && object.mode === "subscription") {
    const userId = object.client_reference_id;
    db.prepare("UPDATE users SET stripe_customer_id = ?, stripe_subscription_id = ? WHERE id = ?")
      .run(object.customer, object.subscription, userId);
  }
  if (event.type.startsWith("customer.subscription.")) {
    const user = db.prepare("SELECT id, manual_tier FROM users WHERE stripe_customer_id = ?").get(object.customer);
    if (user) {
      const tier = ["active", "trialing"].includes(object.status) ? "paid" : "free";
      db.prepare("UPDATE users SET subscription_status = ?, stripe_subscription_id = ?, tier = CASE WHEN manual_tier IS NULL THEN ? ELSE tier END WHERE id = ?")
        .run(object.status, object.id, tier, user.id);
    }
  }
  if (["invoice.paid", "invoice.payment_failed", "invoice.voided"].includes(event.type)) {
    const user = db.prepare("SELECT id FROM users WHERE stripe_customer_id = ?").get(object.customer);
    if (user) db.prepare("INSERT INTO payments (invoice_id, user_id, amount, currency, status, receipt_url, paid_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(invoice_id) DO UPDATE SET amount = excluded.amount, status = excluded.status, receipt_url = excluded.receipt_url, paid_at = excluded.paid_at")
      .run(object.id, user.id, object.amount_paid || 0, object.currency || "usd", event.type === "invoice.paid" ? "paid" : event.type === "invoice.voided" ? "void" : "failed", object.hosted_invoice_url || null, (object.status_transitions?.paid_at || object.created || 0) * 1000);
  }
  db.prepare("INSERT INTO webhook_events (id, received_at) VALUES (?, ?)").run(event.id, Date.now());
}

module.exports = { register, login, createSession, currentUser, setViewMode, userByShareToken, deleteSession, setTier, setAdmin, listSubscribers, adminStats, listPayments, listActions, changeTier, changeAccountStatus, setStripeCustomer, processStripeEvent };
