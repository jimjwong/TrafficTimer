const { setTier } = require("./auth");

const [email, tier] = process.argv.slice(2);
if (!email || !tier) {
  console.error("Usage: node set-tier.js email@example.com paid|free");
  process.exit(1);
}
try {
  const changed = setTier(email, tier);
  if (!changed) throw new Error("Account not found.");
  console.log(`Updated ${email} to ${tier}.`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
