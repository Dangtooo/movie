import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronLeft, ChevronRight, Info, Play, Volume2, VolumeX, X } from 'lucide-react';
import { HERO_INTERVAL } from './config';
import { useApi } from './api';
import { useDetailModal } from './ModalContext';
import { Meta } from './components';
import { youtubeId } from './media';
import Trailer from './Trailer';

// Keep only public image metadata, not episode URLs, across rotations.
const backdrops=new Map();
export function HeroBackdrop({ movie, reduced }) {
  const saved=backdrops.get(movie.slug);
  const cached=saved?.until>Date.now()?saved.data:null;
  const artwork=useApi(cached?null:'/movies/'+encodeURIComponent(movie.slug)+'/images');
  useEffect(()=>{
    if(!artwork.data?.backdrops?.length)return;
    if(backdrops.size>=24)backdrops.delete(backdrops.keys().next().value);
    backdrops.set(movie.slug,{data:artwork.data,until:Date.now()+15*60000});
  },[movie.slug,artwork.data]);
  const [failed,setFailed]=useState([]);
  const candidates=[...((cached||artwork.data)?.backdrops||[]), ...[movie.thumb_url,movie.poster_url,'/placeholder.svg'].filter(Boolean).map(url=>({url}))];
  const image=candidates.find(item=>!failed.includes(item.url))||{url:'/placeholder.svg'};
  return <img src={image.url} srcSet={image.srcset} sizes="(max-aspect-ratio: 7/5) 144vh, 108vw" alt="" fetchPriority="high" decoding="async" className={!reduced?'ken-burns':''} onError={image.url==='/placeholder.svg'?undefined:()=>setFailed(previous=>[...previous,image.url])}/>;
}

export default function Hero({ movies }) {
  const [index,setIndex] = useState(0), [hovered,setHovered] = useState(false), [hidden,setHidden] = useState(document.hidden);
  const [visible,setVisible] = useState(true);
  const [trailer,setTrailer] = useState(false), [playing,setPlaying] = useState(false), [muted,setMuted] = useState(true);
  const [generation,setGeneration] = useState(0);
  const root = useRef(null), bars = useRef(null), elapsed = useRef(0), inView = useRef(true), swipe = useRef(null);
  const reduced = useReducedMotion(), navigate = useNavigate(), modal = useDetailModal();
  // Autoplaying the billboard must never fetch the episode list.
  const movie = movies[index % Math.max(1,movies.length)];
  const paused = hovered || hidden || !visible || trailer || playing || !!modal.selected;
  const jump = n => { elapsed.current = 0; setIndex((n + movies.length) % movies.length); setGeneration(g=>g+1); setTrailer(false); setPlaying(false); };
  const jumpRef = useRef(jump); jumpRef.current = jump;
  useEffect(() => { const visibility = () => setHidden(document.hidden); document.addEventListener('visibilitychange',visibility); return () => document.removeEventListener('visibilitychange',visibility); }, []);
  useEffect(() => {
    if (!root.current) return;
    const observer = new IntersectionObserver(entries => { inView.current = entries[0].isIntersecting; setVisible(inView.current); }, {threshold:.15}); observer.observe(root.current);
    const key = e => { if (!inView.current || modal.selected || e.target.closest('input,textarea,select,[contenteditable=true]')) return; if (['ArrowLeft','ArrowRight'].includes(e.key)) { e.preventDefault(); jumpRef.current(index + (e.key === 'ArrowRight' ? 1 : -1)); } };
    window.addEventListener('keydown',key); return () => { observer.disconnect(); window.removeEventListener('keydown',key); };
  }, [index, modal.selected]);
  useEffect(() => {
    if (paused || reduced || movies.length < 2) return;
    let frame, last = performance.now();
    const tick = now => { elapsed.current += Math.min(100,now-last); last=now; if (elapsed.current >= HERO_INTERVAL) { jumpRef.current(index+1); return; } frame=requestAnimationFrame(tick); };
    frame=requestAnimationFrame(tick); return () => cancelAnimationFrame(frame);
  }, [index, generation, paused, reduced, movies.length]);
  // Keep high-resolution artwork visible. A low-bitrate autoplay trailer must not replace it.
  useEffect(()=>{if(hidden || !visible || modal.selected){setPlaying(false);setTrailer(false);}},[hidden,visible,modal.selected]);
  if (!movie) return <div className="hero-billboard hero-placeholder" role="status" aria-label="Đang tải phim"/>;
  const endTrailer = () => { setTrailer(false); setPlaying(false); };
  const content = { hidden:{ opacity:0,y:reduced?0:24 }, visible:{ opacity:1,y:0 } };
  return <section ref={root} className="hero-billboard" aria-roledescription="trình chiếu" aria-label="Phim nổi bật" onTouchStart={e=>{swipe.current=e.touches[0].clientX;}} onTouchEnd={e=>{const delta=e.changedTouches[0].clientX-swipe.current; if(Math.abs(delta)>55) jump(index+(delta<0?1:-1));}}>
    <AnimatePresence initial={false}><motion.div key={movie.slug + generation} className="hero-backdrop" initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:reduced?.15:.8}}><HeroBackdrop movie={movie} reduced={reduced}/></motion.div></AnimatePresence>
    {trailer && visible && !hidden && !modal.selected && <div className="hero-trailer"><Trailer key={movie.slug+generation} url={movie.trailer_url} muted={muted} onPlaying={()=>setPlaying(true)} onEnded={endTrailer} onUnavailable={endTrailer}/></div>}
    <div className="hero-gradient"/>
    <AnimatePresence mode="wait"><motion.div key={movie.slug + generation} className="hero-content" initial="hidden" animate="visible" exit={{opacity:0,transition:{duration:.15}}} variants={{hidden:{},visible:{transition:{staggerChildren:reduced?0:.08}}}} onMouseEnter={()=>setHovered(true)} onMouseLeave={()=>setHovered(false)} onFocus={()=>setHovered(true)} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setHovered(false);}}>
      <motion.h1 variants={content} transition={{duration:.6,ease:[.22,1,.36,1]}}>{movie.name}</motion.h1>
      <motion.div variants={content} transition={{duration:.6}}><Meta movie={movie}/></motion.div>
      {movie.content && <motion.p className="hero-overview" variants={content} transition={{duration:.6}}>{movie.content}</motion.p>}
      <motion.div className="hero-actions" variants={content} transition={{duration:.6}}><button className="button primary" onClick={()=>navigate('/watch/'+movie.slug,{state:{autoplay:true}})}><Play size={24} fill="currentColor"/>Phát</button><button className="button translucent" onClick={e=>modal.open(movie,e.currentTarget)}><Info size={24}/>Thông tin khác</button></motion.div>
    </motion.div></AnimatePresence>
    <div className="hero-side-controls">{youtubeId(movie.trailer_url) && <button className="round-button" aria-label={trailer?'Dừng trailer':'Xem trailer'} onClick={()=>trailer?endTrailer():setTrailer(true)}>{trailer?<X size={22}/>:<Play size={20}/>}</button>}{trailer && <button className="round-button" disabled={!playing} aria-label={muted?'Bật âm trailer':'Tắt âm trailer'} onClick={()=>setMuted(!muted)}>{muted?<VolumeX size={22}/>:<Volume2 size={22}/>}</button>}{movie.age_rating && <span className="hero-age">{movie.age_rating}</span>}</div>
    <div className="hero-pagination" ref={bars} aria-label="Chọn phim nổi bật">{movies.map((m,i)=><button key={m.slug} className={i===index?'active':''} aria-label={'Phim '+(i+1)+': '+m.name} aria-pressed={i===index} onClick={()=>jump(i)}>{i===index&&<i key={generation} className="hero-bar-fill" style={{animationPlayState:paused||reduced?'paused':'running',animationDuration:HERO_INTERVAL+'ms'}}/>}</button>)}</div>
    <div className="hero-slide-controls"><button aria-label="Phim trước" onClick={()=>jump(index-1)}><ChevronLeft size={18}/></button><button aria-label="Phim tiếp" onClick={()=>jump(index+1)}><ChevronRight size={18}/></button></div>
  </section>;
}
