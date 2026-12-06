/** In-memory Postgres (PGlite) with the real migrations, for domain tests. */
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import { SHOPASSIST_MIGRATIONS } from "../db/migrations.js";
import * as schema from "../db/schema.js";
import type { Db } from "../domain/booking.js";

export async function createTestDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  const client = new PGlite();
  for (const m of SHOPASSIST_MIGRATIONS) {
    const sql = typeof m.sql === "string" ? m.sql : m.sql.postgres;
    if (sql) await client.exec(sql);
  }
  const db = drizzle(client, { schema }) as unknown as Db;
  return { db, close: () => client.close() };
}
