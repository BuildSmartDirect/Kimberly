import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const directUrl = process.env.JADEN_DIRECT_URL;
if (!directUrl) {
  throw new Error("JADEN_DIRECT_URL is required to run migrations");
}

const client = postgres(directUrl, { max: 1, prepare: false });
const db = drizzle(client);

await migrate(db, { migrationsFolder: "./migrations" });
await client.end();

console.log("Migrations applied.");
