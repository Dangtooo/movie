import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Play, X } from 'lucide-react';
import { useDetailModal } from './ModalContext';
import { useMovie } from './useMovie';
import { useApi } from './api';
import { LikeButton, ListButton, Meta, Poster, State, useNear } from './components';
import { youtubeId } from './media';
import Trailer from './Trailer';

function SimilarCard({ movie }) {
  const ref=useRef(null), near=useNear(ref,'100px'), resource=useMovie(movie.slug,near), modal=useDetailModal();
  const full=resource.data || movie;
  return <article ref={ref} className="similar-card"><button className="similar-trigger" aria-label={"Thông tin khác: "+full.name} onClick={e=>modal.open(full,e.currentTarget)}><Poster src={full.thumb_url || full.poster_url} alt={full.name}/><h3>{full.name}</h3></button><div className="similar-body"><Meta movie={full} genres={false}/><ListButton movie={full}/>{full.content && <p>{full.content}</p>}</div></article>;
}
function Contents({ selected }) {
  const resource=useMovie(selected.movie.slug), movie=resource.data || selected.movie, modal=useDetailModal(), navigate=useNavigate();
  const [trailer,setTrailer]=useState(false);
  const similar=useApi(movie.category?.[0] ? '/movies?category='+movie.category[0].slug : null);
  const go=()=>{setTrailer(false);modal.close();navigate('/watch/'+movie.slug,{state:{autoplay:true}});};
  return <><div className="modal-media"><Poster src={movie.thumb_url || movie.poster_url} alt="" eager/>{trailer && <Trailer url={movie.trailer_url} controls muted={false} onUnavailable={()=>setTrailer(false)}/>}<div className="modal-media-gradient"/><button className="round-button modal-close" aria-label="Đóng thông tin phim" onClick={modal.close}><X size={24}/></button><div className="modal-media-content"><h2 id="detail-modal-title">{movie.name}</h2><div className="modal-actions"><button className="button primary" onClick={go}><Play size={22} fill="currentColor"/>Phát</button><ListButton movie={movie}/><LikeButton movie={movie}/>{youtubeId(movie.trailer_url) && <button className="button translucent trailer-toggle" onClick={()=>setTrailer(!trailer)}>{trailer?'Đóng trailer':'Xem trailer'}</button>}</div></div></div>
    <div className="modal-body"><div className="detail-columns"><div><Meta movie={movie} genres={false}/>{resource.loading && !movie.content && <p className="muted" role="status">Đang tải thông tin…</p>}{resource.error && <State error={resource.error} retry={resource.retry}/>}<p className="detail-overview">{movie.content}</p></div><dl className="detail-facts">{movie.actor?.length>0 && <div><dt>Diễn viên:</dt><dd>{movie.actor.slice(0,4).join(', ')}</dd></div>}{movie.category?.length>0 && <div><dt>Thể loại:</dt><dd>{movie.category.map((g,i)=><span key={g.slug}><button onClick={()=>{modal.close();navigate('/the-loai/'+g.slug);}}>{g.name}</button>{i<movie.category.length-1?', ':''}</span>)}</dd></div>}{movie.director?.length>0 && <div><dt>Đạo diễn:</dt><dd>{movie.director.join(', ')}</dd></div>}</dl></div>
    {!!similar.data?.items.length && <section className="similar-section"><h3>Phim tương tự</h3><div className="similar-grid">{similar.data.items.filter(m=>m.slug!==movie.slug).slice(0,6).map(m=><SimilarCard movie={m} key={m.slug}/>)}</div></section>}</div>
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
  const width=Math.min(900,innerWidth-24),left=(innerWidth-width)/2,top=innerWidth<600?12:32;
  const rect=selected?.rect;
  const initial=rect&&!reduced?{x:rect.left-left,y:rect.top-top,scaleX:rect.width/width,scaleY:rect.height/(width*.5625+360),opacity:0}:{opacity:0,y:reduced?0:20};
  return createPortal(<AnimatePresence onExitComplete={unlock}>{selected && <motion.div className="modal-layer" key={selected.movie.slug} initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:reduced?.15:.3}} onClick={e=>{if(e.target===e.currentTarget)modal.close();}}>
    <motion.div ref={panel} role="dialog" aria-modal="true" aria-labelledby="detail-modal-title" className="detail-modal" style={{width,marginTop:top,transformOrigin:'top left'}} initial={initial} animate={{x:0,y:0,scaleX:1,scaleY:1,opacity:1}} exit={initial} transition={{duration:reduced?.15:.5,ease:[.22,1,.36,1]}}><Contents selected={selected}/></motion.div>
  </motion.div>}</AnimatePresence>,document.body);
}
