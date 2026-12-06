import { createGetDb } from "@agent-native/core/db";
import { registerIdentityColumns } from "@agent-native/core/org";

import * as schema from "./schema.js";

export const getDb = createGetDb(schema);
export { schema };

registerIdentityColumns([
  {
    table: "shop_customers",
    column: "email",
    emailChange: "retain",
    offboard: "retain",
    reason: "End-customer contact address supplied at booking; not a workspace member identity.",
  },
]);
