/** Single-flight refresh controller. Disposing a session prevents stale results
 * or errors from reaching another user's history, even if abort is ignored. */
export function createHistoryLoader<T>(
  load:(signal:AbortSignal)=>Promise<T>,
  onState:(state:{loading:boolean;value?:T;error?:boolean})=>void,
) {
  let disposed=false;
  let pending:Promise<void>|undefined;
  let controller:AbortController|undefined;
  function refresh():Promise<void>{
    if(disposed)return Promise.resolve();
    if(pending)return pending;
    controller=new AbortController();
    const signal=controller.signal;
    onState({loading:true});
    pending=Promise.resolve().then(()=>load(signal)).then(value=>{
      if(!disposed)onState({loading:false,value,error:false});
    }).catch(()=>{
      if(!disposed)onState({loading:false,error:true});
    }).finally(()=>{pending=undefined;controller=undefined;});
    return pending;
  }
  return {refresh,dispose(){disposed=true;controller?.abort();}};
}
