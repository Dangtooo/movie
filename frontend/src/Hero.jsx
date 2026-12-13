import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronLeft, ChevronRight, Info, Play, Clapperboard } from 'lucide-react';
import { playPath } from './playback';
import { HERO_INTERVAL } from './config';
import { useDetailModal } from './ModalContext';
import { Meta } from './components';
import { remote } from './liveCatalog';
import { artwork } from './spotlight';
import SpotlightTrailer from './SpotlightTrailer';

const sizes='(max-width: 720px) 100vw, 76vw';

// Decode the chosen composition off-screen. A slow HD response must not
// replace a fallback once the slide has already appeared.
function useReadySlide(target) {
  const [ready,setReady]=useState(null);
  const current=ready?.slug===target?.slug;
  useEffect(()=>{
    if(!target?.provider||current)return;
    let active=true,deadline,fallbackTimer;
    const fallback=[target.thumb_url,target.poster_url].filter(Boolean).map(url=>({url}));
    const commit=image=>{
      if(!active)return;
      active=false;
      clearTimeout(deadline);
      clearTimeout(fallbackTimer);
      setReady({...target,backdrops:image?[image]:[]});
    };
    async function decode(images){
      for(const image of images){
        if(!active)return;
        const loader=new Image();
        loader.fetchPriority='high';
        loader.sizes=sizes;
        if(image.srcset)loader.srcset=image.srcset;
        loader.src=image.url;
        try{await loader.decode();commit(image);return;}
        catch{ /* try the next available image */ }
      }
    }
    let fallbackStarted=false;
    const useFallback=()=>{
      if(!active||fallbackStarted)return;
      fallbackStarted=true;
      decode(fallback).then(()=>commit(null));
    };
    async function prepare(){
      let images=target.backdrops||[];
      if(!images.length&&target.provider==='kk'&&target.sourceSlug){
        try{
          const payload=await remote('kk','/v1/api/phim/'+encodeURIComponent(target.sourceSlug)+'/images');
          images=artwork(payload,target.sourceSlug);
        }catch{ /* use the provider artwork */ }
      }
      await decode(images);
      useFallback();
    }
    // Coalesce rapid clicks without holding the initial render for 300ms.
    const start=setTimeout(prepare,80);
    fallbackTimer=setTimeout(useFallback,1800);
    deadline=setTimeout(()=>commit(null),4000);
    return ()=>{active=false;clearTimeout(start);clearTimeout(fallbackTimer);clearTimeout(deadline);};
  },[target,current]);
  return target?.provider?ready:target;
}

export function HeroBackdrop({movie}) {
  const [failed,setFailed]=useState([]);
  const candidates=[...(movie.backdrops||[]), ...[movie.thumb_url,movie.poster_url,'/placeholder.svg'].filter(Boolean).map(url=>({url}))];
  const image=candidates.find(item=>!failed.includes(item.url))||{url:'/placeholder.svg'};
  return <img srcSet={image.srcset} sizes={sizes} src={image.url} alt="" fetchPriority="high" decoding="async" className={image.srcset?'hero-hd':''} onError={image.url==='/placeholder.svg'?undefined:()=>setFailed(previous=>[...previous,image.url])}/>;
}

export default function Hero({ movies }) {
  const [index,setIndex] = useState(0), [hovered,setHovered] = useState(false), [hidden,setHidden] = useState(document.hidden);
  const [visible,setVisible] = useState(true);
  const [trailer,setTrailer] = useState(false);
  const [generation,setGeneration] = useState(0);
  const root = useRef(null), bars = useRef(null), elapsed = useRef(0), inView = useRef(true), swipe = useRef(null);
  const reduced = useReducedMotion(), navigate = useNavigate(), modal = useDetailModal();
  // Autoplaying the billboard must never fetch the episode list.
  const target = movies[index % Math.max(1,movies.length)];
  const movie = useReadySlide(target);
  const paused = target?.slug!==movie?.slug || hovered || hidden || !visible || trailer || !!modal.selected;
  const jump = n => { elapsed.current = 0; setIndex((n + movies.length) % movies.length); setGeneration(g=>g+1); setTrailer(false); };
  const jumpRef = useRef(jump); jumpRef.current = jump;
  useEffect(() => { const visibility = () => setHidden(document.hidden); document.addEventListener('visibilitychange',visibility); return () => document.removeEventListener('visibilitychange',visibility); }, []);
  useEffect(() => {
    if (!root.current) return;
    const observer = new IntersectionObserver(entries => { inView.current = entries[0].isIntersecting; setVisible(inView.current); }, {threshold:.15}); observer.observe(root.current);
    const key = e => { if (!inView.current || trailer || modal.selected || e.target.closest('input,textarea,select,[contenteditable=true]')) return; if (['ArrowLeft','ArrowRight'].includes(e.key)) { e.preventDefault(); jumpRef.current(index + (e.key === 'ArrowRight' ? 1 : -1)); } };
    window.addEventListener('keydown',key); return () => { observer.disconnect(); window.removeEventListener('keydown',key); };
  }, [index, modal.selected,trailer,!!movie]);
  useEffect(() => {
    if (paused || reduced || movies.length < 2) return;
    let frame, last = performance.now();
    const tick = now => { elapsed.current += Math.min(100,now-last); last=now; if (elapsed.current >= HERO_INTERVAL) { jumpRef.current(index+1); return; } frame=requestAnimationFrame(tick); };
    frame=requestAnimationFrame(tick); return () => cancelAnimationFrame(frame);
  }, [index, generation, paused, reduced, movies.length]);
  // Keep high-resolution artwork visible. A low-bitrate autoplay trailer must not replace it.
  useEffect(()=>{if(!visible || modal.selected)setTrailer(false);},[visible,modal.selected]);
  if (!movie) return <div className="hero-billboard hero-placeholder" role="status" aria-label="Đang tải phim"/>;
  const endTrailer = () => setTrailer(false);
  const content = { hidden:{ opacity:0,y:reduced?0:24 }, visible:{ opacity:1,y:0 } };
  return <section ref={root} className="hero-billboard" aria-roledescription="trình chiếu" aria-label="Phim nổi bật" onTouchStart={e=>{swipe.current=e.touches[0].clientX;}} onTouchEnd={e=>{const delta=e.changedTouches[0].clientX-swipe.current; if(Math.abs(delta)>55) jump(index+(delta<0?1:-1));}}>
    <AnimatePresence initial={false}><motion.div key={movie.slug} className="hero-backdrop" initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0,transition:{delay:reduced?0:.35,duration:reduced?0:.1}}} transition={{duration:reduced?0:.45}}><HeroBackdrop movie={movie}/></motion.div></AnimatePresence>
    {trailer && <SpotlightTrailer movie={movie} close={endTrailer}/>}
    <div className="hero-gradient"/>
    <AnimatePresence mode="wait"><motion.div key={movie.slug} className="hero-content" initial="hidden" animate="visible" exit={{opacity:0,transition:{duration:.15}}} variants={{hidden:{},visible:{transition:{staggerChildren:reduced?0:.08}}}} onMouseEnter={()=>setHovered(true)} onMouseLeave={()=>setHovered(false)} onFocus={()=>setHovered(true)} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setHovered(false);}}>
      <motion.div className="spotlight-label" variants={content}>Cinevo đề cử</motion.div>
      <motion.h1 variants={content} transition={{duration:.6,ease:[.22,1,.36,1]}}>{movie.name}</motion.h1>
      {movie.origin_name&&movie.origin_name!==movie.name&&<motion.div className="spotlight-original" variants={content}>{movie.origin_name}</motion.div>}
      <motion.div variants={content} transition={{duration:.6}}><Meta movie={movie}/></motion.div>
      {movie.content && <motion.p className="hero-overview" variants={content} transition={{duration:.6}}>{movie.content}</motion.p>}
      <motion.div className="hero-actions" variants={content} transition={{duration:.6}}><button className="button primary" onClick={()=>navigate(playPath(movie.slug),{state:{autoplay:true}})}><Play size={24} fill="currentColor"/>Phát</button><button className="button translucent" aria-label="Xem trailer" onClick={()=>setTrailer(true)}><Clapperboard size={20}/>Trailer</button><button aria-label="Thông tin khác" className="button translucent spotlight-info" onClick={e=>modal.open(movie,e.currentTarget)}><Info size={22}/><span>Thông tin khác</span></button></motion.div>
    </motion.div></AnimatePresence>

    <div className="hero-pagination" ref={bars} aria-label="Chọn phim nổi bật">{movies.map((m,i)=><button key={m.slug} className={i===index?'active':''} aria-label={'Phim '+(i+1)+': '+m.name} aria-pressed={i===index} onClick={()=>jump(i)}>{i===index&&<i key={generation} className="hero-bar-fill" style={{animationPlayState:paused||reduced?'paused':'running',animationDuration:HERO_INTERVAL+'ms'}}/>}</button>)}</div>
    <div className="hero-slide-controls"><button aria-label="Phim trước" onClick={()=>jump(index-1)}><ChevronLeft size={18}/></button><button aria-label="Phim tiếp" onClick={()=>jump(index+1)}><ChevronRight size={18}/></button></div>
  </section>;
}
