import { useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import { Pause, Play } from 'lucide-react';
import { useAuth, safeNext } from '../AuthContext';
import FluidBackground from './FluidBackground';
import AuthForm from './AuthForm';
import './landing.css';
export default function LandingPage({mode='welcome'}) {
  const auth=useAuth(),[search]=useSearchParams(),reduced=useReducedMotion();
  const [paused,setPaused]=useState(false);
  const formMode=mode==='register'?'register':'login',next=safeNext(search.get('next'));
  if(auth.user)return <Navigate to={next} replace/>;
  const reveal=delay=>({initial:reduced?false:{opacity:0,y:16},animate:{opacity:1,y:0},transition:{duration:reduced?0:.5,delay:reduced?0:delay,ease:[.2,0,0,1]}});
  return <div className="landing-stage landing-auth-stage">
    <FluidBackground paused={paused}/>
    <a href="#main" className="skip-link" onClick={event=>{event.preventDefault();document.getElementById('main')?.focus();}}>Đến nội dung chính</a>
    <motion.header className="landing-header" {...reveal(.1)}><Link to="/" className="wordmark" aria-label="Cinevo">Cinevo</Link></motion.header>
    <main id="main" tabIndex={-1} className="landing-main landing-account-layout">
      <motion.div className="landing-auth-wrap" {...reveal(.2)}><AuthForm key={formMode} mode={formMode} next={next}/></motion.div>
    </main>
    <motion.footer className="landing-footer" {...reveal(.35)}><span>© {new Date().getFullYear()} CINEVO</span>{!reduced&&<button className="landing-motion-toggle" onClick={()=>setPaused(value=>!value)} aria-pressed={paused}>{paused?<Play size={13}/>:<Pause size={13}/>}<span>{paused?'Bật hiệu ứng':'Tạm dừng hiệu ứng'}</span><i/></button>}</motion.footer>
  </div>;
}
