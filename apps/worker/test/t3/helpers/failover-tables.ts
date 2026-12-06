// The shared DDL predates migration 0032; failover tests create the tables they read and drop them after.
export const dropFailoverTables = [
  "DROP TABLE IF EXISTS provider_health",
  "DROP TABLE IF EXISTS model_levels",
  "DROP TABLE IF EXISTS host_provider_orders",
];
export const createFailoverTables = [
  ...dropFailoverTables,
  "CREATE TABLE provider_health (org_id text NOT NULL, host_id text NOT NULL, provider_instance_id text NOT NULL, pool text DEFAULT '' NOT NULL, status text NOT NULL, since integer NOT NULL, until integer NOT NULL, until_source text NOT NULL, reason text, updated_at integer NOT NULL)",
  "CREATE UNIQUE INDEX provider_health_scope_unique ON provider_health (org_id, host_id, provider_instance_id, pool)",
  "CREATE TABLE model_levels (org_id text NOT NULL, host_id text, provider_instance_id text NOT NULL, model text NOT NULL, options text, level_key text NOT NULL, rank integer NOT NULL, status text NOT NULL, source text NOT NULL, updated_at integer NOT NULL)",
  "CREATE UNIQUE INDEX model_levels_org_host_model_unique ON model_levels (org_id, host_id, provider_instance_id, model)",
  "CREATE TABLE host_provider_orders (org_id text NOT NULL, host_id text NOT NULL, provider_instance_id text NOT NULL, position integer NOT NULL, updated_at integer NOT NULL)",
];
