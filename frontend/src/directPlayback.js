// Only the watch route calls this module. Do not send Cinevo cookies, identity
// headers, history, or private API tokens to a provider.
const origins={kk:'https://phimapi.com/phim/',nc:'https://phim.nguonc.com/api/film/'};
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

export async function directPlayback(info) {
  const {provider,sourceSlug}=info;
  if(!Object.hasOwn(origins,provider)||typeof sourceSlug!=='string'||!sourceSlug||sourceSlug.length>300||
    /[\\/?#\s]/.test(sourceSlug)||sourceSlug==='.'||sourceSlug==='..')throw new Error('Không xác định được nguồn phim.');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
  let payload;
  try {
    const res=await fetch(origins[provider]+encodeURIComponent(sourceSlug),{mode:'cors',credentials:'omit',
      referrerPolicy:'no-referrer',cache:'no-store',headers:{Accept:'application/json'},signal:controller.signal});
    if(!res.ok) {
      const error=new Error(res.status===429?'Nguồn phim đang giới hạn yêu cầu. Vui lòng thử lại sau.':
        res.status===403?'Máy chủ nguồn đang chặn truy cập. Vui lòng thử lại sau hoặc chọn nguồn khác.':
        res.status===404?'Nguồn không còn cung cấp phim này.':'Nguồn phim tạm thời không phản hồi.');
      error.status=res.status;
      if(res.status===429) {
        error.code='SOURCE_RATE_LIMITED';
        const value=res.headers.get('Retry-After');
        // Cross-origin providers may not expose this header. Do not guess a short delay.
        error.retryAt=value?(/^\d+$/.test(value)?Date.now()+Number(value)*1000:Date.parse(value)):Date.now()+60000;
        error.manualOnly=!value;
      }
      throw error;
    }
    payload=await res.json();
  } catch(error) {
    if(error.status)throw error;
    throw new Error(controller.signal.aborted?'Kết nối nguồn quá thời gian chờ.':'Không đọc được dữ liệu nguồn từ trình duyệt. Vui lòng thử lại sau.');
  } finally {clearTimeout(timer);}
  if(!payload?.movie||payload.movie.slug!==sourceSlug||payload.status===false||payload.status==='error')
    throw new Error('Nguồn không trả về đúng phim.');
  return {...info,episodes:await normalizeServers(payload,provider)};
}
