ALTER TABLE "agent_credentials" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_health_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "agent_credentials_no_tenant_scope" ON "agent_credentials" AS PERMISSIVE FOR ALL TO public USING (true);--> statement-breakpoint
CREATE POLICY "agent_health_checks_no_tenant_scope" ON "agent_health_checks" AS PERMISSIVE FOR ALL TO public USING (true);--> statement-breakpoint
CREATE POLICY "agents_no_tenant_scope" ON "agents" AS PERMISSIVE FOR ALL TO public USING (true);