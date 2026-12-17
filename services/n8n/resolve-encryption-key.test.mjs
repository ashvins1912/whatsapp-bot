import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveEncryptionKey } from './resolve-encryption-key.mjs';
function fixture(t, config) {
  const dir=mkdtempSync(join(tmpdir(),'relaywa-n8n-key-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  if (config!==undefined) writeFileSync(join(dir,'config'),JSON.stringify(config),{mode:0o600});
  return dir;
}
test('fresh volume accepts explicitly configured key, rejects empty key',t=>{
  const directory=fixture(t);
  assert.deepEqual(resolveEncryptionKey({directory,configured:'fresh-fixture-key'}),{key:'fresh-fixture-key',recovered:false});
  assert.throws(()=>resolveEncryptionKey({directory,configured:''}),/Fresh n8n/);
});
test('persisted matching key is unchanged; local mismatch recovers without modifying config',t=>{
  const directory=fixture(t,{encryptionKey:'original-fixture-key',instanceId:'instance'});
  const before=readFileSync(join(directory,'config'));
  assert.deepEqual(resolveEncryptionKey({directory,configured:'original-fixture-key'}),{key:'original-fixture-key',recovered:false});
  for(const configured of ['wrong-fixture-key','',undefined]){
    assert.deepEqual(resolveEncryptionKey({directory,configured,policy:'preserve-existing'}),{key:'original-fixture-key',recovered:true});
  }
  assert.deepEqual(readFileSync(join(directory,'config')),before);
});
test('strict policy rejects mismatch and never reveals keys in exceptions',t=>{
  const directory=fixture(t,{encryptionKey:'original-fixture-key'});
  assert.throws(()=>resolveEncryptionKey({directory,configured:'changed-fixture-key'}),e=>e.message.includes('does not match')&&!e.message.includes('fixture-key'));
  assert.throws(()=>resolveEncryptionKey({directory,configured:'original-fixture-key',policy:'unknown'}),/Invalid RELAYWA/);
});
test('missing key in existing data volume must fail closed',t=>{
  const directory=fixture(t);writeFileSync(join(directory,'database.sqlite'),'existing fixture');
  assert.throws(()=>resolveEncryptionKey({directory,configured:'new-key',policy:'preserve-existing'}),/no config/);
});
test('malformed or symlinked config is not regenerated or followed',t=>{
  const directory=fixture(t,{encryptionKey:''});
  assert.throws(()=>resolveEncryptionKey({directory,configured:'new-key',policy:'preserve-existing'}),/missing a valid/);
  writeFileSync(join(directory,'config'),'{');
  assert.throws(()=>resolveEncryptionKey({directory,configured:'new-key',policy:'preserve-existing'}),/Cannot parse/);
  rmSync(join(directory,'config'));
  symlinkSync('/does-not-exist',join(directory,'config'));
  assert.throws(()=>resolveEncryptionKey({directory,configured:'new-key',policy:'preserve-existing'}),/Invalid persistent/);
});
