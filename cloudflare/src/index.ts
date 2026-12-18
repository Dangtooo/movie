import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { Database } from './db';
import { ApiError, type Env } from './types';
import { authenticate, deleteAccount, cookie, currentAccount, requireAccount, sessionCookie, userJson, type AppEnv } from './auth';
import { tokenHash } from './passwords';
import { detail, lookup, movieJson, progressJson, source, storeMovie } from './source';
import { catalogs, catalogStatus, listing } from './catalog';
import { card } from './cards';
import { upgradeRoom } from './rooms';
export { WatchRoom } from './rooms';
import { personal } from './personal';
import { jsonBody, slug } from './validation';

export const app = new Hono<AppEnv>();
app.onError((error,c) => {
  if (error instanceof ApiError) {
    for (const [key,value] of Object.entries(error.headers)) c.header(key,value);
    return c.json({ detail:error.message,...(error.code?{code:error.code}:{}) },error.status as ContentfulStatusCode);
  }
  // Don't expose SQL, provider responses or secrets through JSON or logs.
  console.error('Cinevo API request failed', { type:error.name });
  return c.json({ detail:'Dịch vụ tạm thời không phản hồi. Vui lòng thử lại.' },503);
});
app.use('*',async (c,next) => {
  const db = new Database(c.env); c.set('db',db);
  try { await next(); } finally { c.executionCtx.waitUntil(db.close().catch(() => {})); }
});
app.use('/api/*',async (c,next) => {
  c.header('Cache-Control','no-store');
  c.header('X-Content-Type-Options','nosniff');
  if (['POST','PUT','DELETE','PATCH'].includes(c.req.method)) {
    const origin = c.req.header('Origin');
    if (origin && origin !== new URL(c.req.url).origin) throw new ApiError(403,'Yêu cầu khác nguồn bị từ chối.');
  }
  if (c.req.path.startsWith('/api/auth/') && Number(c.req.header('Content-Length') ?? 0) > 8192)
    throw new ApiError(413,'Nội dung gửi lên quá lớn.');
  await next();
});
app.get('/api/rooms',async c=>{
  const account=await requireAccount(c);
  return upgradeRoom(c.req.raw,c.env,account.id);
});
app.get('/api/health',async c => {
  await c.get('db').query('SELECT 1'); return c.json({ status:'ok' });
});
app.get('/api/auth/me',async c => {
  const account = await currentAccount(c);
  if (!account && cookie(c.req.raw,'cinevo_session')) c.header('Set-Cookie',sessionCookie(''));
  return c.json({ user:userJson(account) });
});
app.post('/api/auth/register',c => authenticate(c,true));
app.post('/api/auth/login',c => authenticate(c,false));
app.delete('/api/auth/account',deleteAccount);
app.post('/api/auth/logout',async c => {
  const raw = cookie(c.req.raw,'cinevo_session');
  if (raw) await c.get('db').query('DELETE FROM account_sessions WHERE token_hash=$1',[await tokenHash(raw)]);
  c.header('Set-Cookie',sessionCookie(''));
  c.header('Set-Cookie','viewer=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax',{ append:true });
  return c.json({ user:null });
});
app.use('/api/*',async (c,next)=>{
  if(c.env.PERSONAL_ONLY==='true')return personal(c);
  await next();
});
const protectedPaths = ['/api/viewer','/api/catalogs','/api/catalog-status','/api/featured','/api/discovery','/api/recommendations',
  '/api/movies','/api/movies/*','/api/favorites','/api/favorites/*','/api/library/*','/api/progress/*','/api/continue'];
for (const path of protectedPaths) app.use(path,async (c,next) => {
  const privateData = /^\/api\/(viewer|favorites|library|progress|continue)(\/|$)/.test(c.req.path);
  await requireAccount(c,privateData); await next();
});
app.get('/api/viewer',c => c.json({ guest:false }));
app.get('/api/catalogs',async c => c.json(await catalogs(c.env,c.get('db'))));
app.get('/api/catalog-status',async c => c.json(await catalogStatus(c.get('db'))));
app.get('/api/featured',async c => c.json(await source(c.env,{ operation:'listing' })));
app.get('/api/recommendations',async c => {
  const snapshot=await c.get('db').query("SELECT stats FROM catalog_state WHERE key='home'");
  const home=snapshot[0]?.stats ?? {ready:false,hero:[],featured:[],new_movies:[],new_series:[],animation:[],television:[],recent:[],selection:'editorial',generatedAt:null};
  if(home.hero?.length) {
    const rows=await c.get('db').query(`SELECT e.public_slug,i.payload FROM catalog_entries e JOIN catalog_cache i
      ON i.generation='movie-info-v1' AND i.provider=e.provider AND i.cache_key=e.source_slug
      WHERE e.generation=(SELECT generation FROM catalog_state WHERE key='active') AND e.public_slug=ANY($1::text[])`,
      [home.hero.slice(0,6).map((m:any)=>m.slug)]);
    for(const row of rows) {
      const m=home.hero.find((item:any)=>item.slug===row.public_slug);
      if(m)for(const key of ['content','trailer_url','backdrops'])if(row.payload[key])m[key]=row.payload[key];
    }
  }
  return c.json(home);
});
app.get('/api/discovery',async c => c.json(await source(c.env,{ operation:'discovery' })));
app.get('/api/movies',async c => c.json(await listing(c.env,c.get('db'),new URL(c.req.url))));
app.get('/api/movies/:slug/info',async c => {
  const id=slug(c.req.param('slug'));
  const row=(await c.get('db').query(`SELECT e.provider,e.source_slug,e.payload,i.payload AS info FROM catalog_entries e
    LEFT JOIN catalog_cache i ON i.generation='movie-info-v1' AND i.provider=e.provider AND i.cache_key=e.source_slug
    WHERE e.generation=(SELECT generation FROM catalog_state WHERE key='active') AND e.public_slug=$1 LIMIT 1`,[id]))[0];
  if(!row)throw new ApiError(404,'Không tìm thấy phim trong kho.');
  const result=card(row.payload),info=row.info??{};
  for(const key of ['content','actor','director','status','episode_total','time','trailer_url','age_rating',
      'rating','rating_source','category','country','type','lang','quality','episode_current']) {
    if(info[key]&&(!result[key]||result[key].length===0))result[key]=info[key];
  }
  return c.json({...result,slug:id,provider:row.provider,sourceSlug:row.source_slug,infoReady:!!info.ready});
});
app.get('/api/movies/:slug/images',async c => {
  const id = slug(c.req.param('slug')); const location = await lookup(c.get('db'),id);
  return c.json(location && location.provider !== 'kk' ? { backdrops:[] }
    : await source(c.env,{ operation:'artwork',slug:location?.source_slug ?? id }));
});
// The player immediately posts "opened". Reuse only validated identifiers and
// names from this profile's recent response, never links, cookies or playback data.
// An isolate change/eviction just falls back to the ordinary provider validation.
const recentDetails=new Map<string,{until:number;movie:Record<string,any>;names:Map<string,string>}>();
app.get('/api/movies/:slug',async c => {
  const id=slug(c.req.param('slug'));
  const movie=await detail(c.env,c.get('db'),id,c.req.query('refresh')==='1');
  const key=JSON.stringify([c.get('account')!.profile_id,id]);
  const names=new Map<string,string>();
  for(const server of movie.episodes??[]) {
    for(const episode of server.server_data??[]) {
      if(names.size>=256)break;
      if(episode.link_m3u8||episode.link_embed)names.set(JSON.stringify([server.id,episode.slug]),episode.name);
    }
  }
  for(const [k,v] of recentDetails)if(v.until<=Date.now())recentDetails.delete(k);
  recentDetails.delete(key);
  if(recentDetails.size>=32)recentDetails.delete(recentDetails.keys().next().value!);
  recentDetails.set(key,{until:Date.now()+60000,movie:{...movieJson(movie),source_id:movie.source_id},names});
  return c.json(movie);
});
app.get('/api/favorites',async c => {
  const rows = await c.get('db').query(`SELECT m.* FROM movies m JOIN favorites f ON f.movie_id=m.id
    WHERE f.profile_id=$1 ORDER BY f.created_at DESC`,[c.get('account')!.profile_id]);
  return c.json({ items:rows.map(movieJson) });
});
app.put('/api/favorites/:slug',async c => {
  const db = c.get('db');const id=slug(c.req.param('slug'));const indexed=await lookup(db,id);
  const movie=indexed?{slug:id,name:indexed.payload.name,poster_url:indexed.payload.poster_url??'',year:indexed.payload.year??null,
    source_id:indexed.payload.source_id??indexed.provider+':'+indexed.source_slug}:await detail(c.env,db,id);
  await db.transaction(async () => {
    const stored = await storeMovie(db,movie);
    await db.query(`INSERT INTO favorites (profile_id,movie_id,created_at) VALUES ($1,$2,now())
      ON CONFLICT (profile_id,movie_id) DO NOTHING`,[c.get('account')!.profile_id,stored.id]);
  });
  return c.json({ favorite:true });
});
app.delete('/api/favorites/:slug',async c => {
  await c.get('db').query(`DELETE FROM favorites WHERE profile_id=$1
    AND movie_id IN (SELECT id FROM movies WHERE slug=$2)`,[c.get('account')!.profile_id,slug(c.req.param('slug'))]);
  return c.json({ favorite:false });
});
app.get('/api/library/:slug',async c => {
  const db = c.get('db'); const id = slug(c.req.param('slug')); const profile = c.get('account')!.profile_id;
  const movies = await db.query('SELECT id FROM movies WHERE slug=$1',[id]);
  if (!movies.length) return c.json({ favorite:false,progress:[] });
  const favorites = await db.query('SELECT id FROM favorites WHERE profile_id=$1 AND movie_id=$2',[profile,movies[0].id]);
  const progress = await db.query(`SELECT * FROM watch_progress WHERE profile_id=$1 AND movie_id=$2
    ORDER BY updated_at DESC,id DESC`,[profile,movies[0].id]);
  return c.json({ favorite:!!favorites.length,progress:progress.map(progressJson) });
});
app.post('/api/progress/:slug',async c => {
  const db = c.get('db'); const id = slug(c.req.param('slug'));
  const body = await source(c.env,{ operation:'progress_input',params:await jsonBody(c.req.raw) });
  // Only the identical profile/movie/server/episode may reuse a validation.
  const known=(await db.query(`SELECT m.*,w.episode_name FROM movies m JOIN watch_progress w ON w.movie_id=m.id
    WHERE w.profile_id=$1 AND m.slug=$2 AND w.server=$3 AND w.episode_slug=$4 LIMIT 1`,
    [c.get('account')!.profile_id,id,body.server,body.episode_slug]))[0];
  let movie=known,episode:any=known?{name:known.episode_name}:undefined;
  const recent=recentDetails.get(JSON.stringify([c.get('account')!.profile_id,id]));
  const name=recent && recent.until>Date.now()?recent.names.get(JSON.stringify([body.server,body.episode_slug])):undefined;
  if(!known && name!==undefined) {
    movie=recent!.movie;
    episode={name};
  } else if(!known) {
    movie=await detail(c.env,db,id);
    const server=movie.episodes.find((s:any)=>s.id===body.server);
    episode=server?.server_data.find((e:any)=>e.slug===body.episode_slug);
    if(!episode||!(episode.link_m3u8||episode.link_embed))throw new ApiError(422,'Server hoặc tập không có nguồn phát hợp lệ.');
  }
  const version = body.event_version ?? Number((await db.query(`SELECT floor(extract(epoch FROM clock_timestamp())*1000000)::bigint AS version`))[0].version);
  const measured = body.position != null; const duration = body.duration ?? 0;
  const position = measured ? (duration ? Math.min(body.position,duration) : body.position) : 0;
  const completed = measured && duration > 0 && position >= duration*.95;
  const accepted = await db.transaction(async () => {
    const stored = await storeMovie(db,movie);
    const updates = ['event_version=EXCLUDED.event_version','episode_name=EXCLUDED.episode_name','updated_at=EXCLUDED.updated_at'];
    if (measured) {
      updates.push('position=EXCLUDED.position','completed=EXCLUDED.completed');
      if (body.duration != null) updates.push('duration=EXCLUDED.duration');
    }
    const rows = await db.query(`INSERT INTO watch_progress
      (profile_id,movie_id,server,episode_slug,episode_name,event_version,position,duration,completed,updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
      ON CONFLICT (profile_id,movie_id,server,episode_slug) DO UPDATE SET ${updates.join(',')}
      WHERE watch_progress.event_version<EXCLUDED.event_version RETURNING id`,
      [c.get('account')!.profile_id,stored.id,body.server,body.episode_slug,episode.name,version,position,duration,completed]);
    return !!rows.length;
  });
  if(accepted && !known && name===undefined) {
    // Use the trusted validation result once; do not accept metadata from clients
    // or overwrite a richer scheduled record. Progress was already committed.
    const info:Record<string,unknown>={ready:true};
    for(const key of ['content','actor','director','episode_total','status','trailer_url','time','age_rating',
      'rating','rating_source','category','country','type','lang','quality','episode_current']) {
      if(movie[key]&&movie[key].length!==0)info[key]=movie[key];
    }
    try {
      await db.query(`INSERT INTO catalog_cache(generation,provider,cache_key,payload,updated_at)
        SELECT 'movie-info-v1',provider,source_slug,$1,now() FROM catalog_entries
        WHERE generation=(SELECT generation FROM catalog_state WHERE key='active')
        AND public_slug=$2 AND pg_database_size(current_database())<461373440
        ON CONFLICT(generation,provider,cache_key) DO NOTHING`,[info,id]);
    } catch {console.warn('Optional movie metadata deferred');}
  }
  return c.json({ saved:accepted,event_version:version });
});
app.get('/api/continue',async c => {
  const rows = await c.get('db').query(`SELECT m.slug,m.name,m.poster_url,m.year,p.*
    FROM (SELECT w.*,row_number() OVER (PARTITION BY movie_id ORDER BY updated_at DESC,id DESC) AS rank
      FROM watch_progress w WHERE profile_id=$1 AND NOT completed) p JOIN movies m ON m.id=p.movie_id
    WHERE p.rank=1 ORDER BY p.updated_at DESC LIMIT 30`,[c.get('account')!.profile_id]);
  return c.json({ items:rows.map(row => ({ ...movieJson(row),progress:progressJson(row) })) });
});
app.notFound(c => c.json({ detail:'Not Found' },404));

export default {
  async fetch(request: Request,env: Env,ctx: ExecutionContext): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path !== '/api' && !path.startsWith('/api/')) return env.ASSETS.fetch(request);
    return app.fetch(request,env,ctx);
  },
} satisfies ExportedHandler<Env>;
