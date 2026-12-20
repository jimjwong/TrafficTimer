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
    db.prepare("INSERT INTO users (id, email, password_hash, share_token) VALUES (?, ?, ?, ?)")
      .run(id, normalized, passwordHash, crypto.randomBytes(24).toString("hex"));
  } catch (error) {
    if (error.message.includes("UNIQUE constraint failed: users.email")) throw new Error("That email is already registered.");
    throw error;
  }
  return db.prepare("SELECT id, email, tier, share_token FROM users WHERE id = ?").get(id);
}

function login(email, password) {
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(String(email || "").trim().toLowerCase());
  if (!user || typeof password !== "string") return null;
  const [salt, expected] = user.password_hash.split(":");
  const actual = crypto.scryptSync(password, salt, 64);
  if (!crypto.timingSafeEqual(actual, Buffer.from(expected, "hex"))) return null;
  return { id: user.id, email: user.email, tier: user.tier, share_token: user.share_token };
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
  return db.prepare("SELECT users.id, users.email, users.tier, users.share_token FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > ?")
    .get(hash(token), Date.now()) || null;
}

function userByShareToken(token) {
  return db.prepare("SELECT id, tier FROM users WHERE share_token = ?").get(token) || null;
}

function deleteSession(request) {
  const token = /(?:^|;\s*)tt_session=([a-f0-9]{64})(?:;|$)/.exec(request.headers.cookie || "")?.[1];
  if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash(token));
}

function setTier(email, tier) {
  if (!["free", "paid"].includes(tier)) throw new Error("Tier must be free or paid.");
  return db.prepare("UPDATE users SET tier = ? WHERE email = ?").run(tier, email.trim().toLowerCase()).changes;
}

module.exports = { register, login, createSession, currentUser, userByShareToken, deleteSession, setTier };
