// https://bingeapi.com/docs/ — only construct paths from provider metadata, never from a URL parameter.
export const BINGE_ORIGIN='https://bingeapi.st';
const positive=value=>/^\d{1,6}$/.test(String(value))&&Number(value)>0?Number(value):null;
function episodeNumber(ep){
  const labels=[ep.name,ep.slug];
  if(labels.some(v=>/special|ngoại truyện|\bova\b|trailer|preview|\d+[.,]\d+/i.test(v)))return null;
  const numbers=labels.map(s=>positive(String(s||'').trim().match(/^(?:(?:tập|tap|ep(?:isode)?|e)[ ._-]*)?(\d+)$/i)?.[1])).filter(Boolean);
  return new Set(numbers).size===1?numbers[0]:null;
}
export function bingePath(movie,ep){
  const id=/^[1-9]\d{0,11}$/.test(movie.tmdb_id)?movie.tmdb_id:/^tt\d{5,12}$/.test(movie.imdb_id)?movie.imdb_id:null;
  if(!id)return null;
  const type=movie.tmdb_type||movie.type;
  const number=episodeNumber(ep);
  const tv=['tv','series','tvshows'].includes(type)||(!['movie','single'].includes(type)&&(movie.tmdb_season!=null||Number(movie.episode_total)>1||number));
  if(!tv)return `/embed/movie/${id}`;
  // Binge has no season zero. Never treat a special or a split episode as episode 1.
  const season=movie.tmdb_season??movie.name?.match(/(?:phần|season)\s*(\d+)\)?\s*$/i)?.[1]??1;
  return positive(season)&&number?`/embed/tv/${id}/${Number(season)}/${number}`:null;
}
export function withBinge(movie,servers){
  const groups=servers.map(server=>({...server,server_data:server.server_data.map(ep=>{
    const path=bingePath(movie,ep);
    return path?{...ep,binge:path}:ep;
  })}));
  if(!groups.some(s=>s.server_data.length)){
    const ep={name:'Full',slug:'full'},path=bingePath(movie,ep);
    if(path?.startsWith('/embed/movie/'))groups.push({id:'b19e000000000001',server_name:'Server chính',server_data:[{...ep,binge:path}]});
  }
  return groups;
}
export function bingeUrl(path,invite){
  const query=new URLSearchParams({theme:'dark',color:'e50914',autoplay:invite?'0':'1',resume:'0',episodes:'0',next:'0',autonext:'0',sub_lang:'vie',sub_os:'1',title:'0',pause_overlay:'0'});
  return BINGE_ORIGIN+path+'?'+query;
}

// Adapt documented events to the small media interface used by WatchParty. Binge
// has no rate command, so the room uses 1x and periodically corrects drift.
export class BingeMedia extends EventTarget {
  constructor(frame){
    super();this.frame=frame;this.position=0;this.duration=0;this.readyState=0;
    this.paused=true;this.ended=false;this.playbackRate=1;this.buffering=false;
  }
  send(command,value){
    if(this.readyState||command==='play')this.frame.current?.contentWindow?.postMessage({source:'bingeapi_player_command',command,value},BINGE_ORIGIN);
  }
  // The iframe sends time roughly once per second. Extrapolate only between
  // recent samples, never across buffering, pauses or lost player events.
  get currentTime(){
    if(this.paused||this.buffering||this.sampleAt==null)return this.position;
    const elapsed=Math.min(1.5,(performance.now()-this.sampleAt)/1000);
    return Math.min(this.duration||Infinity,this.position+elapsed);
  }
  set currentTime(seconds){if(Number.isFinite(seconds)&&seconds>=0)this.send('seek',seconds);}
  play(){this.send('play');return Promise.resolve();}
  pause(){this.send('pause');}
  receive(message){
    const {source,origin,data}=message;
    if(origin!==BINGE_ORIGIN||!source||source!==this.frame.current?.contentWindow||data?.source!=='bingeapi_player')return;
    const {event,info}=data;
    if(event==='error'||event==='serverchange')return event;
    if(['time','duration','seek'].includes(event)&&(!Number.isFinite(info)||info<0||info>604800))return;
    if(event==='buffering'&&typeof info!=='boolean')return;
    if(['play','pause','buffering','seek','time'].includes(event)){
      this.position=this.currentTime;
      this.sampleAt=performance.now();
    }
    let signal;
    switch(event){
      case 'duration': if(!info)return;this.duration=info;signal='loadedmetadata';break;
      case 'play': this.paused=false;this.ended=false;signal='playing';break;
      case 'pause': this.paused=true;signal='pause';break;
      case 'ended': this.paused=true;this.ended=true;if(this.duration)this.position=this.duration;signal='ended';break;
      case 'seek': case 'time': this.position=info;signal=event==='seek'?'seeked':'timeupdate';break;
      case 'buffering': this.buffering=info;signal=info?'waiting':'canplay';break;
      default:return;
    }
    this.readyState=this.buffering?2:4;
    this.dispatchEvent(new Event(signal));
    return event;
  }
}
