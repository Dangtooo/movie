import {useEffect,useRef,useState} from 'react';
import {X} from 'lucide-react';
import {useMovie} from './useMovie';
import {youtubeId} from './media';
import Trailer from './Trailer';

function Preview({url,name}){
  const [failed,setFailed]=useState(false);
  const id=youtubeId(url);
  if(!id)return <p>Phim này chưa có trailer từ nguồn.</p>;
  return <><div className="preview-screen"><Trailer url={url} controls muted={false} onUnavailable={()=>setFailed(true)}/></div>
    {failed&&<p>Trailer không phát? <a href={'https://www.youtube.com/watch?v='+id} target="_blank" rel="noreferrer">Xem {name} trên YouTube</a></p>}</>;
}
function FetchPreview({movie}){
  const {data,loading,error,waiting,retry}=useMovie(movie.slug);
  if(loading)return <p role="status">{waiting||'Đang tải trailer…'}</p>;
  if(error)return <p>{error} <button onClick={retry}>Thử lại</button></p>;
  return <Preview url={data?.trailer_url} name={movie.name}/>;
}
export default function SpotlightTrailer({movie,close}){
  const ref=useRef(null);
  useEffect(()=>{
    const el=ref.current,prev=document.body.style.overflow;
    if(el.showModal)el.showModal();else el.open=true;
    document.body.style.overflow='hidden';
    return ()=>{el.close?.();document.body.style.overflow=prev;};
  },[]);
  return <dialog className="hero-trailer" ref={ref} aria-label={'Trailer: '+movie.name} onCancel={close} onClick={e=>{if(e.target===ref.current)close();}}>
    <div><header><strong>{movie.name}</strong><button className="round-button" aria-label="Dừng trailer" onClick={close}><X size={20}/></button></header>
    {youtubeId(movie.trailer_url)?<Preview url={movie.trailer_url} name={movie.name}/>:<FetchPreview movie={movie}/>}</div>
  </dialog>;
}
