import { AsyncLocalStorage } from 'node:async_hooks';
import type pg from 'pg';

const storage = new AsyncLocalStorage<string | null>();
const ROLE = 'relaywa_tenant_scope';
export const tenantRlsEnabled = process.env.TENANT_RLS_ENABLED === 'true';
export function tenantScope<T>(userId: string, fn: () => T): T {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) throw Error('Invalid tenant scope');
  return storage.run(userId, fn);
}
export function systemScope<T>(fn: () => T): T { return storage.run(null, fn); }
export function currentTenant(): string | null { return storage.getStore() || null; }

// The application owner performs migrations and trusted system operations. For
// a tenant request, every SQL statement runs in the NOLOGIN, non-owner role.
async function setScope(client: pg.PoolClient, tenant: string) {
  await client.query('SET LOCAL ROLE '+ROLE);
  await client.query("SELECT set_config('relaywa.tenant_id',$1,true)", [tenant]);
}
export async function verifyTenantRole(pool: pg.Pool) {
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    await setScope(client,'00000000-0000-4000-8000-000000000000');
    const result=await client.query(`SELECT current_user::text AS name, r.rolsuper, r.rolbypassrls,
      r.rolcreaterole, r.rolcreatedb, r.rolcanlogin, r.rolinherit,
      EXISTS (SELECT 1 FROM pg_auth_members WHERE member=r.oid) AS inherited,
      EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='public' AND c.relowner=r.oid) AS owns_tables
      FROM pg_roles r WHERE r.rolname=current_user`);
    const r=result.rows[0];
    if (!r || r.name!==ROLE || r.rolsuper || r.rolbypassrls || r.rolcreaterole ||
        r.rolcreatedb || r.rolcanlogin || r.rolinherit || r.inherited || r.owns_tables) throw Error('Unsafe tenant database role');
    // A role without the expected policy cannot start in enforced mode.
    const policies=await client.query("SELECT count(*)::int AS n FROM pg_policies p JOIN pg_namespace n ON n.nspname=p.schemaname JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=p.tablename WHERE p.schemaname='public' AND p.policyname='relaywa_tenant_isolation' AND c.relrowsecurity AND p.roles=ARRAY['relaywa_tenant_scope']::name[]");
    if (policies.rows[0]?.n!==13) throw Error('Tenant RLS policies incomplete');
    await client.query('ROLLBACK');
  } catch(e) { await client.query('ROLLBACK').catch(()=>{}); throw e; }
  finally { client.release(); }
}

export async function scopedQuery(pool: pg.Pool, sql: string, args?: any[]) {
  const tenant=currentTenant();
  if (!tenantRlsEnabled || !tenant) return pool.query(sql,args);
  const client=await pool.connect();
  try {
    await client.query('BEGIN'); await setScope(client,tenant);
    const result=await client.query(sql,args);
    await client.query('COMMIT'); return result;
  } catch(e) { await client.query('ROLLBACK').catch(()=>{}); throw e; }
  finally { client.release(); }
}

// Existing repository functions already open/commit their own transactions.
// Apply the restricted role immediately after BEGIN on the same physical socket.
export async function scopedConnect(pool: pg.Pool) {
  const client=await pool.connect(), tenant=currentTenant();
  if (!tenantRlsEnabled || !tenant) return client;
  const query=client.query.bind(client);
  return new Proxy(client, {get(target, prop) {
    if (prop==='query') return async (sql: string,args?: any[])=>{
      const result=await query(sql,args);
      if (/^BEGIN\s*;?$/i.test(sql.trim())) await setScope(client,tenant);
      return result;
    };
    const value=Reflect.get(target,prop,target);
    return typeof value==='function'?value.bind(target):value;
  }}) as pg.PoolClient;
}
