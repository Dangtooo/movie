import {routeQuery} from './liveCatalog';
export function playPath(slug){const query=new URLSearchParams(routeQuery(slug)).toString();return '/watch/'+encodeURIComponent(slug)+(query?'?'+query:'');}
export const playable = ep => Boolean(ep?.binge || ep?.link_m3u8 || ep?.link_embed);
export function watchUrl(slug, server, episode, original=false) {
  return '/watch/' + encodeURIComponent(slug) + '?' + new URLSearchParams({ ...routeQuery(slug), server, episode, ...(original?{source:"original"}:{}) });
}
// One primary player per episode, not one duplicate per language track.
export function serverOptions(movie,server,current,original){
  const options=[];
  if(current?.binge)options.push({group:server,ep:current,primary:true,active:!original});
  for(const group of movie?.episodes||[]){
    const ep=current?equivalentEpisode(group,current):group.server_data.find(playable);
    if(!ep||(!ep.link_m3u8&&!ep.link_embed&&current?.binge))continue;
    options.push({group,ep,primary:false,active:group.id===server?.id&&(original||!current?.binge)});
  }
  const multipleTracks=options.filter(o=>!o.primary).length>1;
  return options.map((option,i)=>{
    const base=i===0?'Server chính':'Server phụ'+(options.length>2?' '+i:'');
    const audio=multipleTracks&&!option.primary&&option.group.server_name?.match(/vietsub|thuyết minh|lồng tiếng/i)?.[0];
    return {...option,label:audio?base+' · '+audio:base};
  });
}
export function resumeTarget(movie, progress = []) {
  for (const p of progress.filter(p => !p.completed)) {
    const server = movie.episodes.find(s => s.id === p.server);
    const ep = server?.server_data.find(e => e.slug === p.episode_slug && playable(e));
    if (ep) return { server, ep };
  }
  for (const server of movie.episodes) {
    const ep = server.server_data.find(playable);
    if (ep) return { server, ep };
  }
  return null;
}
export function equivalentEpisode(server, episode) {
  return server.server_data.find(e => playable(e) && e.slug === episode.slug)
    || server.server_data.find(e => playable(e) && e.name === episode.name)
    || server.server_data.find(playable);
}
