import { useEffect, useState } from 'react';
import { api, getSessionVersion } from './api';
import { directPlayback } from './directPlayback';

// Tab memory only. Never put signed playback data in storage or a shared HTTP cache.
const cache=new Map(), pending=new Map();
const loading={data:null,loading:true,error:''};
const idle={...loading,loading:false};
function remember(key,value) {
  if(cache.size>=100)cache.delete(cache.keys().next().value);
  cache.set(key,value);
}
function load(key,slug,fresh,session) {
  if(pending.has(key))return pending.get(key);
  // Playback always starts with an authenticated route lookup, even after a
  // cached modal. The metadata and short-lived playback caches never overlap.
  const job=api('/movies/'+encodeURIComponent(slug)+'/info')
    .then(info=>{
      if(session!==getSessionVersion())throw new DOMException('Phiên đã đổi','AbortError');
      if(info?.slug!==slug)throw new Error('Dữ liệu phim không khớp. Vui lòng thử lại.');
      if(fresh&&!info.infoReady)cache.delete(session+':info:'+slug);
      return fresh?directPlayback(info):info;
    })
    .then(data=>{
      if(data?.slug!==slug)throw new Error('Dữ liệu phim không khớp. Vui lòng thử lại.');
      if(session===getSessionVersion())remember(key,{data,at:Date.now()});
      return data;
    }).catch(error=>{
      if(session===getSessionVersion() && error.code==='SOURCE_RATE_LIMITED' && error.retryAt>Date.now())
        remember(key,{error});
      throw error;
    }).finally(()=>pending.delete(key));
  pending.set(key,job);
  return job;
}

export function useMovie(slug,enabled=true,{fresh=false}={}) {
  const session=getSessionVersion(),key=session+(fresh?':play:':':info:')+slug;
  const [manual,setManual]=useState(null);
  const [state,setState]=useState(null);
  useEffect(()=>{
    if(!enabled||!slug)return;
    let active=true,timer;
    const live=()=>active&&session===getSessionVersion();
    const show=value=>{if(live())setState({key,fresh,...value});};
    const force=manual?.key===key;
    const cached=cache.get(key);
    const playable=cached?.data?.episodes?.some(s=>s.server_data?.some(e=>e.link_m3u8||e.link_embed));
    // A short remount may reuse its own links. Explicit refresh bypasses this.
    if(!force && cached?.data && Date.now()-cached.at<(fresh?(playable?20000:0):900000)) {
      show({...idle,data:cached.data});
    } else {
      const run=async(retried=false)=>{
        if(!live())return;
        show(loading);
        try {
          const limit=cache.get(key)?.error;
          if(limit?.retryAt>Date.now())throw limit;
          const data=await load(key,slug,fresh,session);
          show({...idle,data});
        } catch(error) {
          if(!live())return;
          const left=error.retryAt-Date.now();
          if(error.code!=='SOURCE_RATE_LIMITED'||!Number.isFinite(left)||left<=0) {
            show({...idle,error:error.message});return;
          }
          const auto=!error.manualOnly&&!retried&&left<=60000;
          const tick=()=>{
            if(!live())return;
            const ms=error.retryAt-Date.now();
            if(ms<=0){
              if(auto)run(true);
              else show({...idle,error:error.message});
              return;
            }
            show({...loading,waiting:`Nguồn đang giới hạn yêu cầu. ${auto?'Tự thử lại sau':'Vui lòng chờ'} ${Math.ceil(ms/1000)} giây.`});
            timer=setTimeout(tick,Math.min(1000,ms));
          };
          tick();
        }
      };
      run();
    }
    return()=>{active=false;clearTimeout(timer);};
  },[key,session,slug,enabled,fresh,manual]);
  const current=state?.key===key&&state.fresh===fresh?state:loading;
  return {...(enabled&&slug?current:idle),retry:()=>setManual({key})};
}
