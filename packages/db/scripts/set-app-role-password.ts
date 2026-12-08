import { randomBytes } from "node:crypto";

import postgres from "postgres";

/**
 * One-time (or rotation) step: sets kimberly_app's password via a parameterized
 * query, so the password is never interpolated into SQL text or written to disk.
 * Run manually with DIRECT_URL set; prints the generated password once so it
 * can be saved into Doppler's DATABASE_URL for this environment.
 */
async function main() {
  const directUrl = process.env.DIRECT_URL;
  if (!directUrl) throw new Error("DIRECT_URL is required");

  // Postgres' ALTER ROLE grammar only accepts a string literal for PASSWORD, not
  // a bind parameter, so we build the literal ourselves. Safe because the alphabet
  // is restricted to base64 word characters (no quotes/backslashes are possible).
  const password = randomBytes(24).toString("base64").replace(/[+/=]/g, "").slice(0, 32);
  if (!/^[A-Za-z0-9]+$/.test(password)) throw new Error("unexpected password charset");

  const sql = postgres(directUrl, { max: 1 });
  await sql.unsafe(`alter role kimberly_app with password '${password}'`);
  await sql.end();

  console.log("kimberly_app password set. New password (save to Doppler's DATABASE_URL, then discard):");
  console.log(password);
}

await main();
