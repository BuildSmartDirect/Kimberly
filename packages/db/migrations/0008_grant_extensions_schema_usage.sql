-- kimberly_app needs USAGE on the "extensions" schema to use the vector type
-- and <=> operator in queries (e.g. an explicit ::extensions.vector cast) —
-- found live when memory/document retrieval failed with "permission denied
-- for schema extensions" even though table-level grants were already correct.
grant usage on schema extensions to kimberly_app;
