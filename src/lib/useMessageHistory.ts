import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type MessageLogEntry } from './api';
import { createHistoryLoader } from './messageHistory';

type State={userId:string;logs:MessageLogEntry[];loading:boolean;error:boolean;updatedAt:number|null};
const empty=(userId:string):State=>({userId,logs:[],loading:false,error:false,updatedAt:null});
export function useMessageHistory(userId:string|undefined,visible:boolean){
  const [state,setState]=useState<State>(()=>empty(''));
  const loader=useRef<ReturnType<typeof createHistoryLoader<MessageLogEntry[]>>|null>(null);
  const refresh=useCallback(()=>loader.current?.refresh()||Promise.resolve(),[]);
  useEffect(()=>{
    if(!userId){setState(empty(''));return;}
    if(!visible)return;
    const instance=createHistoryLoader(signal=>api.listLogs(signal).then(r=>r.logs),next=>{
      setState(prev=>{
        const current=prev.userId===userId?prev:empty(userId);
        return {...current,loading:next.loading,error:next.error??current.error,
          ...(next.value?{logs:next.value,updatedAt:Date.now()}:{}),
        };
      });
    });
    loader.current=instance;
    const poll=()=>{if(document.visibilityState==='visible')void instance.refresh();};
    void instance.refresh();
    const timer=window.setInterval(poll,5000);
    document.addEventListener('visibilitychange',poll);
    window.addEventListener('focus',poll);
    return ()=>{
      instance.dispose();loader.current=null;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange',poll);
      window.removeEventListener('focus',poll);
    };
  },[userId,visible]);
  // Never show another authenticated account's previously loaded rows.
  return {...(state.userId===userId?state:empty(userId||'')),refresh};
}
