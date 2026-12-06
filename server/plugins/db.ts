import "../db/index.js";
import { runMigrations } from "@agent-native/core/db";

import { SHOPASSIST_MIGRATIONS } from "../db/migrations.js";

export default runMigrations(SHOPASSIST_MIGRATIONS, { table: "shopassist_migrations" });
