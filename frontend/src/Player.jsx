import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, ChevronRight, Expand, List, LoaderCircle, Pause, Play, RotateCcw, RotateCw, Shrink, Volume2, VolumeX } from 'lucide-react';
import { api, getSessionVersion } from './api';
import { eventVersion } from './events';
import { VIDEO_SOURCE_RESOLVER } from './config';
import { formatTime, safeSource, youtubeId } from './media';
import { saveLocalProgress, getStorageScope } from './storage';
import Trailer from './Trailer';
import { createCleanPlaylistLoader, prepareNativePlaylist, sourceToClean, cleanToSource } from './cleanHls';

export default function Player({ movie, server, episode, progress, onEnded, onBack, onEpisodes, onNext, autoPlay = false }) {
  const root=useRef(null),videoRef=useRef(null),saveRef=useRef(()=>{}),idle=useRef(null),pulseTimer=useRef(null),callbacks=useRef({onEnded,onBack,onNext});
  callbacks.current={onEnded,onBack,onNext};
  const source=safeSource(VIDEO_SOURCE_RESOLVER(movie,episode));
  const initial=source?'video':youtubeId(movie.trailer_url)?'youtube':episode.link_embed?'embed':'none';
  const [mode,setMode]=useState(initial),[attempt,setAttempt]=useState(0),[error,setError]=useState(''),[loading,setLoading]=useState(true),[saveError,setSaveError]=useState('');
  const [state,setState]=useState({playing:false,time:0,duration:0,buffered:0,volume:1,muted:false,speed:1});
  const [controls,setControls]=useState(true),[fullscreen,setFullscreen]=useState(false),[pulse,setPulse]=useState(null),[hoverTime,setHoverTime]=useState(null),[tracks,setTracks]=useState([]),[subtitle,setSubtitle]=useState(-1);
  const reduced=useReducedMotion();
  const [filterWarning,setFilterWarning]=useState('');
  function showControls(){setControls(true);clearTimeout(idle.current);idle.current=setTimeout(()=>{const v=videoRef.current;if(v&&!v.paused&&!root.current?.querySelector(':focus-visible')&&!root.current?.querySelector('input:focus,select:focus'))setControls(false);},3000);}
  function flash(kind){clearTimeout(pulseTimer.current);setPulse({kind,id:performance.now()});pulseTimer.current=setTimeout(()=>setPulse(null),500);}
  function toggle(){const v=videoRef.current;if(!v)return;if(v.paused){v.play().catch(()=>setError('Không phát được video. Hãy thử lại.'));flash('play');}else{v.pause();flash('pause');}showControls();}
  function seek(delta){const v=videoRef.current;if(!v||!Number.isFinite(v.duration))return;v.currentTime=Math.max(0,Math.min(v.duration,v.currentTime+delta));flash((delta>0?'+':'−')+Math.abs(delta));showControls();}
  function mute(){const v=videoRef.current;if(v)v.muted=!v.muted;showControls();}
  function full(){if(document.fullscreenElement)document.exitFullscreen?.();else if(root.current?.requestFullscreen)root.current.requestFullscreen().catch(()=>setError('Trình duyệt không cho phép toàn màn hình.'));else videoRef.current?.webkitEnterFullscreen?.();showControls();}
  useEffect(()=>{
    let alive=true,ready=false,hls,nativeAttempt=false,recovered=false,lastLocal=0,lastRemote=0;
    const v=videoRef.current,owner=getStorageScope(),sessionVersion=getSessionVersion();
    let timeline=[],nativeTimer,nativeRelease=()=>{};
    const nativeController=new AbortController();setFilterWarning('');
    const updateTimeline=result=>{
      if(!alive)return;timeline=result.ranges;
      setFilterWarning(result.reason?'Nguồn này chưa hỗ trợ tạo bản lọc an toàn. Đang giữ nguyên nội dung.':'');
    };
    const body={server:server.id,episode_slug:episode.slug,episode_name:episode.name};
    const makeBody=()=>({...body,event_version:eventVersion(progress?.event_version||0)});
    const send=(payload)=>{if(server.custom)return;const {episode_name,...data}=payload;api('/progress/'+movie.slug,{method:'POST',keepalive:true,sessionVersion,body:JSON.stringify(data)}).then(()=>{if(alive)setSaveError('');}).catch(()=>{if(alive)setSaveError('Tiến độ đã lưu trên thiết bị. Chưa đồng bộ được.');});};
    const opened=makeBody();saveLocalProgress(movie,opened,owner);send(opened);
    const save=(remote=false)=>{if(!v||!ready||!Number.isFinite(v.currentTime))return;const payload={...makeBody(),position:cleanToSource(v.currentTime,timeline),duration:Number.isFinite(v.duration)?cleanToSource(v.duration,timeline):0};saveLocalProgress(movie,payload,owner);if(remote)send(payload);};
    saveRef.current=save;
    setLoading(mode==='video');setError('');
    if(mode!=='video')return()=>{alive=false;saveRef.current=()=>{};};
    const read=()=>{if(!alive)return;const buffered=v.buffered.length?v.buffered.end(v.buffered.length-1):0;setState({playing:!v.paused,time:v.currentTime||0,duration:Number.isFinite(v.duration)?v.duration:0,buffered,volume:v.volume,muted:v.muted,speed:v.playbackRate});};
    const metadata=()=>{const position=progress?.completed?0:sourceToClean(progress?.position||0,timeline);if(position>0&&Number.isFinite(v.duration)&&position<v.duration-1)v.currentTime=position;ready=true;setLoading(false);setError('');read();if(autoPlay)v.play().catch(()=>setControls(true));};
    const tick=()=>{read();const now=Date.now();if(now-lastLocal>=5000){lastLocal=now;const remote=now-lastRemote>=15000;if(remote)lastRemote=now;save(remote);}};
    const paused=()=>{read();save(true);setControls(true);};
    const ended=()=>{read();save(true);setControls(true);callbacks.current.onEnded?.();};
    const waiting=()=>setLoading(true),canPlay=()=>setLoading(false);
    const failed=()=>{if(nativeAttempt&&Hls.isSupported()){nativeAttempt=false;v.removeAttribute('src');v.load();startHls();return;}setLoading(false);setError('Nguồn video không phát được. Thử lại hoặc chọn nguồn khác.');};
    const hide=()=>{if(document.hidden)save(true);};
    const readTracks=()=>setTracks(Array.from(v.textTracks||[]).map((t,i)=>({index:i,label:t.label||t.language||'Phụ đề '+(i+1)})));
    const events={loadedmetadata:metadata,timeupdate:tick,seeked:tick,pause:paused,ended,waiting,canplay:canPlay,error:failed,play:()=>{read();showControls();},volumechange:read,ratechange:read,progress:read,loadeddata:readTracks};
    Object.entries(events).forEach(([name,fn])=>v.addEventListener(name,fn));
    v.textTracks?.addEventListener?.('addtrack',readTracks);
    document.addEventListener('visibilitychange',hide);window.addEventListener('pagehide',paused);
    function startHls(){const pLoader=createCleanPlaylistLoader(Hls.DefaultConfig.loader,updateTimeline);hls=new Hls({maxBufferLength:60,enableInterstitialPlayback:false,pLoader});hls.loadSource(source);hls.attachMedia(v);hls.on(Hls.Events.ERROR,(_,data)=>{if(!data.fatal)return;if(data.type===Hls.ErrorTypes.MEDIA_ERROR&&!recovered){recovered=true;hls.recoverMediaError();}else{failed();hls.destroy();}});}
    const hlsSource=/\.m3u8(?:$|[?#])/i.test(source);
    if(!hlsSource)v.src=source;
    else if(Hls.isSupported())startHls();
    else if(v.canPlayType('application/vnd.apple.mpegurl')){
      nativeAttempt=true;nativeTimer=setTimeout(()=>nativeController.abort(),12000);
      prepareNativePlaylist(source,nativeController.signal).then(prepared=>{
        if(!alive){prepared.dispose();return;}nativeRelease=prepared.dispose;updateTimeline(prepared.timeline);v.src=prepared.url;
      }).catch(()=>{if(alive){setFilterWarning('Trình duyệt không đọc được playlist để lọc. Đang dùng nguồn gốc.');v.src=source;}}).finally(()=>clearTimeout(nativeTimer));
    }else failed();
    const timeout=setTimeout(()=>{if(!ready)failed();},30000);
    return()=>{save(true);alive=false;clearTimeout(timeout);clearTimeout(nativeTimer);nativeController.abort();saveRef.current=()=>{};Object.entries(events).forEach(([name,fn])=>v.removeEventListener(name,fn));v.textTracks?.removeEventListener?.('addtrack',readTracks);document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',paused);v.pause();hls?.destroy();v.removeAttribute('src');v.load();nativeRelease();};
  },[movie.slug,server.id,episode.slug,source,mode,attempt]);
  useEffect(()=>{
    const key=e=>{if(e.altKey||e.ctrlKey||e.metaKey||document.querySelector('[data-episodes-dialog=true]')||e.target.closest('input,select,textarea,[contenteditable=true]'))return;const v=videoRef.current;if(!v)return;const k=e.key.toLowerCase();if([' ','k','j','l','arrowleft','arrowright','arrowup','arrowdown','m','f','escape'].includes(k))e.preventDefault();
      if(k===' '||k==='k')toggle();if(k==='j')seek(-10);if(k==='l')seek(10);if(k==='arrowleft')seek(-5);if(k==='arrowright')seek(5);if(k==='m')mute();if(k==='f')full();if(k==='escape'&&document.fullscreenElement)document.exitFullscreen?.();if(k==='arrowup'||k==='arrowdown'){v.volume=Math.max(0,Math.min(1,v.volume+(k==='arrowup'?.1:-.1)));showControls();}};
    const changed=()=>setFullscreen(!!document.fullscreenElement);
    document.addEventListener('keydown',key);document.addEventListener('fullscreenchange',changed);
    return()=>{document.removeEventListener('keydown',key);document.removeEventListener('fullscreenchange',changed);clearTimeout(idle.current);clearTimeout(pulseTimer.current);};
  },[]);
  const percentage=state.duration?state.time/state.duration:0,buffered=state.duration?state.buffered/state.duration:0;
  return <div ref={root} className={'video-player '+(!controls&&mode==='video'?'controls-hidden':'')} onPointerMove={showControls} onPointerDown={showControls} onFocusCapture={showControls} onDoubleClick={e=>{if(!e.target.closest('.player-ui'))full();}}>
    {mode==='video'?<video ref={videoRef} playsInline preload="metadata" poster={movie.thumb_url||movie.poster_url} aria-label={'Trình phát '+episode.name} onClick={toggle}/>:mode==='embed'?<iframe src={episode.link_embed} title={movie.name+' · '+episode.name} sandbox="allow-scripts allow-same-origin allow-presentation" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowFullScreen/>:mode==='youtube'?<Trailer url={movie.trailer_url} controls muted={false} onUnavailable={()=>setError('Trailer không khả dụng. Hãy chọn tập khác.')}/>:<div className="player-empty"><p>Chưa có nguồn phát.</p></div>}
    {loading&&mode==='video'&&!error&&<div className="buffering" role="status" aria-label="Đang tải video"><LoaderCircle size={46}/></div>}
    <AnimatePresence>{pulse&&<motion.div key={pulse.id} className="center-pulse" initial={{opacity:0,scale:reduced?1:.7}} animate={{opacity:1,scale:1}} exit={{opacity:0,scale:reduced?1:1.35}} transition={{duration:.25}}>{pulse.kind==='play'?<Play size={38} fill="currentColor"/>:pulse.kind==='pause'?<Pause size={38} fill="currentColor"/>:<span>{pulse.kind}s</span>}</motion.div>}</AnimatePresence>
    <div className={'player-ui '+(controls||!state.playing||mode!=='video'?'visible':'')}>
      <div className="player-top"><button className="player-icon" aria-label="Quay lại" onClick={()=>callbacks.current.onBack?.()}><ArrowLeft size={30}/></button><div><h1>{movie.name}</h1><span>{episode.name}</span></div>{onEpisodes&&<button className="player-icon episodes-toggle" aria-label="Chọn tập" onClick={onEpisodes}><List size={25}/></button>}</div>
      {mode==='video'&&<div className="player-bottom"><div className="seek-area" onPointerMove={e=>{const rect=e.currentTarget.getBoundingClientRect();setHoverTime(Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width)));}} onPointerLeave={()=>setHoverTime(null)}>
        <div className="seek-track"><i className="seek-buffered" style={{transform:'scaleX('+Math.min(1,buffered)+')'}}/><i className="seek-played" style={{transform:'scaleX('+Math.min(1,percentage)+')'}}/></div><input type="range" aria-label="Tiến độ" min="0" max={state.duration||1} step="0.1" value={Math.min(state.time,state.duration||1)} onChange={e=>{if(videoRef.current)videoRef.current.currentTime=Number(e.target.value);}}/>{hoverTime!=null&&<span className="seek-tooltip" style={{left:(hoverTime*100)+'%'}}>{formatTime(hoverTime*state.duration)}</span>}
      </div><div className="player-control-row"><button className="player-icon" aria-label={state.playing?'Tạm dừng':'Phát'} onClick={toggle}>{state.playing?<Pause fill="currentColor" size={27}/>:<Play fill="currentColor" size={27}/>}</button><button className="player-icon" aria-label="Lùi 10 giây" onClick={()=>seek(-10)}><RotateCcw size={25}/><small>10</small></button><button className="player-icon" aria-label="Tiến 10 giây" onClick={()=>seek(10)}><RotateCw size={25}/><small>10</small></button>
        <div className="volume-control"><button className="player-icon" aria-label={state.muted?'Bật âm':'Tắt âm'} onClick={mute}>{state.muted||state.volume===0?<VolumeX size={25}/>:<Volume2 size={25}/>}</button><input className="volume-slider" type="range" aria-label="Âm lượng" min="0" max="1" step=".05" value={state.muted?0:state.volume} onChange={e=>{const v=videoRef.current;v.volume=Number(e.target.value);v.muted=false;}}/></div>
        <span className="player-time">{formatTime(state.time)} <span>/ {formatTime(state.duration)}</span></span><span className="time-remaining">−{formatTime(Math.max(0,state.duration-state.time))}</span><label className="speed-control"><span className="sr-only">Tốc độ</span><select aria-label="Tốc độ" value={state.speed} onChange={e=>{videoRef.current.playbackRate=Number(e.target.value);}}>{[.5,.75,1,1.25,1.5,1.75,2].map(s=><option key={s} value={s}>{s}×</option>)}</select></label>
        {tracks.length>0&&<select aria-label="Phụ đề" value={subtitle} onChange={e=>{const index=Number(e.target.value);setSubtitle(index);Array.from(videoRef.current.textTracks).forEach((t,i)=>{t.mode=i===index?'showing':'disabled';});}}><option value="-1">Tắt phụ đề</option>{tracks.map(t=><option key={t.index} value={t.index}>{t.label}</option>)}</select>}
        {onNext&&<button className="player-icon" aria-label="Tập tiếp" onClick={()=>callbacks.current.onNext?.()}><ChevronRight size={28}/></button>}<button className="player-icon" aria-label={fullscreen?'Thoát toàn màn hình':'Toàn màn hình'} onClick={full}>{fullscreen?<Shrink size={25}/>:<Expand size={25}/>}</button>
      </div></div>}
    </div>
    {error&&<div className="player-error" role="alert"><p>{error}</p><div><button className="button primary" onClick={()=>{setError('');setLoading(true);setAttempt(n=>n+1);}}>Thử lại</button>{episode.link_embed&&mode!=='embed'&&<button className="button secondary" onClick={()=>{saveRef.current(true);setMode('embed');setError('');}}>Nguồn nhúng</button>}{youtubeId(movie.trailer_url)&&mode!=='youtube'&&<button className="button secondary" onClick={()=>{saveRef.current(true);setMode('youtube');setError('');}}>Xem trailer</button>}</div></div>}
    {mode!=='video'&&<div className="fallback-note">{mode==='youtube'?'Trailer · Chỉ lưu lần mở':'Nguồn nhúng · Chỉ lưu tập đã mở'}{mode==='embed'&&episode.link_embed&&<a href={episode.link_embed} target="_blank" rel="noopener noreferrer">Mở trình phát</a>}{source&&<button onClick={()=>setMode('video')}>Chuyển về video</button>}{episode.link_embed&&mode!=='embed'&&<button onClick={()=>setMode('embed')}>Nguồn nhúng</button>}</div>}
    {filterWarning&&!error&&<p className="filter-note" role="status">{filterWarning}</p>}
    {saveError&&<p className="save-note" role="status">{saveError}</p>}
  </div>;
}
