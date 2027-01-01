import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "$lib/server/db/schema";

// Replaces $lib/server/db in tests: an in-memory Postgres with the real migrations.
export const db = drizzle(new PGlite(), { schema });

await migrate(db, { migrationsFolder: "drizzle" });

export const runMigrations = async () => {};
