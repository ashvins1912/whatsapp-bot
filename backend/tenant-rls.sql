-- Executed only if tenant isolation is explicitly enabled. Requires an owner
-- with permission to create/grant the NOLOGIN role (or a preprovisioned role).
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='relaywa_tenant_scope') THEN
   CREATE ROLE relaywa_tenant_scope NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;
 END IF;
 IF NOT pg_has_role(current_user,'relaywa_tenant_scope','MEMBER') THEN
   EXECUTE format('GRANT relaywa_tenant_scope TO %I',current_user);
 END IF;
END $$;
GRANT USAGE ON SCHEMA public TO relaywa_tenant_scope;
DO $$
DECLARE t text; col text;
BEGIN
 FOREACH t IN ARRAY ARRAY['users','subscriptions','whatsapp_devices','message_logs',
  'user_sessions','security_audit_logs','plan_requests','payment_profiles','followup_rules','customer_followups',
  'webhook_idempotency','inbound_delivery','inbound_jobs'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
   EXECUTE format('DROP POLICY IF EXISTS relaywa_tenant_isolation ON %I',t);
   IF t IN ('webhook_idempotency','inbound_delivery','inbound_jobs') THEN
     col := CASE WHEN t='webhook_idempotency' THEN 'gowa_device_id' ELSE 'device_id' END;
     EXECUTE format('CREATE POLICY relaywa_tenant_isolation ON %I TO relaywa_tenant_scope USING (EXISTS (SELECT 1 FROM whatsapp_devices d WHERE d.gowa_device_id=%I.%I AND d.user_id::text=current_setting(''relaywa.tenant_id'',true))) WITH CHECK (EXISTS (SELECT 1 FROM whatsapp_devices d WHERE d.gowa_device_id=%I.%I AND d.user_id::text=current_setting(''relaywa.tenant_id'',true)))',t,t,col,t,col);
   ELSE
     col := CASE WHEN t='users' THEN 'id' ELSE 'user_id' END;
     EXECUTE format('CREATE POLICY relaywa_tenant_isolation ON %I TO relaywa_tenant_scope USING (%I::text=current_setting(''relaywa.tenant_id'',true)) WITH CHECK (%I::text=current_setting(''relaywa.tenant_id'',true))',t,col,col);
   END IF;
   EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON %I TO relaywa_tenant_scope',t);
 END LOOP;
END $$;
