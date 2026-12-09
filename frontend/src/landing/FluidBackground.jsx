import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
export default function FluidBackground({paused}) {
  const canvas=useRef(null),engine=useRef(null),pause=useRef(paused),reduced=useReducedMotion();
  const [mode,setMode]=useState('fallback');pause.current=paused;
  useEffect(()=>{
    if(reduced){setMode('reduced');return;}
    let active=true;
    const target=canvas.current;
    import('./fluid').then(({fluidSimulation})=>{
      if(!active)return;
      try{engine.current=fluidSimulation(target);engine.current.setPaused(pause.current);setMode('webgl');}
      catch{setMode('fallback');}
    });
    const lost=event=>{event.preventDefault();engine.current?.();engine.current=null;setMode('fallback');};
    target.addEventListener('webglcontextlost',lost);
    return()=>{active=false;target.removeEventListener('webglcontextlost',lost);engine.current?.();engine.current=null;};
  },[reduced]);
  useEffect(()=>{engine.current?.setPaused(paused);},[paused]);
  return <div className={'landing-fluid '+(paused?'is-paused':'')} data-engine={mode} aria-hidden="true"><div className="landing-ambient landing-ambient-red"/><div className="landing-ambient landing-ambient-white"/><canvas ref={canvas}/><div className="landing-scrim"/></div>;
}
