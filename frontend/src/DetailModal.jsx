import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Play, X } from 'lucide-react';
import { useDetailModal } from './ModalContext';
import { useMovie } from './useMovie';
import { useLive } from './useLive';import { LikeButton, ListButton, Meta, Poster, State } from './components';
import { youtubeId } from './media';
import Trailer from './Trailer';
import { playPath } from './playback';

function SimilarCard({ movie }) {
  const modal=useDetailModal(),full=movie;
  return <article className="similar-card"><button className="similar-trigger" aria-label={"Thông tin khác: "+full.name} onClick={e=>modal.open(full,e.currentTarget)}><Poster src={full.poster_url || full.thumb_url} className="portrait-poster" alt={full.name}/><h3>{full.name}</h3></button><div className="similar-body"><Meta movie={full} genres={false}/><ListButton movie={full}/>{full.content && <p>{full.content}</p>}</div></article>;
}
function Contents({ selected }) {
  const resource=useMovie(selected.movie.slug), movie=resource.data || selected.movie, modal=useDetailModal(), navigate=useNavigate();
  const [trailer,setTrailer]=useState(false),[trailerFailed,setTrailerFailed]=useState(false),[trailerAttempt,setTrailerAttempt]=useState(0);
  const trailerPanel=useRef(null),reduced=useReducedMotion();
  const similar=useLive(movie.category?.[0] ? '/movies?category='+movie.category[0].slug : null);
  useEffect(()=>{
    if(!trailer)return;
    const frame=requestAnimationFrame(()=>trailerPanel.current?.scrollIntoView?.({behavior:reduced?'auto':'smooth',block:'nearest'}));
    return()=>cancelAnimationFrame(frame);
  },[trailer,reduced]);
  const go=()=>{setTrailer(false);modal.close();navigate(playPath(movie.slug),{state:{autoplay:true}});};
  const browseGenre=slug=>{modal.close();navigate('/the-loai/'+slug);};
  return <>
    <header className="modal-summary">
      <button className="round-button modal-close" aria-label="Đóng thông tin phim" onClick={modal.close}><X size={24}/></button>
      <div className="modal-poster"><Poster src={movie.poster_url || movie.thumb_url} className="portrait-poster" alt={'Áp phích '+movie.name} eager/></div>
      <div className="modal-heading">
        <p className="detail-eyebrow">Thông tin phim</p>
        <h2 id="detail-modal-title">{movie.name}</h2>
        {movie.origin_name && movie.origin_name!==movie.name && <p className="detail-original">{movie.origin_name}</p>}
        <div className="detail-meta"><Meta movie={movie} genres={false}/>{movie.lang && <span className="detail-language">{movie.lang}</span>}</div>
        {!!movie.category?.length && <div className="detail-genres">{movie.category.map(g=><button key={g.slug} onClick={()=>browseGenre(g.slug)}>{g.name}</button>)}</div>}
      </div>
      <div className="modal-description">
        <div className="modal-actions">
          <button className="button primary" onClick={go}><Play size={20} fill="currentColor"/>Xem phim</button>
          <ListButton movie={movie}/><LikeButton movie={movie}/>
          {youtubeId(movie.trailer_url) && <button className="button secondary trailer-toggle" aria-expanded={trailer} aria-controls="detail-trailer" onClick={()=>{setTrailerFailed(false);setTrailer(!trailer);}}>{trailer?'Ẩn trailer':'Xem trailer'}</button>}
        </div>
        <section className="detail-story" aria-label="Nội dung phim">
          <h3>Nội dung phim</h3>
          {resource.loading && !resource.waiting && !movie.content && <p className="muted" role="status">Đang tải thông tin…</p>}
          {(resource.error || resource.waiting) && <State {...resource}/>}
          <p className="detail-overview">{movie.content || (!resource.loading && !resource.error ? (movie.infoReady===false?'Thông tin phim đang được cập nhật. Bạn vẫn có thể bấm Xem phim.':'Nguồn chưa có mô tả cho phim này.') : '')}</p>
        </section>
        <dl className="detail-facts">
          {!!movie.country?.length && <div><dt>Quốc gia</dt><dd>{movie.country.map(c=>c.name).join(', ')}</dd></div>}
          {!!movie.episode_current && <div><dt>Tình trạng</dt><dd>{movie.episode_current}</dd></div>}
          {!!movie.director?.length && <div><dt>Đạo diễn</dt><dd>{movie.director.join(', ')}</dd></div>}
          {!!movie.actor?.length && <div><dt>Diễn viên</dt><dd>{movie.actor.slice(0,6).join(', ')}</dd></div>}
        </dl>
      </div>
    </header>
    <div className="modal-body">
      {trailer && <section className="modal-trailer" id="detail-trailer" ref={trailerPanel} aria-label={'Trailer '+movie.name}>
        <div className="modal-section-heading"><h3>Trailer</h3><button className="round-button" aria-label="Đóng khung trailer" onClick={()=>setTrailer(false)}><X size={18}/></button></div>
        <div className="modal-trailer-player">{trailerFailed?
          <div className="trailer-unavailable" role="alert"><p>Trailer hiện không phát được.</p><div><button className="button secondary" onClick={()=>{setTrailerFailed(false);setTrailerAttempt(n=>n+1);}}>Thử lại trailer</button><a className="button secondary" href={'https://www.youtube.com/watch?v='+youtubeId(movie.trailer_url)} target="_blank" rel="noopener noreferrer">Mở trên YouTube</a></div></div>:
          <Trailer key={trailerAttempt} url={movie.trailer_url} controls muted={false} onUnavailable={()=>setTrailerFailed(true)}/>}</div>
      </section>}
      {!!similar.data?.items.length && <section className="similar-section"><h3>Phim tương tự</h3><div className="similar-grid">{similar.data.items.filter(m=>m.slug!==movie.slug).slice(0,6).map(m=><SimilarCard movie={m} key={m.slug}/>)}</div></section>}
    </div>
  </>;
}
export default function DetailModal() {
  const modal=useDetailModal(), panel=useRef(null), lock=useRef(null), reduced=useReducedMotion();
  const selected=modal.selected;
  const unlock=()=>{if(modal.selected)return;if(lock.current){Object.assign(document.body.style,lock.current);lock.current=null;} modal.restoreFocus();};
  useEffect(()=>{
    if(!selected)return;
    if(!lock.current){lock.current={overflow:document.body.style.overflow,paddingRight:document.body.style.paddingRight}; const width=innerWidth-document.documentElement.clientWidth; document.body.style.overflow='hidden'; if(width)document.body.style.paddingRight=width+'px';}
    const focus=requestAnimationFrame(()=>panel.current?.querySelector('.modal-close')?.focus());
    const key=e=>{if(e.key==='Escape'){e.preventDefault();modal.close();} if(e.key==='Tab'){const controls=[...panel.current.querySelectorAll('a[href],button:not(:disabled),input,select,[tabindex="0"]')].filter(el=>el.getClientRects().length);const first=controls[0],last=controls.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}};
    document.addEventListener('keydown',key,true);return()=>{cancelAnimationFrame(focus);document.removeEventListener('keydown',key,true);};
  },[selected]);
  useEffect(()=>()=>{if(lock.current)Object.assign(document.body.style,lock.current);},[]);
  const width=Math.min(1040,innerWidth-24),left=(innerWidth-width)/2,top=innerWidth<600?12:32;
  const rect=selected?.rect;
  const initial=rect&&!reduced?{x:rect.left-left,y:rect.top-top,scaleX:rect.width/width,scaleY:rect.height/Math.max(560,width*.65),opacity:0}:{opacity:0,y:reduced?0:20};
  return createPortal(<AnimatePresence onExitComplete={unlock}>{selected && <motion.div className="modal-layer" key={selected.movie.slug} initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:reduced?.15:.3}} onClick={e=>{if(e.target===e.currentTarget)modal.close();}}>
    <motion.div ref={panel} role="dialog" aria-modal="true" aria-labelledby="detail-modal-title" className="detail-modal" style={{width,marginTop:top,transformOrigin:'top left'}} initial={initial} animate={{x:0,y:0,scaleX:1,scaleY:1,opacity:1}} exit={initial} transition={{duration:reduced?.15:.5,ease:[.22,1,.36,1]}}><Contents selected={selected}/></motion.div>
  </motion.div>}</AnimatePresence>,document.body);
}
