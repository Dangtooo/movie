import { afterEach, expect, it, vi } from 'vitest';
import { fluidSimulation } from './fluid';
afterEach(()=>vi.restoreAllMocks());
it('releases all GPU resources after resize, pause, and teardown',()=>{
  const created=new Set(),deleted=new Set(),frames=new Map();let id=0,tick=100;
  const canvas=document.createElement('canvas');let width=800;
  Object.defineProperties(canvas,{clientWidth:{get:()=>width},clientHeight:{value:600}});
  const gl=new Proxy({drawingBufferWidth:800,drawingBufferHeight:600},{get(target,key){
    if(key in target)return target[key];
    if(/^create/.test(key))return ()=>{const value={id:++id};created.add(value);return value;};
    if(/^delete/.test(key))return value=>{expect(deleted.has(value)).toBe(false);deleted.add(value);};
    if(key==='getExtension')return ()=>({});
    if(key==='getShaderParameter')return ()=>true;
    if(key==='getProgramParameter')return (_,property)=>property==='ACTIVE_UNIFORMS'?0:true;
    if(key==='checkFramebufferStatus')return ()=>'FRAMEBUFFER_COMPLETE';
    if(key.toUpperCase()===key)return key;
    return vi.fn();
  }});
  vi.spyOn(canvas,'getContext').mockReturnValue(gl);vi.spyOn(performance,'now').mockImplementation(()=>tick+=20);
  vi.spyOn(window,'requestAnimationFrame').mockImplementation(callback=>{frames.set(++id,callback);return id;});
  vi.spyOn(window,'cancelAnimationFrame').mockImplementation(key=>frames.delete(key));
  const engine=fluidSimulation(canvas);
  width=900;const [key,frame]=[...frames][0];frames.delete(key);frame();
  engine.setPaused(true);expect(frames.size).toBe(0);
  engine.setPaused(false);expect(frames.size).toBe(1);
  engine();expect(deleted.size).toBe(created.size);expect(frames.size).toBe(0);
});
it('fails cleanly when WebGL is unavailable',()=>{const canvas=document.createElement('canvas');vi.spyOn(canvas,'getContext').mockReturnValue(null);expect(()=>fluidSimulation(canvas)).toThrow('WebGL unavailable');});
