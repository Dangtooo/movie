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
import { isAppleTouch, isHlsSource, hlsBufferConfig, nativeFullscreen, toggleFullscreen, playerDiagnostic, playerDiagnostics, clearPlayerDiagnostics } from './videoPlatform';

import WatchParty from './WatchParty';
import { personalCard } from './liveCatalog';
export default function Player({ tv=false, movie, serverLabel, server, episode, progress, onEnded, onBack, onEpisodes, onNext, onRefreshSource, autoPlay = false }) {
  const root=useRef(null),videoRef=useRef(null),saveRef=useRef(()=>{}),idle=useRef(null),pulseTimer=useRef(null),callbacks=useRef({onEnded,onBack,onNext});
  const recovery=useRef(null),restartRef=useRef(()=>{}),fullscreenRef=useRef(false),recoveryCount=useRef({key:'',count:0});
  callbacks.current={onEnded,onBack,onNext};
  const partyTimeline=useRef([]);
  const [following,setFollowing]=useState(false);
  const source=safeSource(VIDEO_SOURCE_RESOLVER(movie,episode));
  const initial=source?'video':episode.link_embed?'embed':youtubeId(movie.trailer_url)?'youtube':'none';
  const [mode,setMode]=useState(initial),[attempt,setAttempt]=useState(0),[error,setError]=useState(''),[loading,setLoading]=useState(true),[saveError,setSaveError]=useState('');
  const [state,setState]=useState({playing:false,time:0,duration:0,buffered:0,volume:1,muted:false,speed:1});
  const [controls,setControls]=useState(true),[fullscreen,setFullscreen]=useState(false),[pulse,setPulse]=useState(null),[hoverTime,setHoverTime]=useState(null),[tracks,setTracks]=useState([]),[subtitle,setSubtitle]=useState(-1);
  const [originalScope,setOriginalScope]=useState('');
  const playbackIdentity=movie.slug+'/'+server.id+'/'+episode.slug;
  const original=originalScope===playbackIdentity;
  const reduced=useReducedMotion();
  const [filterWarning,setFilterWarning]=useState('');
  function showControls(){setControls(true);clearTimeout(idle.current);idle.current=setTimeout(()=>{const v=videoRef.current;if(v&&!v.paused&&(tv?document.activeElement?.hasAttribute('data-tv-toggle'):!root.current?.querySelector(':focus-visible'))&&!root.current?.querySelector('input:focus,select:focus'))setControls(false);},3000);}
  function flash(kind){clearTimeout(pulseTimer.current);setPulse({kind,id:performance.now()});pulseTimer.current=setTimeout(()=>setPulse(null),500);}
  function toggle(){if(following)return;const v=videoRef.current;if(!v)return;if(v.paused){v.play().catch(()=>setError('Không phát được video. Hãy thử lại.'));flash('play');}else{v.pause();flash('pause');}showControls();}
  function seek(delta){if(following)return;const v=videoRef.current;if(!v||!Number.isFinite(v.duration))return;v.currentTime=Math.max(0,Math.min(v.duration,v.currentTime+delta));flash((delta>0?'+':'−')+Math.abs(delta));showControls();}
  function mute(){const v=videoRef.current;if(v)v.muted=!v.muted;showControls();}
  function full(){const v=videoRef.current;if(fullscreenRef.current&&!document.fullscreenElement&&v?.webkitExitFullscreen){try{v.webkitExitFullscreen();}catch{}showControls();return;}toggleFullscreen(root.current,v).catch(()=>setError('Trình duyệt không cho phép toàn màn hình. Hãy bấm lại sau khi video phát.'));showControls();}
  useEffect(()=>{
    let alive=true,ready=false,hls,nativeAttempt=false,lastLocal=0,lastRemote=0;
    const v=videoRef.current,owner=getStorageScope(),sessionVersion=getSessionVersion();
    let timeline=[],nativeTimer,nativeRelease=()=>{},engine='',watchdog,lastAdvance=Date.now(),lastTime=0;
    partyTimeline.current=timeline;
    const identity=movie.slug+'/'+server.id+'/'+episode.slug,apple=isAppleTouch();
    if(recoveryCount.current.key!==identity){recoveryCount.current={key:identity,count:0};clearPlayerDiagnostics();}
    const saved=recovery.current?.key===identity?recovery.current:null;
    const snapshot=()=>({key:identity,position:ready?cleanToSource(v.currentTime||0,timeline):(saved?.position??progress?.position??0),playing:ready?!v.paused:(saved?.playing??autoPlay),
      volume:v.volume,muted:v.muted,speed:v.playbackRate,engine});
    const restart=(automatic=false)=>{
      if(!alive)return;
      if(automatic&&recoveryCount.current.count>=1)return false;
      recoveryCount.current.count++;
      recovery.current={...snapshot(),forceHls:engine==='native'&&Hls.isSupported()};
      playerDiagnostic(automatic?'auto-recovery':'manual-recovery',v,engine);
      setAttempt(n=>n+1);return true;
    };
    restartRef.current=()=>restart(false);
    const nativeController=new AbortController();setFilterWarning('');
    const updateTimeline=result=>{
      if(!alive)return;timeline=result.ranges;partyTimeline.current=timeline;
      setFilterWarning(result.reason?'Nguồn này chưa hỗ trợ tạo bản lọc an toàn. Đang giữ nguyên nội dung.':'');
    };
    const body={server:server.id,episode_slug:episode.slug,episode_name:episode.name};
    const makeBody=()=>({...body,event_version:eventVersion(progress?.event_version||0)});
    const send=(payload)=>{if(server.custom)return;const data={...payload,movie:personalCard(movie)};api('/progress/'+movie.slug,{method:'POST',keepalive:true,sessionVersion,body:JSON.stringify(data)}).then(()=>{if(alive)setSaveError('');}).catch(()=>{if(alive)setSaveError('Tiến độ đã lưu trên thiết bị. Chưa đồng bộ được.');});};
    const opened=makeBody();saveLocalProgress(movie,opened,owner);send(opened);
    const save=(remote=false)=>{if(!v||!ready||!Number.isFinite(v.currentTime))return;const payload={...makeBody(),position:cleanToSource(v.currentTime,timeline),duration:Number.isFinite(v.duration)?cleanToSource(v.duration,timeline):0};saveLocalProgress(movie,payload,owner);if(remote)send(payload);};
    saveRef.current=save;
    setLoading(mode==='video');setError('');
    if(mode!=='video')return()=>{alive=false;saveRef.current=()=>{};};
    const read=()=>{if(!alive)return;const buffered=v.buffered.length?v.buffered.end(v.buffered.length-1):0;setState({playing:!v.paused,time:v.currentTime||0,duration:Number.isFinite(v.duration)?v.duration:0,buffered,volume:v.volume,muted:v.muted,speed:v.playbackRate});};
    const metadata=()=>{
      // WebKit may fire loadedmetadata again on fullscreen/presentation changes.
      // Never seek back to the initial resume point on those later notifications.
      if(!ready){
        const position=sourceToClean(saved?.position??(progress?.completed?0:progress?.position||0),timeline);
        if(position>0&&Number.isFinite(v.duration)&&position<v.duration-1)v.currentTime=position;
        if(saved){v.volume=saved.volume;v.muted=saved.muted;v.playbackRate=saved.speed;}
        ready=true;lastAdvance=Date.now();lastTime=v.currentTime;
        if(saved?.playing||(!saved&&autoPlay))v.play().catch(()=>setControls(true));
      }
      setLoading(false);setError('');read();playerDiagnostic('metadata',v,engine);
    };
    const tick=()=>{read();const now=Date.now();if(Math.abs(v.currentTime-lastTime)>.1){lastTime=v.currentTime;lastAdvance=now;}if(now-lastLocal>=5000){lastLocal=now;const remote=now-lastRemote>=15000;if(remote)lastRemote=now;save(remote);}};
    const paused=()=>{read();save(true);setControls(true);};
    const ended=()=>{read();save(true);setControls(true);callbacks.current.onEnded?.();};
    const waiting=()=>setLoading(true),canPlay=()=>setLoading(false);
    const failed=()=>{playerDiagnostic('media-error',v,engine);if(ready&&restart(true))return;
      if(nativeAttempt&&Hls.isSupported()&&restart(true))return;
      setLoading(false);setError('Nguồn video không phát được. Thử lại hoặc chọn nguồn khác.');};
    const hide=()=>{if(document.hidden)save(true);};
    const readTracks=()=>setTracks(Array.from(v.textTracks||[]).map((t,i)=>({index:i,label:t.label||t.language||'Phụ đề '+(i+1)})));
    const events={loadedmetadata:metadata,timeupdate:tick,seeked:tick,pause:paused,ended,waiting,canplay:canPlay,error:failed,play:()=>{read();showControls();},volumechange:read,ratechange:read,progress:read,loadeddata:readTracks};
    Object.entries(events).forEach(([name,fn])=>v.addEventListener(name,fn));
    v.textTracks?.addEventListener?.('addtrack',readTracks);
    document.addEventListener('visibilitychange',hide);window.addEventListener('pagehide',paused);
    function startHls(){engine='mse';v.disableRemotePlayback=apple;const pLoader=createCleanPlaylistLoader(Hls.DefaultConfig.loader,updateTimeline);hls=new Hls({...hlsBufferConfig(apple),enableInterstitialPlayback:false,pLoader});hls.loadSource(source);hls.attachMedia(v);hls.on(Hls.Events.ERROR,(_,data)=>{if(!data.fatal)return;if(data.type===Hls.ErrorTypes.MEDIA_ERROR&&restart(true)){hls.destroy();return;}failed();hls.destroy();});}
    const hlsSource=isHlsSource(source,episode);
    if(!hlsSource){engine='file';v.disableRemotePlayback=false;v.src=source;}
    else if(original&&v.canPlayType('application/vnd.apple.mpegurl')){engine='native';v.disableRemotePlayback=false;v.src=source;setFilterWarning('Đang phát nguồn gốc theo lựa chọn của bạn; chế độ này chưa lọc quảng cáo.');}
    else if(v.canPlayType('application/vnd.apple.mpegurl')&&(apple&&!saved?.forceHls||!Hls.isSupported())){
      engine='native';v.disableRemotePlayback=false;nativeAttempt=true;nativeTimer=setTimeout(()=>nativeController.abort(),12000);
      prepareNativePlaylist(source,nativeController.signal).then(prepared=>{
        if(!alive){prepared.dispose();return;}nativeRelease=prepared.dispose;updateTimeline(prepared.timeline);v.src=prepared.url;
      }).catch(()=>{if(alive){nativeAttempt=false;playerDiagnostic('native-playlist-error',v,engine);if(Hls.isSupported())startHls();else{setLoading(false);setError('Không chuẩn bị được playlist sạch. Hãy làm mới nguồn hoặc chủ động chọn nguồn gốc.');}}}).finally(()=>clearTimeout(nativeTimer));
    }else if(Hls.isSupported())startHls();else failed();
    playerDiagnostic('attach',v,engine);
    // Recover a genuine stalled decoder once, not periodically or across a normal pause.
    watchdog=setInterval(()=>{
      if(!alive||!ready||document.hidden||v.paused||v.ended){lastAdvance=Date.now();return;}
      if(v.seeking){lastAdvance=Date.now();return;}
      if(Math.abs(v.currentTime-lastTime)>.1){lastTime=v.currentTime;lastAdvance=Date.now();return;}
      if(v.readyState<3&&Date.now()-lastAdvance>20000){
        if(!restart(true)){setLoading(false);setError('Video bị gián đoạn. Thử lại để khôi phục tại vị trí đang xem.');}
        lastAdvance=Date.now();
      }
    },5000);
    const timeout=setTimeout(()=>{if(!ready)failed();},30000);
    return()=>{save(true);alive=false;clearInterval(watchdog);clearTimeout(timeout);clearTimeout(nativeTimer);nativeController.abort();saveRef.current=()=>{};restartRef.current=()=>{};Object.entries(events).forEach(([name,fn])=>v.removeEventListener(name,fn));v.textTracks?.removeEventListener?.('addtrack',readTracks);document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',paused);v.pause();hls?.destroy();v.removeAttribute('src');v.load();nativeRelease();};
  },[movie.slug,server.id,episode.slug,source,mode,attempt,original]);
  useEffect(()=>{
    const key=e=>{if(tv||e.altKey||e.ctrlKey||e.metaKey||document.querySelector('[data-episodes-dialog=true]')||e.target.closest('input,select,textarea,[contenteditable=true]'))return;const v=videoRef.current;if(!v)return;const k=e.key.toLowerCase();if([' ','k','j','l','arrowleft','arrowright','arrowup','arrowdown','m','f','escape'].includes(k))e.preventDefault();
      if(k===' '||k==='k')toggle();if(k==='j')seek(-10);if(k==='l')seek(10);if(k==='arrowleft')seek(-5);if(k==='arrowright')seek(5);if(k==='m')mute();if(k==='f')full();if(k==='escape'&&document.fullscreenElement)document.exitFullscreen?.();if(k==='arrowup'||k==='arrowdown'){v.volume=Math.max(0,Math.min(1,v.volume+(k==='arrowup'?.1:-.1)));showControls();}};
    const v=videoRef.current;
    fullscreenRef.current=!!document.fullscreenElement||nativeFullscreen(v);setFullscreen(fullscreenRef.current);
    const changed=()=>{fullscreenRef.current=!!document.fullscreenElement||nativeFullscreen(v);setFullscreen(fullscreenRef.current);showControls();playerDiagnostic('fullscreen',v,'presentation');};
    const began=()=>{fullscreenRef.current=true;setFullscreen(true);playerDiagnostic('fullscreen-begin',v,'webkit');};
    const ended=()=>{fullscreenRef.current=false;setFullscreen(false);showControls();playerDiagnostic('fullscreen-end',v,'webkit');};
    document.addEventListener('keydown',key);document.addEventListener('fullscreenchange',changed);
    v?.addEventListener('webkitbeginfullscreen',began);v?.addEventListener('webkitendfullscreen',ended);v?.addEventListener('webkitpresentationmodechanged',changed);
    window.__cinevoPlayerDiagnostics=playerDiagnostics;
    return()=>{document.removeEventListener('keydown',key);document.removeEventListener('fullscreenchange',changed);v?.removeEventListener('webkitbeginfullscreen',began);v?.removeEventListener('webkitendfullscreen',ended);v?.removeEventListener('webkitpresentationmodechanged',changed);delete window.__cinevoPlayerDiagnostics;clearTimeout(idle.current);clearTimeout(pulseTimer.current);};
  },[mode,following]);
  const percentage=state.duration?state.time/state.duration:0,buffered=state.duration?state.buffered/state.duration:0;
  return <div ref={root} className={'video-player '+(!controls&&mode==='video'?'controls-hidden':'')} onPointerMove={showControls} onPointerDown={showControls} onFocusCapture={showControls} onDoubleClick={e=>{if(!e.target.closest('.player-ui'))full();}}>
    {mode==='video'?<video ref={videoRef} playsInline preload="metadata" poster={movie.thumb_url||movie.poster_url} aria-label={'Trình phát '+episode.name} onClick={toggle}/>:mode==='embed'?<iframe src={episode.link_embed} title={movie.name+' · '+episode.name} sandbox="allow-scripts allow-same-origin allow-presentation" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowFullScreen/>:mode==='youtube'?<Trailer url={movie.trailer_url} controls muted={false} onUnavailable={()=>setError('Trailer không khả dụng. Hãy chọn tập khác.')}/>:<div className="player-empty"><p>Nguồn hiện chưa có tập phát được.</p>{onRefreshSource&&<button className="button secondary" onClick={onRefreshSource}>Làm mới nguồn</button>}</div>}
    {loading&&mode==='video'&&!error&&<div className="buffering" role="status" aria-label="Đang tải video"><LoaderCircle size={46}/></div>}
    <AnimatePresence>{pulse&&<motion.div key={pulse.id} className="center-pulse" initial={{opacity:0,scale:reduced?1:.7}} animate={{opacity:1,scale:1}} exit={{opacity:0,scale:reduced?1:1.35}} transition={{duration:.25}}>{pulse.kind==='play'?<Play size={38} fill="currentColor"/>:pulse.kind==='pause'?<Pause size={38} fill="currentColor"/>:<span>{pulse.kind}s</span>}</motion.div>}</AnimatePresence>
    <div className={'player-ui '+(controls||!state.playing||mode!=='video'?'visible':'')}>
      <div className="player-top"><button className="player-icon" aria-label="Quay lại" onClick={()=>callbacks.current.onBack?.()}><ArrowLeft size={30}/></button><div><h1>{movie.name}</h1><span>{serverLabel&&serverLabel+' · '}{episode.name}</span></div>{!(mode==='embed'&&movie.provider==='nc')&&<WatchParty videoRef={videoRef} timeline={partyTimeline} movie={movie} server={server} episode={episode} available={mode==='video'&&!server.custom} onFollowing={setFollowing}/>}{onEpisodes&&<button className="server-toggle" aria-label="Server và tập" onClick={onEpisodes}><List size={20}/><b>Server và tập</b></button>}</div>
      {mode==='video'&&<div className="player-bottom"><div className="seek-area" onPointerMove={e=>{const rect=e.currentTarget.getBoundingClientRect();setHoverTime(Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width)));}} onPointerLeave={()=>setHoverTime(null)}>
        <div className="seek-track"><i className="seek-buffered" style={{transform:'scaleX('+Math.min(1,buffered)+')'}}/><i className="seek-played" style={{transform:'scaleX('+Math.min(1,percentage)+')'}}/></div><input type="range" disabled={following} aria-label="Tiến độ" min="0" max={state.duration||1} step="0.1" value={Math.min(state.time,state.duration||1)} onChange={e=>{if(videoRef.current)videoRef.current.currentTime=Number(e.target.value);}}/>{hoverTime!=null&&<span className="seek-tooltip" style={{left:(hoverTime*100)+'%'}}>{formatTime(hoverTime*state.duration)}</span>}
      </div><div className="player-control-row"><button className="player-icon" data-tv-toggle={tv?true:undefined} disabled={following} aria-label={state.playing?'Tạm dừng':'Phát'} onClick={toggle}>{state.playing?<Pause fill="currentColor" size={27}/>:<Play fill="currentColor" size={27}/>}</button><button className="player-icon" disabled={following} aria-label="Lùi 10 giây" onClick={()=>seek(-10)}><RotateCcw size={25}/><small>10</small></button><button className="player-icon" disabled={following} aria-label="Tiến 10 giây" onClick={()=>seek(10)}><RotateCw size={25}/><small>10</small></button>
        <div className="volume-control"><button className="player-icon" aria-label={state.muted?'Bật âm':'Tắt âm'} onClick={mute}>{state.muted||state.volume===0?<VolumeX size={25}/>:<Volume2 size={25}/>}</button><input className="volume-slider" type="range" aria-label="Âm lượng" min="0" max="1" step=".05" value={state.muted?0:state.volume} onChange={e=>{const v=videoRef.current;v.volume=Number(e.target.value);v.muted=false;}}/></div>
        <span className="player-time">{formatTime(state.time)} <span>/ {formatTime(state.duration)}</span></span><span className="time-remaining">−{formatTime(Math.max(0,state.duration-state.time))}</span><label className="speed-control"><span className="sr-only">Tốc độ</span><select disabled={following} aria-label="Tốc độ" value={state.speed} onChange={e=>{videoRef.current.playbackRate=Number(e.target.value);}}>{[.5,.75,1,1.25,1.5,1.75,2].map(s=><option key={s} value={s}>{s}×</option>)}</select></label>
        {tracks.length>0&&<select aria-label="Phụ đề" value={subtitle} onChange={e=>{const index=Number(e.target.value);setSubtitle(index);Array.from(videoRef.current.textTracks).forEach((t,i)=>{t.mode=i===index?'showing':'disabled';});}}><option value="-1">Tắt phụ đề</option>{tracks.map(t=><option key={t.index} value={t.index}>{t.label}</option>)}</select>}
        {onNext&&<button className="player-icon" aria-label="Tập tiếp" onClick={()=>callbacks.current.onNext?.()}><ChevronRight size={28}/></button>}<button className="player-icon" aria-label={fullscreen?'Thoát toàn màn hình':'Toàn màn hình'} onClick={full}>{fullscreen?<Shrink size={25}/>:<Expand size={25}/>}</button>
      </div></div>}
    </div>
    {error&&<div className="player-error" role="alert"><p>{error}</p><div><button className="button primary" onClick={()=>{setError('');setLoading(true);restartRef.current();}}>Thử lại</button>{onRefreshSource&&<button className="button secondary" onClick={()=>{saveRef.current(true);onRefreshSource();}}>Làm mới nguồn</button>}{isAppleTouch()&&!original&&isHlsSource(source,episode)&&<button className="button secondary" onClick={()=>{restartRef.current();setOriginalScope(playbackIdentity);}}>Phát nguồn gốc (chưa lọc quảng cáo)</button>}{episode.link_embed&&mode!=='embed'&&<button className="button secondary" onClick={()=>{saveRef.current(true);setMode('embed');setError('');}}>Nguồn nhúng</button>}{youtubeId(movie.trailer_url)&&mode!=='youtube'&&<button className="button secondary" onClick={()=>{saveRef.current(true);setMode('youtube');setError('');}}>Xem trailer</button>}</div></div>}
    {mode!=='video'&&!(mode==='embed'&&movie.provider==='nc')&&<div className={'fallback-note '+(mode==='embed'?'embed-note':'')}>
      <div>{mode==='youtube'?'Trailer · Chỉ lưu lần mở':'Nguồn nhúng · Chỉ lưu tập đã mở'}{mode==='embed'&&episode.link_embed&&<a href={episode.link_embed} target="_blank" rel="noopener noreferrer">Mở trình phát</a>}{source&&<button onClick={()=>setMode('video')}>Chuyển về video</button>}{episode.link_embed&&mode!=='embed'&&<button onClick={()=>setMode('embed')}>Nguồn nhúng</button>}</div>
      {mode==='embed'&&<details className="embed-help"><summary>Khung phát trống hoặc không xem được?</summary>
        <p>{source?'Đang dùng trình phát nhúng của nguồn.':'Nguồn này chỉ cung cấp trình phát nhúng, không có link video trực tiếp.'} Nếu khung trắng/đen hoặc báo từ chối, máy chủ video có thể đang chặn phát hoặc không cho nhúng. Có thông tin phim không có nghĩa nguồn video luôn phát được.</p>
        <div>{onRefreshSource&&<button onClick={onRefreshSource}>Làm mới nguồn</button>}{onEpisodes&&<button onClick={onEpisodes}>Đổi server / tập</button>}</div>
      </details>}
    </div>}
    {filterWarning&&!error&&<p className="filter-note" role="status">{filterWarning}</p>}
    {saveError&&<p className="save-note" role="status">{saveError}</p>}
  </div>;
}
