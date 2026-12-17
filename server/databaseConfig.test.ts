import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveDatabaseUrl} from './databaseConfig';
test('Compose database credentials are encoded separately from the fixed host',()=>{
  const uri=resolveDatabaseUrl({RELAYWA_DB_HOST:'postgres',RELAYWA_DB_USER:'relaywa',RELAYWA_DB_PASSWORD:'a@:/?#%',RELAYWA_DB_NAME:'relaywa'});
  const url=new URL(uri);
  assert.equal(url.hostname,'postgres');
  assert.equal(decodeURIComponent(url.password),'a@:/?#%');
  assert.equal(resolveDatabaseUrl({DATABASE_URL:'postgresql://remote/db',RELAYWA_DB_HOST:'postgres'}),'postgresql://remote/db');
  assert.equal(resolveDatabaseUrl({}),'');
  assert.throws(()=>resolveDatabaseUrl({RELAYWA_DB_HOST:'postgres'}));
});
