import {normalizeServers} from '../directPlayback';
import {remote} from '../liveCatalog';
import {bingePath} from '../binge';

// Never guess a title from a slug or an episode from its array position.
export function lookupPath(movie){
  const {tmdb_type:type,tmdb_id:id,tmdb_season:season}=movie;
  if(movie.provider!=='nc'||!['movie','tv'].includes(type)||!/^[1-9]\d{0,11}$/.test(id))return null;
  if(type==='tv'&&(!Number.isInteger(season)||season<1))return null;
  return `/tmdb/${type}/${id}`;
}

export async function alternativeGroups(movie){
  const path=lookupPath(movie);
  if(!path)return [];
  const payload=await remote('kk',path);
  const other=payload.movie;
  if(!other||String(other.tmdb?.id)!==movie.tmdb_id||other.tmdb?.type!==movie.tmdb_type)return [];
  if(movie.tmdb_type==='tv'&&Number(other.tmdb.season)!==movie.tmdb_season)return [];
  if(movie.imdb_id&&other.imdb?.id&&movie.imdb_id!==String(other.imdb.id).toLowerCase())return [];
  if(movie.tmdb_type==='movie'&&movie.year&&other.year&&movie.year!==Number(other.year))return [];
  return normalizeServers(payload,'kk');
}

function audio(name){
  return name?.toLowerCase().match(/vietsub|thuyết minh|lồng tiếng/)?.[0];
}
function full(ep){return [ep.slug,ep.name].every(s=>/^(full|phim|tập full|tap-full|1|01)$/i.test(s.trim()));}
export function alternativeEpisode(movie,server,episode,groups){
  if(episode.link_m3u8||!groups?.length)return episode;
  const track=audio(server.server_name),path=bingePath(movie,episode);
  if(!track||!path)return episode;
  const single=movie.tmdb_type==='movie';
  if(single&&(server.server_data.length!==1||!full(episode)))return episode;
  for(const group of groups){
    if(audio(group.server_name)!==track||(single&&group.server_data.length!==1))continue;
    const matches=group.server_data.filter(ep=>ep.link_m3u8&&(single?full(ep):bingePath(movie,ep)===path));
    if(matches.length===1)return {...episode,link_m3u8:matches[0].link_m3u8};
  }
  return episode;
}
