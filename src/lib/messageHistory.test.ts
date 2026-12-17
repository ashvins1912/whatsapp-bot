import test from 'node:test';
import assert from 'node:assert/strict';
import { createHistoryLoader } from './messageHistory';
test('manual and automatic history refresh coalesce; errors preserve last loaded data',async()=>{
  let loads=0,resolve!:(v:string[])=>void,reject!:(e:Error)=>void;
  const states:unknown[]=[];
  const loader=createHistoryLoader<string[]>(()=>{loads++;return new Promise((r,j)=>{resolve=r;reject=j;});},s=>states.push(s));
  const first=loader.refresh();assert.equal(first,loader.refresh());
  await Promise.resolve();assert.equal(loads,1);
  resolve(['actual acknowledged reply']);await first;
  const next=loader.refresh();await Promise.resolve();reject(new Error('unavailable'));await next;
  assert.deepEqual(states,[{loading:true},{loading:false,value:['actual acknowledged reply'],error:false},{loading:true},{loading:false,error:true}]);
});
test('disposed history fetch is aborted and cannot publish stale cross-account rows',async()=>{
  let resolve!:(v:string[])=>void,signal!:AbortSignal;
  const states:unknown[]=[];
  const loader=createHistoryLoader<string[]>(s=>{signal=s;return new Promise(r=>resolve=r);},s=>states.push(s));
  const pending=loader.refresh();await Promise.resolve();
  loader.dispose();assert.ok(signal.aborted);
  resolve(['private data']);await pending;
  assert.deepEqual(states,[{loading:true}]);
  await loader.refresh();assert.deepEqual(states,[{loading:true}]);
});
