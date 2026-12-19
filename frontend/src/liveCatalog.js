import {shortlist} from './spotlight';
// Public provider data only. No user cookies, keys, full catalog or SQL mirror.
const roots={kk:'https://phimapi.com',nc:'https://phim.nguonc.com/api'};
const cache=new Map(),pending=new Map(),paused=new Map(),routes=new Map();
const types=['phim-le','phim-bo','hoat-hinh','tv-shows'];
const valid=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9_-]{0,299}$/.test(s);
const fold=s=>String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').replace(/[^a-z0-9]+/g,' ').trim();
const words=s=>fold(s).replaceAll(' ','-');
const list=v=>Array.isArray(v)?v:[];
const text=v=>typeof v==='string'||typeof v==='number'?String(v).trim():'';
const names=v=>(Array.isArray(v)?v:String(v||'').split(',')).map(text).filter(Boolean);
function plain(value){
  const template=document.createElement('template');template.innerHTML=text(value);
  template.content.querySelectorAll('script,style,iframe,object').forEach(n=>n.remove());
  return template.content.textContent.replace(/\s+/g,' ').trim();
}
function image(value,base){
  if(!value)return '';
  try {
    const root=base||'https://phimimg.com';
    const prefix=/^https?:|^\/|^uploads?\//.test(value)||root.includes('/uploads/')?root:root+'/uploads/movies';
    const url=new URL(value,prefix.replace(/\/$/,'')+'/');
    return url.protocol==='https:'&&!url.username&&!url.password?url.href:'';
  }catch{return '';}
}
export async function ncId(slug){
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('nc:'+slug));
  return 'film-'+Array.from(new Uint8Array(hash,0,12),n=>n.toString(16).padStart(2,'0')).join('');
}
export function rememberRoute(movie){
  if(movie?.provider!=='nc'||!valid(movie.sourceSlug))return;
  if(routes.size>=2500)routes.delete(routes.keys().next().value);
  routes.set(movie.slug,movie.sourceSlug);
}
export function routeFor(slug){
  if(!valid(slug))throw new Error('Mã phim không hợp lệ.');
  if(!/^film-[a-f0-9]{24}$/.test(slug))return {provider:'kk',slug,sourceSlug:slug};
  const src=routes.get(slug)||new URLSearchParams(location.hash.split('?')[1]).get('nc');
  if(!valid(src))throw new Error('Liên kết NguonC cũ thiếu mã nguồn. Hãy tìm và mở lại phim.');
  return {provider:'nc',slug,sourceSlug:src};
}
export function routeQuery(slug){return routes.has(slug)?{nc:routes.get(slug)}:{};}
export function personalCard(m){
  const provider=m.provider||'kk';
  return {name:m.name,year:m.year||null,poster_url:m.poster_url||'',provider,sourceSlug:m.sourceSlug||m.slug};
}
function tags(values){return list(values).map(t=>({name:text(t.name),slug:valid(t.slug)?t.slug:words(t.name)})).filter(t=>t.name&&valid(t.slug));}
export async function normalizeCard(m,provider,base){
  if(!m||!valid(m.slug)||!text(m.name))return null;
  const nc=provider==='nc',tmdb=m.tmdb||{},imdb=m.imdb||{};
  let category=tags(m.category),country=tags(m.country),type=text(m.type);
  if(nc)for(const group of Object.values(m.category||{})){
    const label=fold(group?.group?.name),values=tags(group?.list);
    if(label==='the loai')category=values;
    if(label==='quoc gia')country=values;
    if(label==='dinh dang')type=({'phim-le':'single','phim-bo':'series','hoat-hinh':'hoathinh','tv-shows':'tvshows'})[values[0]?.slug]||type;
  }
  const year=Number(m.year),rating=Number(tmdb.vote_average||imdb.vote_average);
  const movie={provider,sourceSlug:m.slug,slug:nc?await ncId(m.slug):m.slug,name:text(m.name),origin_name:text(m.origin_name||m.original_name),
    year:year>=1880&&year<=2200?year:null,category,country,type:type||({movie:'single',tv:'series'})[tmdb.type]||'',
    poster_url:image(nc?m.thumb_url||m.thumb_url_webp:m.poster_url,base),thumb_url:image(nc?m.poster_url||m.poster_url_webp:m.thumb_url,base),
    content:plain(m.content||m.description),actor:names(m.actor||m.casts),director:names(m.director),trailer_url:text(m.trailer_url),
    episode_current:text(m.episode_current||m.current_episode),episode_total:text(m.episode_total||m.total_episodes),
    status:text(m.status),quality:text(m.quality),time:text(m.time),lang:text(m.lang||m.language),age_rating:text(m.age_rating),
    tmdb_id:text(tmdb.id)||text(m.tmdb_id)||text(m.tmdb),tmdb_type:text(tmdb.type||m.tmdb_type),
    tmdb_season:(tmdb.season??m.tmdb_season)==null||(tmdb.season??m.tmdb_season)===''?null:Number(tmdb.season??m.tmdb_season),
    imdb_id:(text(imdb.id)||text(m.imdb_id)||text(m.imdb)).toLowerCase(),
    votes:Number(tmdb.vote_count)||0,rating:rating>0&&rating<=10?rating:null,rating_source:tmdb.vote_average?'TMDB':'IMDb'};
  rememberRoute(movie);return movie;
}
function same(a,b){
  const kind=m=>m.tmdb_type||({single:'movie',series:'tv',tvshows:'tv'})[m.type];
  if(kind(a)&&kind(b)&&kind(a)!==kind(b))return false;
  if(a.tmdb_season!==b.tmdb_season)return false;
  for(const id of ['tmdb_id','imdb_id'])if(a[id]&&b[id]&&a[id]!==b[id])return false;
  const number=m=>fold(m.name).match(/\b\d+\b/g)?.join('.')||'';
  if(number(a)!==number(b))return false;
  if(a.tmdb_id&&a.tmdb_id===b.tmdb_id&&a.tmdb_type&&a.tmdb_type===b.tmdb_type)return true;
  if(/^tt\d+$/.test(a.imdb_id)&&a.imdb_id===b.imdb_id)return true;
  if(!a.year||a.year!==b.year)return false;
  const titles=m=>[m.name,m.origin_name].flatMap(v=>String(v||'').split('/')).map(fold).filter(Boolean);
  return a.sourceSlug===b.sourceSlug||titles(a).some(t=>titles(b).includes(t));
}
export function mergePage(kk,nc){
  const out=[...kk];
  for(const item of nc)if(!out.some(other=>same(other,item)))out.push(item);
  return out;
}

export function remote(provider,path,params={},force=false){
  if(!Object.hasOwn(roots,provider)||!path.startsWith('/'))throw new Error('Nguồn không hợp lệ.');
  const url=new URL(roots[provider]+path);
  for(const [key,value] of Object.entries(params))if(value)url.searchParams.set(key,value);
  // Only page data is shared. Detail payloads contain playback links; useMovie
  // already deduplicates and caches them separately for each session.
  const detail=path.startsWith('/phim/')||path.startsWith('/film/')||path.startsWith('/tmdb/');
  const key=detail?Symbol():url.href,hit=cache.get(key);
  if(!force&&hit?.until>Date.now())return Promise.resolve(hit.data);
  if(pending.has(key))return pending.get(key);
  const wait=paused.get(provider);
  if(wait?.retryAt>Date.now())return Promise.reject(wait);
  const job=(async()=>{
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),18000);
    try{
      const r=await fetch(url.href,{credentials:'omit',mode:'cors',referrerPolicy:'no-referrer',cache:'no-store',headers:{Accept:'application/json'},signal:controller.signal});
      if(!r.ok){
        const err=new Error(r.status===429?'Nguồn phim đang giới hạn yêu cầu. Vui lòng thử lại sau.':r.status===403?'Nguồn đang từ chối truy cập.':r.status===404?'Không tìm thấy phim.':'Nguồn phim tạm thời không phản hồi.');
        err.status=r.status;
        if(r.status===429){
          const retry=r.headers.get('Retry-After');
          const deadline=retry&&(/^\d+$/.test(retry)?Date.now()+Number(retry)*1000:Date.parse(retry));
          err.code='SOURCE_RATE_LIMITED';err.manualOnly=!(deadline>Date.now());err.retryAt=err.manualOnly?Date.now()+60000:deadline;
          paused.set(provider,err);
        }
        throw err;
      }
      const data=await r.json();
      if(!data||data.status===false||data.status==='error'||data.success===false)throw new Error();
      if(!detail){
        if(cache.size>=80)cache.delete(cache.keys().next().value);
        cache.set(key,{data,until:Date.now()+300000});
      }return data;
    }catch(e){if(e.status)throw e;throw new Error(controller.signal.aborted?'Nguồn phản hồi quá chậm.':'Không đọc được dữ liệu nguồn từ trình duyệt.');}
    finally{clearTimeout(timer);}
  })().finally(()=>pending.delete(key));
  pending.set(key,job);return job;
}

async function pageFrom(provider,path,params){
  const json=await remote(provider,path,params),root=json.data||json;
  const pagination=root.params?.pagination||root.pagination||json.paginate||{};
  const items=(await Promise.all(list(root.items).map(m=>normalizeCard(m,provider,provider==='nc'?'https://img.nguonc.com':root.APP_DOMAIN_CDN_IMAGE)))).filter(Boolean);
  const pages=Number(pagination.totalPages||pagination.total_page||pagination.total_pages||Math.ceil(pagination.total_items/pagination.items_per_page));
  return {items,pages:Number.isFinite(pages)?pages:items.length?Number(params.page)+1:0};
}
export async function livePage(p){
  const page=Math.max(1,Math.min(100000,Math.floor(Number(p.get('page'))||1)));
  const keyword=(p.get('keyword')||'').trim().slice(0,200),type=types.includes(p.get('type'))?p.get('type'):'';
  const filters=Object.fromEntries(['category','country','year'].filter(k=>valid(p.get(k))).map(k=>[k,p.get(k)]));
  const kkParams={page,limit:24,...filters};
  if(p.get('sort_field')==='year')Object.assign(kkParams,{sort_field:'year',sort_type:p.get('sort_type')==='asc'?'asc':'desc'});
  let kk='/v1/api/danh-sach',nc='/films/phim-moi-cap-nhat';
  const ncParams={page};
  if(keyword){kk='/v1/api/tim-kiem';nc='/films/search';kkParams.keyword=ncParams.keyword=keyword;}
  else if(type){kk+='/'+type;nc='/films/danh-sach/'+type;}
  else if(filters.category||filters.country){
    const key=filters.category?'category':'country',route=key==='category'?'the-loai':'quoc-gia',value=filters[key];
    kk='/v1/api/'+route+'/'+value;delete kkParams[key];
    nc='/films/'+route+'/'+(value==='au-my'?'my':['khoa-hoc','vien-tuong'].includes(value)?'khoa-hoc-vien-tuong':value);
  }else if(filters.year)nc='/films/nam-phat-hanh/'+filters.year;
  const useNC=Object.keys(filters).length+Number(!!keyword||!!type)<=1;
  const results=await Promise.allSettled([pageFrom('kk',kk,kkParams),...(useNC?[pageFrom('nc',nc,ncParams)]:[])]);
  if(results.every(r=>r.status==='rejected'))throw results[0].reason;
  const [a,b]=results.map(r=>r.value);
  const items=mergePage(a?.items||[],b?.items||[]);
  if(kkParams.sort_field)items.sort((x,y)=>(kkParams.sort_type==='asc'?1:-1)*((x.year||0)-(y.year||0)));
  return {items,partial:results.some(r=>r.status==='rejected'),singleSource:!useNC,pagination:{currentPage:page,totalPages:Math.max(a?.pages||0,b?.pages||0),totalItems:null,totalItemsPerPage:null}};
}
async function home(){
  const [feed,cinema]=await Promise.allSettled([
    livePage(new URLSearchParams()),pageFrom('kk','/v1/api/danh-sach/phim-chieu-rap',{page:1,limit:24})
  ]);
  if(!feed.value&&!cinema.value)throw feed.reason;
  const latest=feed.value||{...cinema.value,partial:true};
  // Reuse this page for the rails, rather than blocking the hero on four
  // additional requests (or issuing more requests when one source is down).
  const groups=['single','series','hoathinh','tvshows'].map(type=>latest.items.filter(m=>m.type===type));
  const featured=shortlist(mergePage(cinema.value?.items||[],latest.items));
  return {ready:true,live:true,partial:latest.partial,hero:featured.slice(0,6),featured,recent:latest.items,
    new_movies:groups[0],new_series:groups[1],animation:groups[2],television:groups[3]};
}
export async function liveQuery(path){
  if(path==='/catalogs'){
    const result=await Promise.allSettled(['the-loai','quoc-gia'].map(k=>remote('kk','/'+k)));
    if(result.every(r=>r.status==='rejected'))throw result[0].reason;
    const [categories,countries]=result.map(({value})=>tags(value?.data?.items??value?.data??value?.items??value));
    return {categories,countries};
  }
  if(path==='/recommendations')return home();
  if(path.startsWith('/rail?')){
    const type=new URLSearchParams(path.split('?')[1]).get('type');
    if(!types.includes(type))throw new Error('Loại phim không hợp lệ.');
    return pageFrom('kk','/v1/api/danh-sach/'+type,{page:1,limit:12});
  }
  if(path==='/discovery')return {configured:false};
  return livePage(new URLSearchParams(path.split('?')[1]));
}
