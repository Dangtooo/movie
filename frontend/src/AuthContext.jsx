import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, setApiIdentity } from './api';
import { discardGuestStorage, getStorageScope, readStore, setStorageScope, writeStore } from './storage';
const Context=createContext(null);
const LOCAL_KEYS=[['list',[]],['progress',{}],['likes',{}],['likedItems',{}],['favoritePending',{}]];
export function safeNext(value) {
  if(typeof value!=='string'||!value.startsWith('/')||value.startsWith('//')||value.includes('\\'))return '/trang-chu';
  const path=value.split(/[?#]/)[0];
  return /^\/(trang-chu|home|browse|new|list|yeu-thich|watch|xem|phim|danh-sach|the-loai|quoc-gia|kham-pha)(?:\/|$)/.test(path)?value:'/trang-chu';
}
function mergeGuest(snapshot) {
  const local=readStore('list',[]),items=new Map(local.map(movie=>[movie.slug,movie]));
  for(const movie of snapshot.list)items.set(movie.slug,movie);
  writeStore('list',[...items.values()]);
  const progress={...readStore('progress',{})};
  for(const [key,movie] of Object.entries(snapshot.progress))if(!progress[key]||(progress[key].progress.event_version||0)<(movie.progress.event_version||0))progress[key]=movie;
  writeStore('progress',progress);
  writeStore('likes',{...readStore('likes',{}),...snapshot.likes});
  writeStore('likedItems',{...readStore('likedItems',{}),...snapshot.likedItems});
  const pending={...readStore('favoritePending',{}),...snapshot.favoritePending};
  for(const movie of snapshot.list)pending[movie.slug]={saved:true,version:Date.now()};
  writeStore('favoritePending',pending);
  discardGuestStorage();
}
export function AuthProvider({children}) {
  const [user,setUser]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
  const known=useRef(null),generation=useRef(0),initial=useRef(true);
  const apply=useCallback(value=>{
    const key=value?.id||'guest';
    if(known.current!==key){setApiIdentity(key);setStorageScope(value?.id||'');known.current=key;}
    setUser(value);
  },[]);
  const refresh=useCallback(async()=>{
    const version=++generation.current;
    try {const data=await api('/auth/me');if(version!==generation.current)return;apply(data.user);setError('');}
    catch(e){if(version===generation.current&&initial.current)setError(e.message);}
    finally{if(version===generation.current){initial.current=false;setLoading(false);}}
  },[apply]);
  useEffect(()=>{
    refresh();
    const changed=()=>refresh(),storage=e=>{if(e.key==='cinevo.auth.event')refresh();};
    window.addEventListener('cinevo:session-changed',changed);window.addEventListener('focus',changed);window.addEventListener('storage',storage);
    const timer=setInterval(()=>{if(!document.hidden)refresh();},300000);
    return()=>{generation.current++;clearInterval(timer);window.removeEventListener('cinevo:session-changed',changed);window.removeEventListener('focus',changed);window.removeEventListener('storage',storage);};
  },[refresh]);
  const broadcast=()=>{try{localStorage.setItem('cinevo.auth.event',Date.now()+':'+Math.random());}catch{/* private mode */}};
  async function authenticate(mode,body) {
    generation.current++;
    const guest=getStorageScope()===''?Object.fromEntries(LOCAL_KEYS.map(([key,fallback])=>[key,readStore(key,fallback)])):null;
    const data=await api('/auth/'+mode,{method:'POST',body:JSON.stringify(body)});
    generation.current++;apply(data.user);
    if(guest)mergeGuest(guest);
    setError('');broadcast();return data.user;
  }
  async function logout(){generation.current++;await api('/auth/logout',{method:'POST'});generation.current++;apply(null);setError('');broadcast();}
  async function deleteAccount(password){
    const id=user.id;
    await api('/auth/account',{method:'DELETE',headers:{'X-Cinevo-Identity':id},body:JSON.stringify({password})});
    if(known.current===id){generation.current++;apply(null);setError('');}
    try{
      const prefix='cinevo.user.'+id+'.';
      for(const key of Object.keys(localStorage))if(key.startsWith(prefix))localStorage.removeItem(key);
    }catch{/* Storage disabled. */}
    broadcast();
  }
  return <Context.Provider value={{user,loading,error,refresh,logout,deleteAccount,login:body=>authenticate('login',body),register:body=>authenticate('register',body)}}>{children}</Context.Provider>;
}
export const useAuth=()=>useContext(Context);
