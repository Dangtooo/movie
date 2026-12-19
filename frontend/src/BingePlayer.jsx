import {useEffect,useRef,useState} from 'react';
import {ArrowLeft,List,SkipForward} from 'lucide-react';
import {BingeMedia,bingeUrl} from './binge';
import WatchParty from './WatchParty';
import {api,getSessionVersion} from './api';
import {personalCard} from './liveCatalog';
import {eventVersion} from './events';
import {getStorageScope,saveLocalProgress} from './storage';
import './binge.css';

export default function BingePlayer({movie,server,episode,progress,onBack,onEpisodes,onNext,onEnded,tv=false,onStartupFailure}){
  const frame=useRef(null),timeline=useRef([]),media=useRef(null),initial=useRef(progress);
  if(!media.current)media.current=new BingeMedia(frame);
  const [following,setFollowing]=useState(false),[notice,setNotice]=useState(''),[offline,setOffline]=useState(false);
  const [tvPaused,setTvPaused]=useState(true);
  const invited=new URLSearchParams(location.hash.split('?')[1]).has('room');
  const [connected,setConnected]=useState(false);
  const callbacks=useRef({});
  callbacks.current={onEnded,movie,server,episode,onStartupFailure,connected};
  useEffect(()=>{
    const video=media.current,owner=getStorageScope(),sessionVersion=getSessionVersion();
    let active=true,measured=false,lastRemote=0,lastLocal=0,opened=false;
    let resume=!invited&&!initial.current?.completed?initial.current?.position||0:0;
    // Metadata/Play alone does not mean frames are advancing. Only recover
    // once on TV startup, never while paused or already watching together.
    let firstTime=null,started=false,timer;
    function failStartup(){
      if(!active||started)return;
      const current=callbacks.current;
      if(tv&&!invited&&!current.connected&&current.onStartupFailure){
        started=true;
        current.onStartupFailure();
      }else setNotice('Chưa nhận được tín hiệu phát. Nhấn Play hoặc chọn server khác.');
    }
    timer=setTimeout(failStartup,15000);
    function save(remote){
      if(!opened||getStorageScope()!==owner||getSessionVersion()!==sessionVersion)return;
      const {movie,server,episode}=callbacks.current;
      const body={server:server.id,episode_slug:episode.slug,episode_name:episode.name,event_version:eventVersion(initial.current?.event_version||0)};
      if(measured){body.position=video.position;body.duration=video.duration||null;}
      saveLocalProgress(movie,body,owner);lastLocal=Date.now();
      if(!remote)return;
      lastRemote=lastLocal;
      api('/progress/'+movie.slug,{method:'POST',sessionVersion,keepalive:true,body:JSON.stringify({...body,movie:personalCard(movie)})})
        .then(()=>{if(active)setOffline(false);}).catch(()=>{if(active)setOffline(true);});
    }
    function receive(message){
      const event=video.receive(message);
      if(!event)return;
      if(tv&&['play','pause','ended'].includes(event))setTvPaused(video.paused);
      if(event==='error'){
        setNotice('Không phát được phim. Hãy thử đổi server.');
        if(tv&&!started){clearTimeout(timer);timer=setTimeout(failStartup,2500);}
        return;
      }
      if(!tv&&(event==='duration'||event==='serverchange'))clearTimeout(timer);
      if(tv&&event==='pause'&&opened){clearTimeout(timer);started=true;}
      if(tv&&event==='time'&&!started){
        if(firstTime!==null&&video.position>firstTime+.05&&!video.paused){
          started=true;clearTimeout(timer);
        }
        firstTime=video.position;
      }
      if(event==='duration'&&resume>0){
        if(resume<video.duration-1)video.currentTime=resume;
        resume=0;
      }
      if(event==='play'||event==='time'&&video.currentTime>0){
        if(!tv)clearTimeout(timer);
        setNotice('');
        if(!opened){opened=true;save(true);}
      }
      if(event==='time'||event==='seek'||event==='ended'){
        if(resume>0&&event==='time'||event==='ended'&&!video.duration)return;
        measured=true;
        if(event==='seek')resume=0;
        if(event==='time'&&Date.now()-lastLocal>=2000)save(Date.now()-lastRemote>=15000);
      }
      if(['pause','seek','ended'].includes(event)&&measured)save(true);
      if(event==='ended')callbacks.current.onEnded();
    }
    const flush=()=>{if(measured)save(true);};
    window.addEventListener('message',receive);window.addEventListener('pagehide',flush);
    return ()=>{active=false;clearTimeout(timer);window.removeEventListener('message',receive);window.removeEventListener('pagehide',flush);flush();};
  },[invited,tv]);
  return <section className="binge-player">
    <div className="player-top binge-bar">
      <button className="player-icon" aria-label="Quay lại" onClick={onBack}><ArrowLeft/></button>
      <div className="binge-name"><h1>{movie.name}</h1><span>Server chính · {episode.name}{following?' · Theo chủ phòng':''}</span></div>
      {tv&&!following&&<div className="tv-transport">
        <button aria-label="Lùi 10 giây" onClick={()=>{media.current.currentTime=Math.max(0,media.current.currentTime-10);}}>−10s</button>
        <button data-tv-toggle aria-label={tvPaused?'Phát':'Tạm dừng'} onClick={()=>{const v=media.current;v.paused?v.play():v.pause();}}>Phát / Dừng</button>
        <button aria-label="Tiến 10 giây" onClick={()=>{const v=media.current;v.currentTime=Math.min(v.duration||Infinity,v.currentTime+10);}}>+10s</button>
      </div>}
      <WatchParty videoRef={media} timeline={timeline} movie={movie} server={server} episode={episode} available onConnection={setConnected} onFollowing={setFollowing} bingePath={episode.binge}/>
      {onNext&&!following&&<button className="player-icon" aria-label="Tập tiếp" onClick={onNext}><SkipForward/></button>}
      <button className="server-toggle" aria-label="Server và tập" onClick={onEpisodes}><List size={20}/><b>Server và tập</b></button>
    </div>
    {(notice||offline)&&<p role="status">{notice||'Tiến độ đã lưu trên thiết bị, chưa đồng bộ được.'}</p>}
    <iframe ref={frame} tabIndex={tv?-1:undefined} title={'Server chính · '+movie.name+' · '+episode.name} src={bingeUrl(episode.binge,invited)} allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowFullScreen referrerPolicy="strict-origin-when-cross-origin"/>
  </section>;
}
