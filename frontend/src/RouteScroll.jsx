import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
const positions=new Map();
export default function RouteScroll() {
  const location=useLocation(),type=useNavigationType(),last=useRef(null);
  useLayoutEffect(()=>{
    const key=location.pathname+location.search;
    if(last.current?.key===key)return;
    const old=last.current; if(old)positions.set(old.key,old.y);
    last.current={key,y:0};
    const target=type==='POP'?positions.get(key)||0:0;
    window.scrollTo({top:target,behavior:'instant'});
    let cancelled=false,frame=0;
    const restore=()=>{if(!cancelled&&target>0)window.scrollTo({top:Math.min(target,document.documentElement.scrollHeight-innerHeight),behavior:'instant'});};
    const observer=new ResizeObserver(()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(restore);});const main=document.getElementById('main');if(main)observer.observe(main);
    const scroll=()=>{if(last.current?.key===key)last.current.y=scrollY;};
    const cancel=()=>{cancelled=true;};
    window.addEventListener('scroll',scroll,{passive:true});window.addEventListener('wheel',cancel,{passive:true});window.addEventListener('touchstart',cancel,{passive:true});
    return()=>{positions.set(key,last.current?.y||0);observer.disconnect();cancelAnimationFrame(frame);window.removeEventListener('scroll',scroll);window.removeEventListener('wheel',cancel);window.removeEventListener('touchstart',cancel);};
  },[location.pathname,location.search,type]);
  return null;
}
