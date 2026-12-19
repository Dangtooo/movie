import {useEffect,useState} from 'react';
import {alternativeGroups,alternativeEpisode,lookupPath} from './alternative';

// Keep resolved media only for the current watch screen. Never replace a running
// player if a slow lookup finishes after the iframe fallback was selected.
export function useAlternative(movie,server,episode,enabled){
  const [result,setResult]=useState(null);
  const needed=!!(enabled&&movie&&server&&episode?.link_embed&&!episode.link_m3u8&&lookupPath(movie));
  useEffect(()=>{
    if(!needed||result?.movie===movie)return;
    let active=true;
    function finish(groups){
      if(!active)return;
      active=false;
      clearTimeout(timer);
      setResult({movie,groups});
    }
    const timer=setTimeout(()=>finish([]),5000);
    alternativeGroups(movie).then(finish,()=>finish([]));
    return ()=>{active=false;clearTimeout(timer);};
  },[needed,movie,result]);
  if(!needed)return episode;
  if(result?.movie!==movie)return null;
  return alternativeEpisode(movie,server,episode,result.groups);
}
