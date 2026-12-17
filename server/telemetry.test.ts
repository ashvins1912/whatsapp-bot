import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseTraceparent,traced,trackedFetch,currentTraceparent,metricsText} from './telemetry';
import {tenantScope,currentTenant,systemScope} from './tenantScope';
test('trace context is validated and propagated; no dynamic URL or data in metrics',async()=>{
  const tp='00-0123456789abcdef0123456789abcdef-0123456789abcdef-01';
  assert.equal(parseTraceparent('00-'+'0'.repeat(32)+'-0123456789abcdef-01'),undefined);
  assert.equal(parseTraceparent('secret-user-data'),undefined);
  await traced('test_inbound',async()=>{
    assert.ok(currentTraceparent()?.includes('0123456789abcdef0123456789abcdef'));
    const wrapped=trackedFetch('test_dependency',async(_input,init)=>{
      assert.match(new Headers(init?.headers).get('traceparent')||'',/^00-0123456789abcdef0123456789abcdef-[a-f0-9]{16}-01$/);
      assert.equal(new Headers(init?.headers).get('authorization'),'fixture-secret');
      return new Response('ok');
    });
    await wrapped('https://example.invalid/private-customer',{headers:{authorization:'fixture-secret'}});
  },tp);
  const m=metricsText();
  assert.match(m,/test_dependency/);
  assert.doesNotMatch(m,/private-customer|fixture-secret|0123456789abcdef/);
});
test('tenant context isolated across concurrent requests and explicit system operation',async()=>{
  const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002';
  await Promise.all([a,b].map(t=>tenantScope(t,async()=>{await new Promise(r=>setTimeout(r,5));assert.equal(currentTenant(),t);systemScope(()=>assert.equal(currentTenant(),null));assert.equal(currentTenant(),t)})));
  assert.equal(currentTenant(),null);
  assert.throws(()=>tenantScope('forged',()=>{}));
});
