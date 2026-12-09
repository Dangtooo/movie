import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { api, getSessionVersion, useApi } from './api';
import { compactMovie, getStorageScope, readStore, useStore, writeStore } from './storage';
const Context=createContext(null),emptyList=[],emptyMap={};
export function FavoritesProvider({children,account=false}) {
  const [revision,setRevision]=useState(0),[syncError,setSyncError]=useState('');
  const remote=useApi('/favorites',revision),owner=useRef(getStorageScope());
  const items=useStore('list',emptyList),likes=useStore('likes',emptyMap),likedItems=useStore('likedItems',emptyMap);
  const sequence=useRef(0),queues=useRef(new Map());
  const owns=()=>owner.current===getStorageScope();
  function send(slug,saved,version){
    const sessionVersion=getSessionVersion();
    const operation=(queues.current.get(slug)||Promise.resolve()).catch(()=>{}).then(()=>{
      if(!owns())throw new DOMException('Tài khoản đã thay đổi','AbortError');
      return api('/favorites/'+encodeURIComponent(slug),{method:saved?'PUT':'DELETE',sessionVersion});
    });
    queues.current.set(slug,operation);
    operation.then(()=>{
      if(!owns())return;
      const pending={...readStore('favoritePending',{})};
      if(pending[slug]?.version===version){delete pending[slug];writeStore('favoritePending',pending);}
      setSyncError('');setRevision(value=>value+1);
    }).catch(error=>{if(owns()&&error.name!=='AbortError')setSyncError('Đã lưu trên thiết bị. Chưa đồng bộ được với máy chủ.');});
  }
  useEffect(()=>{
    for(const [slug,value] of Object.entries(readStore('favoritePending',{})))send(slug,value.saved,value.version);
  },[]);
  useEffect(()=>{
    if(!remote.data||!owns())return;
    const local=readStore('list',[]),pending=readStore('favoritePending',{});
    if(account){
      const old=new Map(local.map(movie=>[movie.slug,movie]));
      const merged=remote.data.items.filter(movie=>pending[movie.slug]?.saved!==false).map(movie=>({...old.get(movie.slug),...movie}));
      for(const movie of local)if(pending[movie.slug]?.saved&&!merged.some(row=>row.slug===movie.slug))merged.push(movie);
      writeStore('list',merged);
    }else{
      const deleted=readStore('removed',{}),additions=remote.data.items.filter(movie=>!deleted[movie.slug]&&!local.some(row=>row.slug===movie.slug));
      if(additions.length)writeStore('list',[...local,...additions]);
    }
  },[remote.data,account]);
  function toggle(movie){
    if(!owns())return;
    const current=readStore('list',[]),saved=current.some(row=>row.slug===movie.slug),version=Date.now()*1000+sequence.current++;
    writeStore('list',saved?current.filter(row=>row.slug!==movie.slug):[compactMovie(movie),...current]);
    writeStore('removed',{...readStore('removed',{}),[movie.slug]:saved});
    writeStore('favoritePending',{...readStore('favoritePending',{}),[movie.slug]:{saved:!saved,version}});
    send(movie.slug,!saved,version);
  }
  function like(movie){if(!owns())return;const old=readStore('likes',{});writeStore('likes',{...old,[movie.slug]:!old[movie.slug]});writeStore('likedItems',{...readStore('likedItems',{}),[movie.slug]:compactMovie(movie)});}
  return <Context.Provider value={{items,likes,likedItems,toggle,like,syncError,loading:false,error:'',pending:new Set()}}>{children}</Context.Provider>;
}
export const useFavorites=()=>useContext(Context);
