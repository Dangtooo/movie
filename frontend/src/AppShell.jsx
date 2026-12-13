import { Component, useEffect } from 'react';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'motion/react';
import { Routes,Route,Link,Navigate,useLocation } from 'react-router-dom';
import { FavoritesProvider } from './FavoritesContext';
import { ModalProvider, useDetailModal } from './ModalContext';
import DetailModal from './DetailModal';
import Header from './Header';
import Home from './pages/Home';
import Explore from './pages/Explore';
import Favorites from './pages/Favorites';
import Detail from './pages/Detail';
import Watch from './pages/Watch';
import RouteScroll from './RouteScroll';
import { useLive } from './useLive';
import { AuthProvider, useAuth } from './AuthContext';
import LandingPage from './landing/LandingPage';
import AccessGate from './AccessGate';
import { State } from './components';
class PageErrorBoundary extends Component {
  state={error:false};
  static getDerivedStateFromError(){return {error:true};}
  render(){return this.state.error?<div className="watch-loading"><p>Không tải được giao diện.</p><button className="button primary" onClick={()=>location.reload()}>Tải lại</button></div>:this.props.children;}
}
export default function AppShell(){return <PageErrorBoundary><MotionConfig reducedMotion="user"><AuthProvider><SessionRoot/></AuthProvider></MotionConfig></PageErrorBoundary>;}
function SessionRoot(){
  const auth=useAuth();
  if(auth.loading||auth.error)return <div className="session-gate" role="status"><span className="wordmark">Cinevo</span><p>{auth.error||"Đang kiểm tra đăng nhập…"}</p>{auth.error&&<button className="landing-button landing-primary" onClick={auth.refresh}>Thử lại</button>}</div>;
  return <AccessGate>{auth.user?<FavoritesProvider key={auth.user.id} account><ModalProvider><Shell/></ModalProvider></FavoritesProvider>:<PublicPages/>}</AccessGate>;
}
function PublicPages(){const {pathname}=useLocation();return <><LandingPage mode={pathname==='/dang-ky'?'register':pathname==='/dang-nhap'?'login':'welcome'}/><RouteScroll/></>;}
function Shell(){
  const location=useLocation(),reduced=useReducedMotion(),modal=useDetailModal();
  const landing=(location.pathname==='/'&&!new URLSearchParams(location.search).has('q'))||['/dang-nhap','/dang-ky'].includes(location.pathname);
  const catalogs=useLive(landing?null:'/catalogs');
  useEffect(()=>{if(modal.selected && modal.selected.hash!==window.location.hash)modal.close();},[location.key]);
  if(landing)return <><LandingPage mode={location.pathname==='/dang-ky'?'register':location.pathname==='/dang-nhap'?'login':'welcome'}/><RouteScroll/></>;
  const watch=location.pathname.startsWith('/watch/')||location.pathname.startsWith('/xem/');
  const routeKey=location.pathname+(location.pathname==='/'&&new URLSearchParams(location.search).has('q')?':search':'');
  return <div className={watch?'app-shell player-route':'app-shell'} inert={!!modal.selected}><a href="#main" className="skip-link" onClick={e=>{e.preventDefault();document.getElementById('main')?.focus();}}>Đến nội dung chính</a>{!watch&&<Header/>}<main id="main" tabIndex={-1}><AnimatePresence mode="wait" initial={false}><motion.div key={routeKey} className="page-transition" initial={{opacity:0}} animate={{opacity:1,transition:{duration:reduced?.1:.3}}} exit={{opacity:0,transition:{duration:reduced?.1:.2}}}><Routes location={location}>
    <Route path="/" element={<Navigate replace to={'/browse?'+new URLSearchParams({keyword:new URLSearchParams(location.search).get('q')||'',page:new URLSearchParams(location.search).get('page')||1})}/>}/><Route path="/trang-chu" element={<Home catalogs={catalogs}/>}/><Route path="/home" element={<Home catalogs={catalogs}/>}/><Route path="/new" element={<Home catalogs={catalogs} onlyNew/>}/>
    <Route path="/browse" element={<Explore catalogs={catalogs}/>}/><Route path="/kham-pha" element={<Explore catalogs={catalogs}/>}/>
    <Route path="/danh-sach/:type" element={<Explore key={location.pathname} catalogs={catalogs}/>}/><Route path="/the-loai/:slug" element={<Explore key={location.pathname} catalogs={catalogs} categoryRoute/>}/><Route path="/quoc-gia/:slug" element={<Explore key={location.pathname} catalogs={catalogs} countryRoute/>}/>
    <Route path="/list" element={<Favorites/>}/><Route path="/yeu-thich" element={<Favorites/>}/><Route path="/phim/:slug" element={<Detail/>}/>
    <Route path="/watch/:slug" element={<Watch key={location.pathname}/>}/><Route path="/xem/:slug" element={<Watch key={location.pathname}/>}/>
    <Route path="*" element={<div className="page-content"><State empty="Trang không tồn tại"/><Link to="/trang-chu">Trang chủ</Link></div>}/>
  </Routes></motion.div></AnimatePresence></main>{!watch&&<footer className="footer"><span className="wordmark">Cinevo</span><span>© {new Date().getFullYear()}</span></footer>}<DetailModal/><RouteScroll/></div>;
}
