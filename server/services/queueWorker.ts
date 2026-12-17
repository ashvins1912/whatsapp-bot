import { claimQueuedJob, finishQueuedJob, reviewStaleJobs } from '../db';
import { processInbound } from './inbound';
import { traced, recordMetric } from '../telemetry';

export const INBOUND_QUEUE_ENABLED=process.env.INBOUND_QUEUE_ENABLED==='true';
export function startQueueWorker() {
  if(!INBOUND_QUEUE_ENABLED)return async()=>{};
  let busy=false,stopping=false,lastSweep=0;
  const tick=async()=>{
    if(busy||stopping)return;
    busy=true;
    try {
      if(Date.now()-lastSweep>60000){await reviewStaleJobs();lastSweep=Date.now();}
      const job=await claimQueuedJob();if(!job)return;
      let terminal:'SENT'|'SKIPPED'|'REVIEW'='REVIEW',reason='PROCESSING_FAILED';
      const started=Date.now();
      if(job.payload){
        try {
          const result=await traced('queue_job',()=>processInbound(job.payload!),job.payload.traceparent);
          if(result.status===200&&typeof result.body.sent==='boolean'){
            terminal=result.body.sent?'SENT':'SKIPPED';reason=result.body.reason||terminal;
          }
        }catch{}
      }else{reason='INVALID_ENCRYPTED_PAYLOAD';}
      await finishQueuedJob(job,terminal,reason);
      recordMetric('queue_delivery',terminal.toLowerCase(),(Date.now()-started)/1000);
    }catch{recordMetric('queue_worker','error',0);}
    finally{busy=false;}
  };
  const timer=setInterval(()=>void tick(),500);timer.unref();void tick();
  return async()=>{stopping=true;clearInterval(timer);while(busy)await new Promise(r=>setTimeout(r,100));};
}
