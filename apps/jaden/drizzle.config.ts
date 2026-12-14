import { defineConfig } from "drizzle-kit";

const directUrl = process.env.JADEN_DIRECT_URL;
if (!directUrl) {
  throw new Error("JADEN_DIRECT_URL is required to run drizzle-kit (migrations use the direct connection)");
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./migrations",
  dbCredentials: {
    url: directUrl,
  },
});
