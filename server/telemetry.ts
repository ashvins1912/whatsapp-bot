import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { Request, Response, NextFunction } from 'express';

type SpanContext = { traceId: string; spanId: string; parentSpanId?: string };
type Metric = {count:number;sum:number;buckets:number[]};
const trace = new AsyncLocalStorage<SpanContext>();
const metrics = new Map<string,Metric>();
const bounds=[.01,.05,.1,.25,.5,1,2.5,5,15,30,60];
const pending: any[]=[];
const traceEndpoint=(process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT||'').trim();
if (traceEndpoint) {
  const url=new URL(traceEndpoint);
  if (!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||url.pathname!=='/v1/traces') throw Error('Invalid OTLP endpoint');
}
const id=(len:number)=>randomBytes(len).toString('hex');
export function parseTraceparent(value: unknown): SpanContext | undefined {
  if(typeof value!=='string') return;
  const m=/^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/.exec(value);
  if(m && !/^0+$/.test(m[1]) && !/^0+$/.test(m[2])) return {traceId:m[1],spanId:m[2]};
}
export function currentTraceparent() {
  const c=trace.getStore();
  return c ? '00-'+c.traceId+'-'+c.spanId+'-01' : undefined;
}
function begin(parent?: SpanContext) {
  return {traceId:parent?.traceId||id(16),spanId:id(8),parentSpanId:parent?.spanId};
}
export function recordMetric(operation: string, outcome:string, seconds:number) {
  // Only static operation names and bounded outcome labels are accepted.
  if(!/^[a-zA-Z0-9_:/.-]{1,100}$/.test(operation)||!['ok','error','rejected','queued','sent','skipped','review'].includes(outcome)) return;
  const key=operation+'|'+outcome;
  if(!metrics.has(key) && metrics.size>=500) return;
  const m=metrics.get(key)||{count:0,sum:0,buckets:bounds.map(()=>0)};
  m.count++;m.sum+=seconds;bounds.forEach((b,i)=>{if(seconds<=b)m.buckets[i]++});metrics.set(key,m);
}
function complete(c:SpanContext,name:string,start:number,elapsed:number,outcome:string,kind=1) {
  recordMetric(name,outcome,elapsed/1000);
  if(traceEndpoint && pending.length<1000) pending.push({
    traceId:c.traceId,spanId:c.spanId,...(c.parentSpanId?{parentSpanId:c.parentSpanId}:{}),name,kind,
    startTimeUnixNano:String(BigInt(start)*1000000n),
    endTimeUnixNano:String(BigInt(start)*1000000n+BigInt(Math.round(elapsed*1000000))),
    attributes:[{key:'relaywa.outcome',value:{stringValue:outcome}}],
    status:{code:outcome==='error'?2:1}
  });
}
export async function traced<T>(operation:string,fn:()=>Promise<T>,parent?:string,kind=1):Promise<T> {
  const c=begin(parent?parseTraceparent(parent):trace.getStore()), start=Date.now(), t=performance.now();
  return trace.run(c,async()=>{try{const v=await fn();complete(c,operation,start,performance.now()-t,'ok',kind);return v;}
    catch(e){complete(c,operation,start,performance.now()-t,'error',kind);throw e;}});
}
export function telemetryMiddleware(req:Request,res:Response,next:NextFunction) {
  const c=begin(parseTraceparent(req.headers.traceparent)), start=Date.now(), t=performance.now();
  res.setHeader('x-trace-id',c.traceId);
  const finish=()=>{const route=typeof req.route?.path==='string'?req.route.path:'/other';
    const operation='http:'+req.method+':'+route.replace(/[^a-zA-Z0-9_:/.-]/g,'_');
    complete(c,operation,start,performance.now()-t,res.statusCode>=500?'error':res.statusCode>=400?'rejected':'ok',2);};
  res.once('finish',finish);
  trace.run(c,next);
}
export function trackedFetch(operation:string,base:typeof fetch=fetch):typeof fetch {
  return (input,init)=>traced(operation,async()=>{
    const headers=new Headers(init?.headers);
    const tp=currentTraceparent();if(tp)headers.set('traceparent',tp);
    const res=await base(input,{...init,headers});
    if(!res.ok) recordMetric(operation+':http','error',0);
    return res;
  },undefined,3);
}
export function metricsText() {
  const lines=['# HELP relaywa_operation_duration_seconds Operation latency in seconds.','# TYPE relaywa_operation_duration_seconds histogram'];
  for(const [key,m] of metrics) {
    const [operation,outcome]=key.split('|'), labels='operation="'+operation+'",outcome="'+outcome+'"';
    bounds.forEach((b,i)=>lines.push('relaywa_operation_duration_seconds_bucket{'+labels+',le="'+b+'"} '+m.buckets[i]));
    lines.push('relaywa_operation_duration_seconds_bucket{'+labels+',le="+Inf"} '+m.count,
      'relaywa_operation_duration_seconds_count{'+labels+'} '+m.count,'relaywa_operation_duration_seconds_sum{'+labels+'} '+m.sum);
  }
  return lines.join('\n')+'\n';
}
export function startTraceExporter() {
  if(!traceEndpoint) return ()=>{};
  let active=false;
  const timer=setInterval(async()=>{
    if(active||!pending.length)return;
    active=true;const spans=pending.splice(0,100);
    try {
      const r=await fetch(traceEndpoint,{method:'POST',redirect:'error',headers:{'content-type':'application/json'},
        signal:AbortSignal.timeout(3000),body:JSON.stringify({resourceSpans:[{resource:{attributes:[{key:'service.name',value:{stringValue:'relaywa-api'}}]},scopeSpans:[{scope:{name:'relaywa'},spans}]}]})});
      if(!r.ok)throw Error('collector rejected batch');
      recordMetric('trace_export','ok',0);
    } catch {recordMetric('trace_export','error',0);}
    finally{active=false;}
  },2000);
  timer.unref();
  return ()=>clearInterval(timer);
}
