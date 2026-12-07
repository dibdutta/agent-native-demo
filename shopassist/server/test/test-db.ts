/**
 * In-memory Postgres (PGlite) with the real migrations, for domain tests.
 *
 * Booting PGlite (WASM Postgres) for every test occasionally stalled for
 * minutes, so each test file boots it once and every createTestDb() call
 * empties the tables instead. Tests still get a clean database each time.
 */
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import { SHOPASSIST_MIGRATIONS } from "../db/migrations.js";
import * as schema from "../db/schema.js";
import type { Db } from "../domain/booking.js";

let shared: Promise<{ client: PGlite; db: Db; tables: string[] }> | null = null;

async function boot() {
  const client = new PGlite();
  for (const m of SHOPASSIST_MIGRATIONS) {
    const sql = typeof m.sql === "string" ? m.sql : m.sql.postgres;
    if (sql) await client.exec(sql);
  }
  const { rows } = await client.query<{ tablename: string }>(
    "select tablename from pg_tables where schemaname = 'public'",
  );
  const db = drizzle(client, { schema }) as unknown as Db;
  return { client, db, tables: rows.map((r) => `"${r.tablename}"`) };
}

export async function createTestDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  shared ??= boot();
  const { client, db, tables } = await shared;
  if (tables.length) await client.exec(`TRUNCATE ${tables.join(", ")}`);
  // The shared instance lives until the test worker exits.
  return { db, close: async () => {} };
}
