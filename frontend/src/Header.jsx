import { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronDown, Search, X } from 'lucide-react';
import { SITE_NAME } from './config';
import { useFavorites } from './FavoritesContext';
import { useAuth } from './AuthContext';
import DeleteAccountDialog from './DeleteAccountDialog';
const links=[['/trang-chu','Trang chủ'],['/browse','Kho phim'],['/new','Mới & Phổ biến'],['/list','Danh sách của tôi']];
export default function Header() {
  const [solid,setSolid]=useState(scrollY>10),[expanded,setExpanded]=useState(false),[profile,setProfile]=useState(false),[mobile,setMobile]=useState(false);
  const input=useRef(null),root=useRef(null),timer=useRef(null),location=useLocation(),navigate=useNavigate(),reduced=useReducedMotion();
  const [params]=useSearchParams(),query=params.get('q')||params.get('keyword')||'',[draft,setDraft]=useState(query),favorites=useFavorites(),auth=useAuth();
  const [removing,setRemoving]=useState(null);
  const [logoutPending,setLogoutPending]=useState(false),[accountError,setAccountError]=useState('');
  const next=encodeURIComponent(location.pathname+location.search);
  async function logout(){setLogoutPending(true);setAccountError('');try{await auth.logout();setProfile(false);}catch(error){setAccountError(error.message);}finally{setLogoutPending(false);}}
  useEffect(()=>{const scroll=()=>setSolid(window.scrollY>10);window.addEventListener('scroll',scroll,{passive:true});return()=>window.removeEventListener('scroll',scroll);},[]);
  useEffect(()=>{setDraft(query); if(query)setExpanded(true);},[query]);
  useEffect(()=>{setMobile(false);setProfile(false);},[location.pathname]);
  useEffect(()=>{const outside=e=>{if(!root.current?.contains(e.target)){setProfile(false);setMobile(false);}};const key=e=>{if(e.key==='Escape'){setProfile(false);setMobile(false);if(!draft)setExpanded(false);}};document.addEventListener('pointerdown',outside);document.addEventListener('keydown',key);return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',key);};},[draft]);
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  const search=value=>{clearTimeout(timer.current);const next=new URLSearchParams(location.pathname==='/browse'?location.search:'');
    next.delete('page');next.delete('type');next.set('keyword',value.trim());
    navigate(value.trim()?'/browse?'+next:'/trang-chu',{replace:location.pathname==='/browse'});};
  const clear=()=>{setDraft('');search('');input.current?.focus();};
  return <header ref={root} className={'navbar '+(expanded?'navbar-search-open ':'')+(solid||!['/','/trang-chu','/home'].includes(location.pathname)||query?'navbar-solid':'')}><NavLink to="/trang-chu" className="wordmark" aria-label={SITE_NAME+' — Trang chủ'}>{SITE_NAME}</NavLink>
    <nav className="desktop-nav" aria-label="Điều hướng chính">{links.map(([url,label])=><NavLink to={url} end={url==='/trang-chu'} key={url}>{label}</NavLink>)}</nav>
    <div className="mobile-nav"><button className="nav-browse" onClick={()=>setMobile(!mobile)} aria-expanded={mobile} aria-controls="browse-menu">Duyệt <ChevronDown size={15}/></button><AnimatePresence>{mobile&&<motion.nav id="browse-menu" className="nav-dropdown" aria-label="Duyệt phim" initial={{opacity:0,y:reduced?0:-8}} animate={{opacity:1,y:0}} exit={{opacity:0,y:reduced?0:-8}}>{links.map(([url,label])=><NavLink key={url} to={url} onClick={()=>setMobile(false)}>{label}</NavLink>)}</motion.nav>}</AnimatePresence></div>
    <div className="navbar-right"><div className={'search-shell '+(expanded?'expanded':'')}><button className="nav-icon search-trigger" aria-label="Tìm kiếm" aria-expanded={expanded} aria-controls="header-search" tabIndex={expanded?-1:0} onClick={()=>{setExpanded(true);requestAnimationFrame(()=>input.current?.focus());}}><Search size={24}/></button><AnimatePresence>{expanded&&<motion.form id="header-search" role="search" aria-label="Tìm kiếm nhanh" className="navbar-search search-field" initial={{opacity:0,x:reduced?0:8,scale:reduced?1:.98}} animate={{opacity:1,x:0,scale:1}} exit={{opacity:0,x:reduced?0:8,scale:reduced?1:.98}} transition={{duration:.2,ease:[.22,1,.36,1]}} onSubmit={e=>{e.preventDefault();search(draft);}}><Search size={19} aria-hidden="true"/><input ref={input} type="text" autoComplete="off" spellCheck={false} enterKeyHint="search" value={draft} placeholder="Tìm tên phim…" aria-label="Tìm kiếm phim" onChange={e=>{const value=e.target.value;setDraft(value);clearTimeout(timer.current);timer.current=setTimeout(()=>search(value),350);}} onBlur={e=>{if(!draft&&!e.currentTarget.form?.contains(e.relatedTarget))setExpanded(false);}}/><button type="button" className="search-clear" aria-label="Xóa tìm kiếm" onClick={clear}><X size={19}/></button></motion.form>}</AnimatePresence></div>
    <div className="profile-shell"><button className="profile-toggle" aria-label={auth.user?"Tài khoản "+auth.user.name:"Hồ sơ khách"} aria-expanded={profile} aria-controls="profile-menu" onClick={()=>setProfile(!profile)}><span className="profile-avatar" aria-hidden="true"><i/><i/><b/></span><ChevronDown size={15}/></button><AnimatePresence>{profile&&<motion.div id="profile-menu" className="nav-dropdown profile-dropdown" initial={{opacity:0,y:reduced?0:-8}} animate={{opacity:1,y:0}} exit={{opacity:0,y:reduced?0:-8}} transition={{duration:.2}}><span className={auth.user?"profile-account-name":undefined}>{auth.user?<>{auth.user.name}<small>{auth.user.email}</small></>:"Khách"}</span><NavLink to="/list" onClick={()=>setProfile(false)}>Danh sách của tôi</NavLink><NavLink to="/list?liked=1" onClick={()=>setProfile(false)}>Phim đã thích</NavLink>{auth.user?<><button onClick={logout} disabled={logoutPending}>{logoutPending?"Đang đăng xuất…":"Đăng xuất"}</button><button className="delete-account" disabled={logoutPending} onClick={()=>{setProfile(false);setRemoving(auth.user.id);}}>Xóa tài khoản</button></>:<><NavLink to={"/dang-nhap?next="+next}>Đăng nhập</NavLink><NavLink to={"/dang-ky?next="+next}>Tạo tài khoản</NavLink></>}{accountError&&<p className="account-error" role="alert">{accountError}</p>}{favorites.syncError&&<p role="status">{favorites.syncError}</p>}</motion.div>}</AnimatePresence></div></div>
    {removing&&removing===auth.user?.id&&<DeleteAccountDialog onClose={()=>{setRemoving(null);root.current?.querySelector('.profile-toggle')?.focus();}}/>}
  </header>;
}
