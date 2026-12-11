import { sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

/**
 * drizzle-orm's built-in cosineDistance() binds the embedding array as an
 * untyped ("unknown") query parameter, which Postgres can't resolve against
 * pgvector's <=> operator — it fails live with "operator does not exist:
 * vector <=> unknown" even though it type-checks and passes against a mocked
 * db in tests. Casting the parameter to ::vector fixes it.
 */
export function cosineDistance(column: PgColumn, value: number[]): SQL {
  // Both the vector type and its <=> operator live in the "extensions"
  // schema (not public). Postgres resolves a bare "<=>" by searching
  // search_path, which doesn't necessarily include "extensions" for every
  // connection/role — so both the cast and the operator itself need to be
  // schema-qualified (via the OPERATOR(schema.op) syntax) rather than relying
  // on search_path.
  return sql`${column} OPERATOR(extensions.<=>) ${JSON.stringify(value)}::extensions.vector`;
}
