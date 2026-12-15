import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams, useLocation } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Play, X } from 'lucide-react';
import { useMovie } from '../useMovie';
import { useApi } from '../api';
import { EpisodeSelector, State } from '../components';
import { equivalentEpisode, resumeTarget, playable, watchUrl } from '../playback';
import { readStore, recordOpen } from '../storage';
const BingePlayer=lazy(()=>import('../BingePlayer'));
const Player=lazy(()=>import('../Player'));
export default function Watch(){
  const {slug}=useParams(),[params,setParams]=useSearchParams(),navigate=useNavigate(),location=useLocation(),reduced=useReducedMotion();
  const resource=useMovie(slug,true,{fresh:true}),library=useApi('/library/'+encodeURIComponent(slug));
  const [drawer,setDrawer]=useState(false),[ended,setEnded]=useState('');
  const dialog=useRef(null),opened=useRef('');
  const movie=resource.data;
  const local=Object.values(readStore('progress',{})).filter(m=>m.slug===slug).map(m=>m.progress);
  const progressRows=[...local,...(library.data?.progress||[])].sort((a,b)=>(b.event_version||0)-(a.event_version||0));
  const target=movie&&resumeTarget(movie,progressRows);
  const requested=params.get('episode')||params.get('tap');
  const server=movie?.episodes?.find(s=>s.id===params.get('server'))||(!params.get('server')?target?.server:null);
  const episode=server?.server_data.find(e=>e.slug===requested)||(!requested?target?.ep:null);
  const custom={id:'custom',server_name:'Nguồn phim',server_data:[],custom:true};
  const selectedServer=server||(!movie?.episodes?.some(s=>s.server_data.some(playable))?custom:null);
  const selectedEpisode=episode||(selectedServer?.custom?{slug:'full',name:'Phim'}:null);
  const original=!!(selectedEpisode?.link_m3u8||selectedEpisode?.link_embed);
  const useBinge=!!selectedEpisode?.binge&&(!original||params.get('source')!=='original');
  const ActivePlayer=useBinge?BingePlayer:Player;
  function switchSource(){
    const nextParams=new URLSearchParams(params);
    nextParams.set('server',selectedServer.id);nextParams.set('episode',selectedEpisode.slug);
    nextParams.delete('room');
    if(useBinge)nextParams.set('source','original');else nextParams.delete('source');
    setDrawer(false);setEnded('');setParams(nextParams,{replace:true,state:{autoplay:true}});
  }
  const key=selectedServer?.id+'/'+selectedEpisode?.slug;
  const progress=progressRows.find(p=>p.server===selectedServer?.id&&p.episode_slug===selectedEpisode?.slug);
  const eps=server?.server_data.filter(playable)||[],index=eps.findIndex(e=>e.slug===episode?.slug),next=eps[index+1];
  useEffect(()=>{if(movie&&opened.current!==slug){recordOpen(movie);opened.current=slug;}},[movie,slug]);
  useEffect(()=>setDrawer(false),[params.toString()]);
  useEffect(()=>{
    if(!drawer)return;const focus=document.activeElement;dialog.current?.showModal();
    return()=>{dialog.current?.close();focus?.isConnected&&focus.focus();};
  },[drawer]);
  function changeServer(s){const match=episode?equivalentEpisode(s,episode):s.server_data.find(playable);if(match)navigate(watchUrl(slug,s.id,match.slug),{replace:true});setDrawer(false);}
  const back=()=>{if(window.history.state?.idx>0)navigate(-1);else navigate('/trang-chu');};
  if(!movie)return <div className="watch-loading"><button className="button secondary" onClick={back}>Quay lại</button><State {...resource}/></div>;
  return <div className="watch-page">{!selectedServer||!selectedEpisode?<div className="watch-loading"><p>Tập hoặc server không còn khả dụng.</p><button className="button primary" onClick={()=>setDrawer(true)}>Chọn tập</button><button className="button secondary" onClick={back}>Quay lại</button></div>:library.loading&&!local.length?<div className="watch-loading" role="status">Đang khôi phục tiến độ…</div>:<Suspense fallback={<div className="watch-loading" role="status">Đang tải trình phát…</div>}><ActivePlayer key={key} onOriginal={original?switchSource:undefined} movie={movie} server={selectedServer} episode={selectedEpisode} progress={progress} autoPlay={!!location.state?.autoplay} onBack={back} onRefreshSource={resource.retry} onEpisodes={()=>setDrawer(true)} onEnded={()=>setEnded(key)} onNext={next?()=>navigate(watchUrl(slug,server.id,next.slug),{replace:true}):undefined}/></Suspense>}
    <AnimatePresence>{ended===key&&next&&<motion.div className="next-episode-toast" initial={{opacity:0,y:20}} animate={{opacity:1,y:0}} exit={{opacity:0}}><button className="button primary" onClick={()=>navigate(watchUrl(slug,server.id,next.slug),{replace:true})}><Play size={18} fill="currentColor"/>Phát tiếp: {next.name}</button></motion.div>}</AnimatePresence>
    <dialog ref={dialog} data-episodes-dialog={drawer?'true':undefined} className="episodes-dialog" aria-label="Chọn tập" onCancel={e=>{e.preventDefault();setDrawer(false);}} onClick={e=>{if(e.target===e.currentTarget)setDrawer(false);}}><div className="episodes-dialog-panel"><div className="dialog-heading"><h2>Chọn tập</h2><button className="round-button" aria-label="Đóng danh sách tập" onClick={()=>setDrawer(false)}><X size={22}/></button></div>{selectedEpisode?.binge&&original&&<button className="button secondary" onClick={switchSource}>{useBinge?'Phát bằng nguồn gốc':'Phát bằng Binge'}</button>}<EpisodeSelector movie={movie} serverId={server?.id||target?.server?.id||movie.episodes?.[0]?.id} episodeSlug={episode?.slug} onServer={changeServer} onEpisode={()=>setDrawer(false)}/></div></dialog>
  </div>;
}
