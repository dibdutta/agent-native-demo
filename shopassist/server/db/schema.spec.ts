import { getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import { SHOPASSIST_MIGRATIONS } from "./migrations.js";
import * as schema from "./schema.js";

const schemaTables = (Object.values(schema) as unknown[])
  .flatMap((v) => (is(v, PgTable) ? [getTableName(v)] : []))
  .sort();

const migrationTables = SHOPASSIST_MIGRATIONS.flatMap((m) =>
  [...(typeof m.sql === "string" ? m.sql : (m.sql.postgres ?? "")).matchAll(
    /CREATE TABLE IF NOT EXISTS ([a-z_]+)/g,
  )].map((x) => x[1]!),
).sort();

describe("schema guards", () => {
  it("prefixes every table with 'shop' so framework tables never shadow ours", () => {
    expect(schemaTables.length).toBeGreaterThan(10);
    for (const name of schemaTables) expect(name).toMatch(/^shops?(_|$)/);
  });

  it("keeps the Drizzle schema and the SQL migrations in sync", () => {
    expect(migrationTables).toEqual(schemaTables);
  });
});
