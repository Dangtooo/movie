import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, ChevronDown, Play, Plus, ThumbsUp } from 'lucide-react';
import { useFavorites } from './FavoritesContext';
import { useDetailModal } from './ModalContext';
import { useMovie } from './useMovie';
import { watchUrl } from './playback';
import Trailer from './Trailer';
import { youtubeId } from './media';

export function useNear(ref, margin = '600px') {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    if (!window.IntersectionObserver) { setNear(true); return; }
    const observer = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { setNear(true); observer.disconnect(); } }, { rootMargin:margin });
    observer.observe(el); return () => observer.disconnect();
  }, [near, ref, margin]);
  return near;
}
export function Poster({ src, alt, className = '', eager = false, ...props }) {
  const ref = useRef(null), near = useNear(ref, '500px');
  const [loaded, setLoaded] = useState(false), [failed, setFailed] = useState(false);
  useEffect(() => { setLoaded(false); setFailed(false); }, [src]);
  return <div ref={ref} className={'image-wrap ' + (loaded ? 'is-loaded ' : '') + className}>
    {!loaded && <div className="image-shimmer" aria-hidden="true"/>}<img src={eager || near ? failed || !src ? '/placeholder.svg' : src : undefined} alt={alt} loading={eager ? 'eager' : 'lazy'} decoding="async" onLoad={() => setLoaded(true)} onError={() => { if (!failed) setFailed(true); else setLoaded(true); }} {...props}/>
  </div>;
}
export function State({ loading, error, retry, empty = 'Không có phim', count = 6 }) {
  if (loading) return <div className="skeleton-grid" role="status" data-loading aria-label="Đang tải">{Array.from({ length:count }, (_,i) => <div className="image-shimmer skeleton-card" key={i}/>)}</div>;
  if (error) return <div className="state" role="alert"><p>{error}</p>{retry && <button className="button secondary" onClick={retry}>Thử lại</button>}</div>;
  return <p className="empty-state">{empty}</p>;
}
export function ListButton({ movie, label = false }) {
  const favorites = useFavorites(), reduced = useReducedMotion();
  const saved = favorites.items.some(m => m.slug === movie.slug);
  return <button className="round-button list-button" aria-label={(saved ? 'Xóa khỏi ' : 'Thêm vào ') + 'Danh sách của tôi: ' + movie.name} aria-pressed={saved} onClick={() => favorites.toggle(movie)}>
    <AnimatePresence mode="wait" initial={false}><motion.span key={saved ? 'saved' : 'add'} initial={{ opacity:0, rotate:reduced ? 0 : -90, scale:reduced ? 1 : .5 }} animate={{ opacity:1, rotate:0, scale:1 }} exit={{ opacity:0, rotate:reduced ? 0 : 90, scale:reduced ? 1 : .5 }} transition={{ duration:reduced ? .1 : .25 }}>{saved ? <Check size={20}/> : <Plus size={20}/>}</motion.span></AnimatePresence>{label && <span>Danh sách của tôi</span>}
  </button>;
}
export function LikeButton({ movie }) {
  const favorites = useFavorites(), liked = !!favorites.likes[movie.slug];
  return <button className="round-button" aria-label={(liked ? 'Bỏ thích: ' : 'Thích: ') + movie.name} aria-pressed={liked} onClick={() => favorites.like(movie)}><ThumbsUp size={18} fill={liked ? 'currentColor' : 'none'}/></button>;
}
export function Meta({ movie, genres = true }) {
  return <div className="metadata">{movie.rating > 0 && <span className="rating">{movie.rating_source} {movie.rating.toFixed(1)}</span>}{movie.year && <span>{movie.year}</span>}{movie.age_rating && <span className="age-badge">{movie.age_rating}</span>}{movie.time && <span>{movie.time}</span>}{movie.quality && <span className="quality-badge">{movie.quality}</span>}{genres && movie.category?.slice(0,3).map(g => <span key={g.slug}>{g.name}</span>)}</div>;
}
export function MovieCard({ movie, index = 0, rank, compact = false, onHover }) {
  const card = useRef(null), timers = useRef([]), modal = useDetailModal(), navigate = useNavigate(), reduced = useReducedMotion();
  const [preview, setPreview] = useState(false), [video, setVideo] = useState(false), [origin, setOrigin] = useState('center');
  const detail = useMovie(movie.slug, preview);
  const full = detail.data || movie;
  const clear = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  const stop = () => { clear(); setPreview(false); setVideo(false); onHover?.(null); };
  useEffect(() => () => clear(), []);
  function start() {
    if (compact || !matchMedia('(hover: hover) and (pointer: fine)').matches || modal.selected) return;
    clear(); const box = card.current.getBoundingClientRect();
    setOrigin(box.left < 120 ? 'left' : box.right > innerWidth - 120 ? 'right' : 'center');
    timers.current.push(setTimeout(() => { setPreview(true); onHover?.(index); }, 400));
    timers.current.push(setTimeout(() => { if (!reduced) setVideo(true); }, 1200));
  }
  function open() { stop(); modal.open(full, card.current); }
  function play() { stop(); navigate(movie.progress ? watchUrl(movie.slug, movie.progress.server, movie.progress.episode_slug) : '/watch/' + encodeURIComponent(movie.slug),{state:{autoplay:true}}); }
  return <motion.article ref={card} className={'movie-card ' + (rank ? 'rank-card ' : '') + (preview ? 'preview-active ' : '')} style={{ transformOrigin:origin + ' center', zIndex:preview ? 12 : 1 }}
    animate={{ scale:preview && !reduced ? 1.35 : 1 }} transition={{ duration:reduced ? .15 : .3, ease:[.22,1,.36,1] }} onMouseEnter={start} onMouseLeave={stop} onFocus={e => { if (e.target === card.current.querySelector('.card-trigger')) start(); }} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) stop(); }}>
    {rank && <span className="rank-number" aria-label={'Hạng ' + rank}>{rank}</span>}
    <button className="card-trigger" onClick={open} aria-label={'Thông tin khác: ' + movie.name}>
      <Poster src={rank ? movie.poster_url : movie.thumb_url || movie.poster_url} alt={movie.name}/><span className="card-title">{movie.name}</span>
      {movie.progress?.duration > 0 && <span className="red-progress"><i style={{ width:Math.min(100, movie.progress.position / movie.progress.duration * 100) + '%' }}/></span>}
    </button>
    {preview && video && youtubeId(full.trailer_url) && <div className="card-trailer" aria-hidden="true"><Trailer url={full.trailer_url} onUnavailable={() => setVideo(false)}/></div>}
    <AnimatePresence>{preview && <motion.div className="preview-panel" initial={{ opacity:0, y:-8 }} animate={{ opacity:1, y:0 }} exit={{ opacity:0, y:-8 }} transition={{ duration:.3 }}>
      <div className="preview-actions"><button className="round-button play-round" aria-label={'Phát ' + movie.name} onClick={play}><Play size={19} fill="currentColor"/></button><ListButton movie={full}/><LikeButton movie={full}/><button className="round-button more-button" aria-label={'Thông tin khác: ' + movie.name} onClick={open}><ChevronDown size={20}/></button></div>
      <Meta movie={full} genres={false}/><div className="preview-genres">{full.category?.slice(0,3).map(g => <span key={g.slug}>{g.name}</span>)}</div>
    </motion.div>}</AnimatePresence>
  </motion.article>;
}
export function MovieGrid({ items, compact = false }) {
  const reduced = useReducedMotion(), root = useRef(null);
  const [hovered,setHovered] = useState(null), [columns,setColumns] = useState(6);
  const hover = index => { if(index!=null && root.current)setColumns(Number(getComputedStyle(root.current).getPropertyValue('--columns'))||6);setHovered(index); };
  return <motion.div ref={root} className="movie-grid" initial="hidden" animate="visible" variants={{ hidden:{}, visible:{ transition:{ staggerChildren:reduced ? 0 : .04, delayChildren:.05 } } }}>{items.map((movie,i) => {
    const offset = reduced || hovered==null || i===hovered || Math.floor(i/columns)!==Math.floor(hovered/columns) ? 0 : (i<hovered?-1:1)*(Math.abs(i-hovered)===1?38:16);
    return <motion.div className="grid-cell" style={{zIndex:hovered===i?30:1}} key={movie.slug} variants={{ hidden:{ opacity:0, y:reduced ? 0 : 18 }, visible:{ opacity:1, y:0 } }} transition={{ duration:.4 }}><div className="grid-neighbor" style={{transform:'translateX('+offset+'px)'}}><MovieCard movie={movie} index={i} compact={compact} onHover={hover}/></div></motion.div>;
  })}</motion.div>;
}
export function EpisodeSelector({ movie, serverId, episodeSlug, onServer, onEpisode }) {
  const server = movie.episodes?.find(s => s.id === serverId);
  return <section className="episode-panel" aria-label="Chọn tập"><div className="server-list">{movie.episodes?.map(s => <button key={s.id} className={s.id === serverId ? 'selected' : ''} onClick={() => onServer(s)} aria-pressed={s.id === serverId}>{s.server_name}</button>)}</div><div className="episodes">{server?.server_data.map((ep,i) => ep.link_m3u8 || ep.link_embed ? <Link key={ep.slug + i} to={watchUrl(movie.slug, server.id, ep.slug)} replace state={{autoplay:true}} onClick={onEpisode} aria-current={episodeSlug === ep.slug ? 'true' : undefined}>{ep.name}</Link> : <span className="unavailable" key={ep.slug + i}>{ep.name}</span>)}</div>{!server?.server_data.length && <p className="empty-state">Chưa có tập để phát</p>}</section>;
}
