import './compat';
import {lazy,Suspense,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {HashRouter,Routes,Route,NavLink,useLocation,useNavigate,useParams} from 'react-router-dom';
import {Home,Search,Film,Tv,Clapperboard,Bookmark,LogOut,Play,Info,Plus,Check,ArrowLeft,ArrowRight,Heart} from 'lucide-react';
import {AuthProvider,useAuth} from '../AuthContext';
import {FavoritesProvider,useFavorites} from '../FavoritesContext';
import AuthForm from '../landing/AuthForm';
import {useLive} from '../useLive';
import {useMovie} from '../useMovie';
import {useApi} from '../api';
import {playPath,playable,watchUrl} from '../playback';
import {rememberRoute,routeQuery} from '../liveCatalog';
import {installRemote} from './remote';
import '../styles.css';
import '../landing/landing.css';
import './tv.css';

const Watch=lazy(()=>import('../pages/Watch'));
const menu=[['/trang-chu','Trang chủ',Home],['/tim','Tìm kiếm',Search],['/phim-le','Phim lẻ',Film],['/phim-bo','Phim bộ',Tv],['/hoat-hinh','Hoạt hình',Clapperboard],['/list','Thư viện',Bookmark]];
const logo=<div className="tv-logo">CINEVO</div>;
function Message({resource,empty}){
  return <div className="tv-message" data-loading={resource.loading||undefined} role="status">{resource.error||(resource.loading?'Đang tải…':empty)}
    {resource.error&&<button onClick={resource.retry||resource.refresh}>Thử lại</button>}</div>;
}
function Navigation(){
  const auth=useAuth(),navigate=useNavigate(),location=useLocation();
  const [confirm,setConfirm]=useState(false),[error,setError]=useState('');
  async function logout(){try{await auth.logout();navigate('/trang-chu',{replace:true});}catch(e){setError(e.message);}}
  return <nav className="tv-nav">{logo}<div className="tv-links">{menu.map(([path,name,Icon])=><NavLink key={path} to={location.pathname==='/'&&path==='/trang-chu'?'/':path}><Icon/>{name}</NavLink>)}</div>
    <button className="tv-logout" onBlur={()=>setConfirm(false)} onClick={()=>confirm?logout():setConfirm(true)}><LogOut/><span>{confirm?'Đăng xuất?':auth.user.name}</span></button>{error&&<small>{error}</small>}</nav>;
}
function Metadata({movie:m}){
  return <div className="tv-meta">{m.rating>0&&<strong>★ {m.rating.toFixed(1)}</strong>}{[m.year,m.quality,m.time,m.category?.[0]?.name,m.lang].filter(Boolean).slice(0,4).map((x,i)=><span key={i}>{x}</span>)}</div>;
}
function openMovie(navigate,m,play=false){
  rememberRoute(m);
  const qs=new URLSearchParams(routeQuery(m.slug)).toString();
  navigate(play?playPath(m.slug):'/phim/'+m.slug+(qs?'?'+qs:''),{state:{autoplay:play}});
}
function Hero({movie:m,detail=false}){
  const navigate=useNavigate(),fav=useFavorites();
  const saved=fav.items.some(x=>x.slug===m.slug),liked=fav.likes[m.slug];
  const canPlay=!detail||m.episodes?.some(s=>s.server_data.some(playable));
  return <section className={'tv-hero'+(detail?' detail':'')}>
    <img className="tv-art" src={m.thumb_url||m.poster_url||'/placeholder.svg'} alt="" referrerPolicy="no-referrer"/>
    <div className="tv-copy">
      <div className="tv-kicker">{detail?m.episode_current||'Thông tin phim':'Lựa chọn nổi bật'}</div>
      <h1>{m.name}</h1>{m.origin_name&&m.origin_name!==m.name&&<div className="tv-original">{m.origin_name}</div>}
      <Metadata movie={m}/>{detail&&m.content&&<p>{m.content}</p>}
      <div className="tv-actions">{canPlay&&<button className="tv-primary" data-tv-start data-tv-id="play" onClick={()=>openMovie(navigate,m,true)}><Play fill="currentColor"/>Xem ngay</button>}
        {!detail?<button data-tv-id="detail" onClick={()=>openMovie(navigate,m)}><Info/>Chi tiết</button>:<>
          <button data-tv-start={!canPlay||undefined} data-tv-id="save" onClick={()=>fav.toggle(m)}>{saved?<Check/>:<Plus/>}{saved?'Đã lưu':'Lưu phim'}</button>
          <button aria-label="Yêu thích" aria-pressed={!!liked} onClick={()=>fav.like(m)}><Heart fill={liked?'#ff3147':'none'}/></button></>}
      </div>{fav.syncError&&<small>{fav.syncError}</small>}
    </div>
  </section>;
}
function Cards({title,items=[],grid=false,history=false}){
  const navigate=useNavigate();
  if(!items.length)return null;
  return <section className="tv-section">{title&&<h2>{title}</h2>}
    <div className={grid?'tv-grid':'tv-rail'}>{items.map(m=>{
      const p=m.progress;
      return <button key={m.slug} className="tv-card" data-tv-id={(title||'grid')+m.slug} onClick={()=>openMovie(navigate,m,history)}>
        <div className="tv-poster"><img alt="" loading="lazy" referrerPolicy="no-referrer" src={m.poster_url||'/placeholder.svg'} onError={e=>{if(!e.currentTarget.src.endsWith('/placeholder.svg'))e.currentTarget.src='/placeholder.svg';}}/>
          {p?.duration>0&&<progress max={p.duration} value={p.position||0}/>}
        </div><b>{m.name}</b><small>{[m.year,p?.episode_name||m.episode_current].filter(Boolean).join(' · ')}</small></button>;
    })}</div></section>;
}
function Start(){
  const home=useLive('/recommendations'),history=useApi('/continue'),data=home.data;
  if(!data?.recent?.length&&!data?.hero?.length)return <Message resource={home} empty="Chưa có phim"/>;
  return <><Hero movie={data.hero?.[0]||data.recent[0]}/>
    {history.loading&&<span hidden data-tv-history-loading/>}
    <Cards title="Tiếp tục xem" items={history.data?.items} history/>
    <Cards title="Mới cập nhật" items={data.recent}/><Cards title="Phim nổi bật" items={data.featured}/>
    <Cards title="Phim bộ" items={data.new_series}/><Cards title="Phim lẻ" items={data.new_movies}/></>;
}
function Listing({path,title}){
  const location=useLocation(),navigate=useNavigate(),q=new URLSearchParams(location.search);
  const page=Number(q.get('page'))||1,keyword=q.get('keyword')||'',search=path==='/tim';
  const result=useLive(search&&!keyword?null:'/movies?'+new URLSearchParams(search?{keyword,page}:{type:path.slice(1),page}));
  const items=result.data?.items||[],total=result.data?.pagination.totalPages||0;
  function go(n,term=keyword){navigate(path+'?'+new URLSearchParams({page:n,keyword:term}));}
  return <div className="tv-page"><h1>{title}</h1>
    {search&&<form className="tv-actions" onSubmit={e=>{e.preventDefault();const term=e.currentTarget.elements.keyword.value.trim();if(term)go(1,term);}}>
      <input data-tv-start name="keyword" aria-label="Tên phim" placeholder="Nhập tên phim…" defaultValue={keyword} maxLength={200}/><button className="tv-primary"><Search/>Tìm</button></form>}
    {(!search||keyword)&&(!items.length?<Message resource={result} empty="Không tìm thấy phim."/>:<Cards items={items} grid/>)}
    {(page>1||page<total)&&<div className="tv-actions">{page>1&&<button onClick={()=>go(page-1)}><ArrowLeft/>Trang trước</button>}<span>Trang {page}</span>{page<total&&<button onClick={()=>go(page+1)}>Trang sau<ArrowRight/></button>}</div>}
  </div>;
}
function Library(){
  const fav=useFavorites(),history=useApi('/continue');
  return <div className="tv-page"><h1>Thư viện</h1><Cards title="Tiếp tục xem" items={history.data?.items} history/>
    <Cards title="Đã lưu" items={fav.items} grid/><Cards title="Đã thích" items={Object.values(fav.likedItems)} grid/>
    {!fav.items.length&&!Object.keys(fav.likedItems).length&&!history.data?.items?.length&&<Message resource={history} empty="Thư viện của bạn đang trống."/>}</div>;
}
function Detail(){
  const {slug}=useParams(),result=useMovie(slug),navigate=useNavigate();
  const m=result.data;
  if(!m)return <Message resource={result}/>;
  const group=m.episodes?.find(s=>s.server_data.some(playable));
  return <><Hero movie={m} detail/>{group&&<section className="tv-section"><h2>Chọn tập</h2><div className="tv-episodes">{group.server_data.filter(playable).map((ep,i)=><button key={ep.slug+i} data-tv-id={'ep'+i} onClick={()=>navigate(watchUrl(slug,group.id,ep.slug),{state:{autoplay:true}})}>{ep.name}</button>)}</div></section>}
    <div className="tv-section tv-actions"><button onClick={()=>window.history.state?.idx?navigate(-1):navigate('/trang-chu',{replace:true})}><ArrowLeft/>Quay lại</button></div></>;
}
function App(){
  const auth=useAuth(),location=useLocation(),navigate=useNavigate(),watch=location.pathname.startsWith('/watch/');
  useEffect(()=>{
    window.scrollTo(0,0);
    return installRemote(()=>{
      if(location.pathname.startsWith('/phim/')&&window.history.state?.idx>0)navigate(-1);
      else if(location.pathname!=='/trang-chu'&&location.pathname!=='/')navigate('/trang-chu',{replace:true});
      else if(window.tizen?.application)window.tizen.application.getCurrentApplication().exit();
      else document.querySelector('.tv-nav a')?.focus();
    });
  },[location.key,navigate,auth.user?.id]);
  if(auth.loading||auth.error)return <Message resource={auth}/>;
  if(!auth.user)return <div className="tv-login"><div>{logo}<h1>Rạp phim<br/>tại nhà.</h1><p>Đăng nhập để xem tiếp trên màn hình lớn.</p></div><AuthForm mode={location.pathname==='/dang-ky'?'register':'login'} next="/trang-chu"/></div>;
  return <FavoritesProvider key={auth.user.id} account>{watch?<Suspense fallback={<div className="tv-message">Đang mở phim…</div>}><Routes><Route path="/watch/:slug" element={<Watch tv/>}/></Routes></Suspense>:<>
    <Navigation/><main className="tv-body" key={location.key}><Routes>
      <Route path="/phim/:slug" element={<Detail/>}/><Route path="/list" element={<Library/>}/>
      {menu.slice(1,-1).map(([path,title])=><Route key={path} path={path} element={<Listing path={path} title={title}/>}/>)}
      <Route path="*" element={<Start/>}/>
    </Routes></main></>}</FavoritesProvider>;
}
createRoot(document.getElementById('root')).render(<HashRouter><AuthProvider><App/></AuthProvider></HashRouter>);
