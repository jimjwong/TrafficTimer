const { setAdmin } = require("./auth");
const email = process.argv[2];
if (!email) {
  console.error("Usage: node set-admin.js admin@example.com");
  process.exit(1);
}
if (!setAdmin(email)) {
  console.error("Register the email account first.");
  process.exit(1);
}
console.log(`Super admin enabled for ${email}.`);
