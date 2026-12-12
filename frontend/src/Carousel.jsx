import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { MovieCard, State, useNear } from './components';
import { useLive } from './useLive';

export function Carousel({ title, items, href, ranked = false, explanation }) {
  const track = useRef(null), reduced = useReducedMotion();
  const [view, setView] = useState({ page:0, pages:1, start:true, end:false });
  const [hovered, setHovered] = useState(null);
  useEffect(() => {
    const el = track.current; if (!el) return;
    let frame = 0;
    const update = () => { frame = 0; const max = el.scrollWidth - el.clientWidth; const next={ page:Math.round(el.scrollLeft / Math.max(1, el.clientWidth)), pages:Math.max(1, Math.ceil(el.scrollWidth / Math.max(1,el.clientWidth))), start:el.scrollLeft < 3, end:el.scrollLeft >= max - 3 }; setView(old=>old.page===next.page&&old.pages===next.pages&&old.start===next.start&&old.end===next.end?old:next); };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const observer = new ResizeObserver(schedule); observer.observe(el);
    el.addEventListener('scroll',schedule,{passive:true}); schedule();
    return () => { observer.disconnect(); el.removeEventListener('scroll',schedule); cancelAnimationFrame(frame); };
  }, [items.length]);
  if (!items.length) return null;
  const scroll = page => track.current?.scrollTo({ left:page * track.current.clientWidth, behavior:reduced ? 'instant' : 'smooth' });
  return <motion.section className={'content-row ' + (ranked ? 'ranked-row ' : '') + (hovered != null ? 'row-elevated' : '')} initial={{ opacity:0, y:reduced ? 0 : 30 }} whileInView={{ opacity:1,y:0 }} viewport={{ once:true, margin:'80px' }} transition={{ duration:reduced ? .15 : .6 }} aria-label={title}>
    <div className="row-heading"><h2 title={explanation}>{title}</h2>{href && <Link className="row-all" to={href}>Xem tất cả <ChevronRight size={15}/></Link>}<div className="row-pages" aria-label="Trang trong hàng">{Array.from({length:view.pages},(_,i) => <button key={i} className={view.page === i ? 'active' : ''} aria-label={'Trang ' + (i+1) + ' của ' + title} aria-current={view.page === i ? 'true' : undefined} onClick={() => scroll(i)}/>)}</div></div>
    <div className="carousel-viewport"><div className="carousel-track" ref={track}>
      {items.map((movie,i) => <motion.div className="carousel-cell" key={movie.slug} style={{zIndex:hovered===i?30:1}} animate={{ x:reduced || hovered == null || hovered === i ? 0 : (i < hovered ? -1 : 1) * (Math.abs(i-hovered) === 1 ? 38 : 16) }} initial={{ opacity:0 }} whileInView={{ opacity:1 }} viewport={{ once:true }} transition={{ x:{duration:.3,ease:[.22,1,.36,1]}, opacity:{duration:.4,delay:reduced ? 0 : Math.min(i,8)*.04} }}><MovieCard movie={movie} index={i} rank={ranked ? movie.rank || i+1 : null} onHover={setHovered}/></motion.div>)}
    </div>{!view.start && <button className="carousel-arrow prev" aria-label={'Cuộn trái: ' + title} onClick={() => scroll(Math.max(0,view.page-1))}><ChevronLeft size={36}/></button>}{!view.end && <button className="carousel-arrow next" aria-label={'Cuộn phải: ' + title} onClick={() => scroll(view.page+1)}><ChevronRight size={36}/></button>}</div>
  </motion.section>;
}
export function GenreRow({ genre, items }) {
  const ref = useRef(null), near = useNear(ref, '700px');
  const resource = useLive(items===undefined&&near ? '/movies?category=' + genre.slug : null);
  if(items!==undefined)return items.length?<Carousel title={genre.name} items={items} href={'/the-loai/'+genre.slug}/>:null;
  return <div ref={ref} className="genre-slot">{resource.data ? <Carousel title={genre.name} items={resource.data.items} href={'/the-loai/' + genre.slug}/> : near && resource.error ? <div className="row-loading"><h2>{genre.name}</h2><State error={resource.error} retry={resource.retry}/></div> : <div className="row-loading"><h2>{genre.name}</h2><State loading/></div>}</div>;
}
