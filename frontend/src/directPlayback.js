import {withBinge} from './binge';
import { remote, normalizeCard, ncId } from './liveCatalog';
function mediaURL(value) {
  if(typeof value!=='string')return '';
  try {
    const url=new URL(value.startsWith('//')?'https:'+value:value);
    return url.protocol==='https:'&&!url.username&&!url.password&&url.origin!==location.origin?url.href:'';
  } catch {return '';}
}
async function shortHash(value) {
  if(!globalThis.crypto?.subtle)throw new Error('Cần HTTPS hoặc localhost để xác định server phát.');
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes,0,8),n=>n.toString(16).padStart(2,'0')).join('');
}

export async function normalizeServers(payload,provider) {
  const nc=provider==='nc';
  let groups=nc?payload.movie?.episodes:payload.episodes;
  if(nc&&groups&&!Array.isArray(groups))groups=('items' in groups||'server_data' in groups)?[groups]:Object.values(groups);
  if(!Array.isArray(groups))return [];
  const seen=new Map(),servers=[];
  for(const [index,group] of groups.entries()) {
    if(!group||typeof group!=='object')continue;
    const name=String(group.server_name||(nc?'Server':`Server ${index+1}`));
    const occurrence=seen.get(name)||0;
    seen.set(name,occurrence+1);
    // Keep the Python adapters' SHA-256 IDs so existing history resumes correctly.
    const kkId=await shortHash(`${name}:${occurrence}`);
    const id=nc?await shortHash('nc:'+kkId):kkId;
    const raw=nc&&group.items?.length?group.items:group.server_data;
    const episodes=[];
    if(Array.isArray(raw))for(const ep of raw) {
      if(!ep||typeof ep!=='object')continue;
      episodes.push({slug:String(ep.slug||episodes.length),name:String(ep.name||ep.slug||'Tập'),
        link_m3u8:mediaURL((nc&&ep.m3u8)||ep.link_m3u8),link_embed:mediaURL((nc&&ep.embed)||ep.link_embed)});
    }
    servers.push({id,server_name:name,server_data:episodes});
  }
  return servers;
}

export async function directPlayback(info,force=false) {
  const {provider,sourceSlug,slug}=info;
  if(!['kk','nc'].includes(provider)||typeof sourceSlug!=='string'||!/^[a-z0-9][a-z0-9_-]{0,299}$/.test(sourceSlug))
    throw new Error('Không xác định được nguồn phim.');
  if(slug && slug!==(provider==='nc'?await ncId(sourceSlug):sourceSlug))throw new Error('Mã phim không khớp nguồn.');
  const payload=await remote(provider,(provider==='kk'?'/phim/':'/film/')+sourceSlug,{},force);
  if(payload.movie?.slug!==sourceSlug)throw new Error('Nguồn không trả về đúng phim.');
  const movie=await normalizeCard(payload.movie,provider,provider==='nc'?'https://img.nguonc.com':payload.pathImage);
  if(!movie)throw new Error('Dữ liệu phim không hợp lệ.');
  return {...movie,episodes:withBinge(movie,await normalizeServers(payload,provider))};
}
