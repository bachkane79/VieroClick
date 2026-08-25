import { defineConfig } from "drizzle-kit";
import * as dotenv from "dotenv";
import * as path from "path";

// The root `.env` is this repo's only committed-convention env file (CLAUDE.md:
// "DATABASE_URL must be set in the root .env first"), but this config used to
// read only `../../.env.local` — a file that does not exist here — so every
// db:push/db:migrate failed with "DATABASE_URL is required" unless the caller
// exported it by hand. Load both, `.env.local` last so it still wins.
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../.env.local"), override: true });

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required");
}

export default defineConfig({
  schema: "./src/schema/index.ts",
  out: "./migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
  verbose: true,
  strict: true,
});
