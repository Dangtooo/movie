import { describe,it,expect,beforeAll,afterAll } from 'vitest';
import { Client } from 'pg';
import { spawn,spawnSync,type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import worker from '../src/index';
import type { Env } from '../src/types';
import { tokenHash } from '../src/passwords';

const inputUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!inputUrl)('Worker API on an isolated PostgreSQL database',() => {
  let admin: Client, db: Client, helper: ChildProcess, env: Env;
  const root = resolve('..'); const name = 'test_cf_'+crypto.randomUUID().replaceAll('-','');
  const port = 18789;
  let firstCookie = '', secondCookie = '', firstId = '', detail: any;
  const python = process.env.CINEVO_TEST_PYTHON ?? resolve(root,process.platform==='win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
  const sourceCalls: any[]=[];
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil:(p:Promise<unknown>) => pending.push(p),passThroughOnException:() => {},props:{} } as unknown as ExecutionContext;
  async function request(path: string,options: { method?: string; body?: any; cookie?: string; identity?: string; headers?: Record<string,string> }={}) {
    const headers: Record<string,string> = { 'Content-Type':'application/json',...options.headers };
    if (options.cookie) headers.Cookie=options.cookie;
    if (options.identity) headers['X-Cinevo-Identity']=options.identity;
    const response = await worker.fetch(new Request('https://cinevo.test/api'+path,{
      method:options.method ?? (options.body ? 'POST':'GET'),headers,body:options.body===undefined ? undefined : JSON.stringify(options.body),
    }),env,ctx);
    await Promise.all(pending.splice(0));
    return response;
  }
  const cookie = (r: Response) => r.headers.get('Set-Cookie')!.split(';')[0];
  beforeAll(async () => {
    if (!existsSync(python)) throw Error('Set CINEVO_TEST_PYTHON to the native backend Python interpreter.');
    const url = new URL(inputUrl!.replace('postgresql+psycopg:','postgresql:'));
    admin=new Client({connectionString:url.toString()}); await admin.connect();
    await admin.query('CREATE DATABASE "'+name+'"'); // Never use public tables in the input database.
    url.pathname='/'+name;
    const migrated=spawnSync(python,['-m','alembic','upgrade','head'],{
      cwd:resolve(root,'backend'),env:{...process.env,DATABASE_URL:url.toString().replace('postgresql:','postgresql+psycopg:')},encoding:'utf8',
    });
    if (migrated.status!==0) throw Error('Isolated migration failed: '+migrated.stderr);
    db=new Client({connectionString:url.toString()}); await db.connect();
    helper=spawn(python,['tests/source_server.py',String(port)],{cwd:resolve(root,'cloudflare'),stdio:'ignore'});
    for(let i=0;i<100;i++) {
      try { await fetch('http://127.0.0.1:'+port+'/internal',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({operation:'fold',params:{keyword:'ready'}})}); break; }
      catch { if(i===99) throw Error('Test metadata server did not start'); await delay(100); }
    }
    env={ DB:{connectionString:url.toString()} as Hyperdrive,
      SOURCES:{fetch:async (_url: any,init: any) => {const body=JSON.parse(init.body);if(body.operation==='detail')sourceCalls.push({slug:body.slug,refresh:body.refresh,provider:body.provider});return fetch('http://127.0.0.1:'+port+'/internal',init);}} as Fetcher,
      ASSETS:{fetch:async () => new Response('<html>Cinevo</html>',{headers:{'Content-Type':'text/html'}})} as unknown as Fetcher };
  },30000);
  afterAll(async () => {
    helper?.kill(); await Promise.all(pending); await db?.end();
    if(admin) { await admin.query('DROP DATABASE IF EXISTS "'+name+'" WITH (FORCE)'); await admin.end(); }
  },15000);

  it('serves unchanged assets, health and mandatory auth; unknown API is JSON, not SPA HTML',async () => {
    expect(await (await worker.fetch(new Request('https://cinevo.test/'),env,ctx)).text()).toContain('Cinevo');
    expect(await (await request('/health')).json()).toEqual({status:'ok'});
    for(const path of ['/movies','/movies/phim-thu','/movies/phim-thu/images','/catalogs','/catalog-status','/recommendations','/featured','/discovery','/viewer','/favorites','/continue','/library/phim-thu']) {
      const response=await request(path); expect(response.status,path).toBe(401);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    }
    const missing=await request('/missing'); expect(missing.status).toBe(404);
    expect(missing.headers.get('Content-Type')).toContain('application/json');
  });
  it('blocks cross-origin writes and secret-reflecting validation errors',async () => {
    const body={email:'bad',password:'dont-echo-this-password',name:'X'};
    const bad=await request('/auth/register',{body});
    expect(bad.status).toBe(422); expect(await bad.text()).not.toContain(body.password);
    expect((await request('/auth/logout',{method:'POST',headers:{Origin:'https://evil.test'}})).status).toBe(403);
    const huge=await request('/auth/login',{body:{email:'a@example.com',password:'x'.repeat(9000)}});
    expect(huge.status).toBe(413);
  });
  it('registers two accounts using legacy-compatible hashes and secure opaque sessions',async () => {
    const first=await request('/auth/register',{body:{name:' Người   xem ',email:' FIRST@Example.com ',password:'Password-2026!'}});
    expect(first.status).toBe(201); firstCookie=cookie(first);
    const user=(await first.json() as any).user; firstId=user.id;
    expect(user).toMatchObject({email:'first@example.com',name:'Người xem'});
    expect(first.headers.get('Set-Cookie')).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    const second=await request('/auth/register',{body:{name:'Viewer Two',email:'second@example.com',password:'Password-2026!'}});
    expect(second.status).toBe(201); secondCookie=cookie(second);
    const hashes=await db.query('SELECT password_hash FROM accounts');
    expect(hashes.rows.every(r=>r.password_hash.startsWith('pbkdf2_sha256$600000$'))).toBe(true);
    const sessions=await db.query('SELECT token_hash FROM account_sessions');
    expect(sessions.rows.some(r=>r.token_hash===firstCookie.split('=')[1])).toBe(false);
    const hashed = await tokenHash(firstCookie.split('=')[1]);
    expect(sessions.rows.some(r=>r.token_hash===hashed)).toBe(true);
    const me=await request('/auth/me',{cookie:firstCookie}); expect((await me.json() as any).user.id).toBe(firstId);
  },15000);
  it('keeps favorites isolated, idempotent, and rejects mismatched account identity',async () => {
    const add=()=>request('/favorites/phim-thu',{method:'PUT',cookie:firstCookie,identity:firstId});
    expect((await add()).status).toBe(200); expect((await add()).status).toBe(200);
    expect((await (await request('/favorites',{cookie:firstCookie})).json() as any).items).toHaveLength(1);
    expect((await (await request('/favorites',{cookie:secondCookie})).json() as any).items).toEqual([]);
    expect((await request('/favorites',{cookie:secondCookie,identity:firstId})).status).toBe(409);
    detail=await (await request('/movies/phim-thu',{cookie:firstCookie})).json();
    expect(detail.content).toBe('Nội dung phim'); expect(detail.episodes[0].id).toHaveLength(16);
  });
  it('preserves monotonic event order, newer backward seeks, source clocks and iframe measurements',async () => {
    const save=(version:number,position:number|null,duration?:number)=>request('/progress/phim-thu',{cookie:firstCookie,
      body:{server:detail.episodes[0].id,episode_slug:'1',event_version:version,position,duration}});
    const before=sourceCalls.length;
    expect(await (await save(20,200,1000)).json()).toEqual({saved:true,event_version:20});
    expect(sourceCalls.length).toBe(before); // initial player open reuses the authenticated GET
    expect(await (await save(19,600,1000)).json()).toEqual({saved:false,event_version:19});
    expect(await (await save(20,700,1000)).json()).toEqual({saved:false,event_version:20});
    expect(await (await save(21,100,1000)).json()).toEqual({saved:true,event_version:21});
    expect(await (await save(22,null)).json()).toEqual({saved:true,event_version:22});
    const lib=await (await request('/library/phim-thu',{cookie:firstCookie})).json() as any;
    expect(lib.progress[0]).toMatchObject({position:100,duration:1000,event_version:22,completed:false});
    expect((await (await request('/library/phim-thu',{cookie:secondCookie})).json() as any).progress).toEqual([]);
    expect((await save(23,-1,1000)).status).toBe(422);
    expect((await request('/progress/phim-thu',{cookie:firstCookie,body:{server:'missing',episode_slug:'1'}})).status).toBe(422);
    expect((await request('/progress/phim-thu',{cookie:firstCookie,body:{server:detail.episodes[0].id,episode_slug:'empty'}})).status).toBe(422);
  });
  it('returns one unfinished row per movie, and does not invent iframe playback time',async () => {
    await request('/progress/phim-thu',{cookie:firstCookie,body:{server:detail.episodes[0].id,episode_slug:'2',event_version:30}});
    let items=(await (await request('/continue',{cookie:firstCookie})).json() as any).items;
    expect(items).toHaveLength(1); expect(items[0].progress).toMatchObject({episode_slug:'2',position:0,duration:0});
    await request('/progress/phim-thu',{cookie:firstCookie,body:{server:detail.episodes[0].id,episode_slug:'1',event_version:31,position:999,duration:1000}});
    items=(await (await request('/continue',{cookie:firstCookie})).json() as any).items;
    expect(items).toHaveLength(1); expect(items[0].progress.episode_slug).toBe('2');
  });
  it('preserves merged catalog counts, filters, literal searches, sort and stable supplemental routing',async () => {
    const generation=crypto.randomUUID();
    const tag={name:'Hành động',slug:'hanh-dong'}; const country={name:'Việt Nam',slug:'viet-nam'};
    await db.query("INSERT INTO catalog_state (key,generation,updated_at,stats) VALUES ('active',$1,now(),$2)",
      [generation,{total:3,added:1,complete:false,categories:[tag],countries:[country]}]);
    const entries=[
      {slug:'mua-dem',name:'Mưa Đêm',year:2026,type:'single',included:true,provider:'kk',source:'mua-dem',text:'mua dem night rain'},
      {slug:'phim-co',name:'Phim cũ',year:1960,type:'single',included:true,provider:'kk',source:'phim-co',text:'phim cu'},
      {slug:'film-1234567890abcdef12345678',name:'Phim bổ sung',year:2024,type:'series',included:true,provider:'nc',source:'nc-original',text:'phim bo sung'},
      {slug:'film-ffffffffffffffffffffffff',name:'Không được cộng',year:2026,type:'single',included:false,provider:'nc',source:'duplicate',text:'khong duoc cong'},
    ];
    for (const e of entries) {
      await db.query(`INSERT INTO catalog_entries (generation,provider,source_slug,public_slug,included,payload,
        search_text,movie_type,year,categories,countries,modified_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now())`,
        [generation,e.provider,e.source,e.slug,e.included,{slug:e.slug,name:e.name,year:e.year,type:e.type,category:[tag],country:[country]},
          e.text,e.type,e.year,'|hanh-dong|','|viet-nam|']);
    }
    const list=await (await request('/movies?limit=2&sort_field=year&sort_type=asc',{cookie:firstCookie})).json() as any;
    expect(list.pagination).toEqual({currentPage:1,totalPages:2,totalItems:3,totalItemsPerPage:2});
    expect(list.items.map((m:any)=>m.slug)).toEqual(['phim-co','film-1234567890abcdef12345678']);
    expect(list.items[0]).not.toHaveProperty('_import_status');
    const find=await (await request('/movies?keyword='+encodeURIComponent('MƯA ĐÊM')+'&category=hanh-dong&country=viet-nam&year=2026',{cookie:firstCookie})).json() as any;
    expect(find.items.map((m:any)=>m.slug)).toEqual(['mua-dem']);
    expect((await (await request('/movies?keyword=_',{cookie:firstCookie})).json() as any).pagination.totalItems).toBe(0);
    expect((await (await request('/movies?type=phim-bo',{cookie:firstCookie})).json() as any).pagination.totalItems).toBe(1);
    expect((await (await request('/movies?year=1960',{cookie:firstCookie})).json() as any).items[0].slug).toBe('phim-co');
    for(const query of ['page=0','limit=65','year=1800','sort_type=sql','category=%25'])
      expect((await request('/movies?'+query,{cookie:firstCookie})).status).toBe(422);
    expect(await (await request('/catalogs',{cookie:firstCookie})).json()).toEqual({categories:[tag],countries:[country]});
    const supplemental=await (await request('/movies/film-1234567890abcdef12345678',{cookie:firstCookie})).json() as any;
    expect(supplemental.slug).toBe('film-1234567890abcdef12345678'); expect(supplemental.name).toBe('Phim bổ sung');
    expect(supplemental.episodes[0].id).not.toBe(detail.episodes[0].id);
    expect(await (await request('/movies/film-1234567890abcdef12345678/images',{cookie:firstCookie})).json()).toEqual({backdrops:[]});
  });
  it('serves precomputed homepage recommendations and safely falls back before the first job',async()=>{
    expect(await (await request('/recommendations',{cookie:firstCookie})).json()).toMatchObject({ready:false,hero:[]});
    const snapshot={ready:true,hero:[{slug:'fresh',name:'Fresh',year:2026}],selection:'editorial'};
    await db.query("INSERT INTO catalog_state(key,generation,updated_at,stats) VALUES('home',$1,now(),$2)",[crypto.randomUUID(),snapshot]);
    expect(await (await request('/recommendations',{cookie:firstCookie})).json()).toEqual(snapshot);
  });
  it('reads detail and hero metadata only from DB, preserving hidden NC routing without playback URLs',async()=>{
    const id='film-ffffffffffffffffffffffff',before=sourceCalls.length;
    expect((await request('/movies/'+id+'/info')).status).toBe(401);
    const read=async()=>await (await request('/movies/'+id+'/info',{cookie:firstCookie})).json() as any;
    expect(await read()).toMatchObject({provider:'nc',sourceSlug:'duplicate',slug:id,infoReady:false});
    await db.query(`INSERT INTO catalog_cache(generation,provider,cache_key,payload,updated_at)
      VALUES('movie-info-v1','nc','duplicate',$1,now()),('movie-info-v1','kk','mua-dem',$1,now())`,
      [{ready:true,content:'Story',actor:['A'],episodes:[{unsafe:true}],backdrops:[{url:'https://images.test/bg.jpg'}]}]);
    const info=await read();expect(info).toMatchObject({content:'Story',actor:['A'],infoReady:true});
    expect(info).not.toHaveProperty('episodes');expect(info).not.toHaveProperty('backdrops');
    await db.query(`UPDATE catalog_state SET stats=$1 WHERE key='home'`,[{ready:true,hero:[{slug:'mua-dem'}]}]);
    const home=await (await request('/recommendations',{cookie:firstCookie})).json() as any;
    expect(home.hero[0].backdrops).toHaveLength(1);expect(home.hero[0]).not.toHaveProperty('episodes');
    expect((await request('/movies/missing/info',{cookie:firstCookie})).status).toBe(404);
    expect(sourceCalls.length).toBe(before);
  });
  it('persists only trusted descriptive fields from first progress validation',async()=>{
    const body={server:detail.episodes[0].id,episode_slug:'1',event_version:200};
    expect((await request('/progress/phim-co',{cookie:firstCookie,body})).status).toBe(200);
    const info=await (await request('/movies/phim-co/info',{cookie:firstCookie})).json();
    expect(info).toMatchObject({infoReady:true,content:'Nội dung phim'});
    const row=(await db.query("SELECT payload FROM catalog_cache WHERE generation='movie-info-v1' AND cache_key='phim-co'")).rows[0];
    expect(row.payload).not.toHaveProperty('episodes');
    expect(JSON.stringify(row.payload)).not.toContain('cdn.test');
  });
  it('refreshes episode metadata on watch and lazily enriches a supplemental card only once',async()=>{
    await request('/movies/phim-thu?refresh=1',{cookie:firstCookie});
    expect(sourceCalls.at(-1)).toMatchObject({slug:'phim-thu',refresh:true});
    await db.query(`UPDATE catalog_entries SET payload=jsonb_set(payload::jsonb,'{_index_partial}','true')::json
      WHERE source_slug='nc-original'`);
    await db.query(`UPDATE catalog_state SET stats=jsonb_set(stats::jsonb,'{unclassified}','1')::json WHERE key='active'`);
    const movie=await (await request('/movies/film-1234567890abcdef12345678?refresh=1',{cookie:firstCookie})).json() as any;
    expect(sourceCalls.at(-1)).toMatchObject({slug:'nc-original',provider:'nc',refresh:true});
    expect(movie.slug).toBe('film-1234567890abcdef12345678');
    const row=(await db.query("SELECT payload,categories FROM catalog_entries WHERE source_slug='nc-original'")).rows[0];
    expect(row.payload._index_partial).toBe(false);expect(row.categories).toContain('|hanh-dong|');
    expect(row.payload).not.toHaveProperty('episodes');
    expect((await db.query("SELECT stats FROM catalog_state WHERE key='active'")).rows[0].stats.unclassified).toBe(0);
    await request('/movies/film-1234567890abcdef12345678',{cookie:firstCookie});
    expect((await db.query("SELECT stats FROM catalog_state WHERE key='active'")).rows[0].stats.unclassified).toBe(0);
  });
  it('only claims an importer is running while its heartbeat is fresh',async () => {
    const generation=crypto.randomUUID();
    await db.query("INSERT INTO catalog_state (key,generation,updated_at,stats) VALUES ('runner',$1,now(),$2)",
      [generation,{syncing:true,phase:'matching',completed:20,total:50}]);
    let status=await (await request('/catalog-status',{cookie:firstCookie})).json() as any;
    expect(status).toMatchObject({syncing:true,phase:'matching',ready:true,complete:false,totalMovies:3,addedMovies:1});
    await db.query("UPDATE catalog_state SET updated_at=now()-interval '2 minutes' WHERE key='runner'");
    status=await (await request('/catalog-status',{cookie:firstCookie})).json() as any;
    expect(status.syncing).toBe(false);
  });
  it('uses provider metadata and ignores a retained TMDB cache without changing public IDs',async()=>{
    const slug='film-1234567890abcdef12345678';
    const row=(await db.query("SELECT payload FROM catalog_entries WHERE source_slug='nc-original'")).rows[0];
    await db.query("UPDATE catalog_entries SET payload=$1 WHERE source_slug='nc-original'",
      [{...row.payload,_tmdb_canonical:true,_index_partial:true,tmdb_type:'movie',tmdb_id:'900',tmdb_season:null}]);
    await db.query('INSERT INTO tmdb_items(media_type,tmdb_id,season,payload,updated_at) VALUES($1,$2,$3,$4,now())',
      ['movie','900',-1,{name:'TMDB Canonical',content:'TMDB overview',actor:['Official actor'],tmdb_type:'movie',tmdb_id:'900'}]);
    const movie=await (await request('/movies/'+slug,{cookie:firstCookie})).json() as any;
    expect(movie).toMatchObject({slug,name:'Phim bổ sung',content:'',actor:[]});
    expect(movie.name).not.toBe('TMDB Canonical');
    expect(movie.episodes[0].server_data[0].link_m3u8).toBeTruthy();
    expect(sourceCalls.at(-1)).toMatchObject({slug:'nc-original',provider:'nc'});
  });
  it('does not turn an importer cooldown into a web detail outage',async()=>{
    const until=new Date(Date.now()+21600000).toISOString();
    await db.query("INSERT INTO catalog_state(key,generation,updated_at,stats) VALUES('ingest:nc','test',now(),$1),('source:nc','nc',now(),$2)",
      [{phase:'backfill',next_page:18},{cooldown_until:until,consecutive_errors:1,last_error_status:403}]);
    await db.query(`INSERT INTO source_items(provider,slug,payload,kind,tmdb_type,tmdb_id,imdb_id,norm_slug,norm_title,norm_origin_title,status,first_seen,last_seen,tmdb_status)
      VALUES('nc','staged','{}','','','','','staged','staged','','pending',now(),now(),'pending')`);
    const status=await (await request('/catalog-status',{cookie:firstCookie})).json() as any;
    expect(status.cooldown.nc).toMatchObject({active:true,last_error_status:403});
    expect(status.providers.nc.next_page).toBe(18);expect(status.tmdb).toEqual({enabled:false});
    const before=sourceCalls.length;
    const healthy=await request('/movies/film-1234567890abcdef12345678?refresh=1',{cookie:firstCookie});
    expect(healthy.status).toBe(200);expect(sourceCalls.length).toBe(before+1);
    await db.query("UPDATE catalog_state SET stats=$1 WHERE key='source:edge-detail:nc'",[{cooldown_until:until,last_error_status:403}]);
    const blocked=await request('/movies/film-1234567890abcdef12345678?refresh=1',{cookie:firstCookie});
    expect(blocked.status).toBe(503);expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(sourceCalls.length).toBe(before+1);
    const after=await (await request('/catalog-status',{cookie:firstCookie})).json() as any;
    expect(after.cooldown.nc.active).toBe(true);expect(after.detailCooldown.nc.active).toBe(true);
    await db.query("DELETE FROM catalog_state WHERE key IN ('ingest:nc','source:nc','source:edge-detail:nc')");
  });
  it('persists genuine edge 403 cooldown with Retry-After without blocking the other source',async()=>{
    const original=env.SOURCES;let calls=0;
    env.SOURCES={fetch:async(url:any,init:any)=>{
      if(JSON.parse(init.body).provider==='nc'){calls++;return new Response(JSON.stringify({detail:'Máy chủ nguồn đang chặn truy cập. Vui lòng thử lại sau hoặc chọn nguồn khác.'}),{
        status:503,headers:{'Content-Type':'application/json','X-Cinevo-Upstream-Status':'403','Retry-After':'25000'}});}
      return original.fetch(url,init);
    }} as Fetcher;
    try {
      const first=await request('/movies/film-1234567890abcdef12345678?refresh=1',{cookie:firstCookie});
      expect(first.status).toBe(503);expect(first.headers.has('X-Cinevo-Upstream-Status')).toBe(false);
      const second=await request('/movies/film-1234567890abcdef12345678?refresh=1',{cookie:firstCookie});
      expect(second.status).toBe(503);expect(Number(second.headers.get('Retry-After'))).toBeGreaterThan(24900);
      expect(calls).toBe(1);
      expect((await request('/movies/mua-dem',{cookie:firstCookie})).status).toBe(200);
      const policy=(await db.query("SELECT stats FROM catalog_state WHERE key='source:edge-detail:nc'")).rows[0].stats;
      expect(policy.last_error_status).toBe(403);
      expect((await db.query("SELECT key FROM catalog_state WHERE key='source:nc'")).rows).toHaveLength(0);
    } finally {env.SOURCES=original;await db.query("DELETE FROM catalog_state WHERE key='source:edge-detail:nc'");}
  });
  it('opens an edge breaker after five transient errors, not after one',async()=>{
    const original=env.SOURCES;let calls=0;
    env.SOURCES={fetch:async()=>{calls++;return new Response(JSON.stringify({detail:'Nguồn phim tạm thời không phản hồi. Vui lòng thử lại.'}),{
      status:503,headers:{'Content-Type':'application/json','X-Cinevo-Upstream-Status':'502'}});}} as unknown as Fetcher;
    try {
      for(let i=0;i<5;i++)expect((await request('/movies/film-1234567890abcdef12345678',{cookie:firstCookie})).status).toBe(503);
      expect(calls).toBe(5);
      const blocked=await request('/movies/film-1234567890abcdef12345678',{cookie:firstCookie});
      expect(blocked.status).toBe(503);expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
      expect(Number(blocked.headers.get('Retry-After'))).toBeLessThan(90);
      const body=await blocked.json() as any;
      expect(body.code).toBe('SOURCE_TEMPORARILY_UNAVAILABLE');expect(body.detail).not.toContain('đang chặn');
      expect(calls).toBe(5);
    } finally {env.SOURCES=original;await db.query("DELETE FROM catalog_state WHERE key='source:edge-detail:nc'");}
  });
  it('recovers old generic six-hour 503 state without clearing genuine access blocks',async()=>{
    const key='source:edge-detail:nc',slug='film-1234567890abcdef12345678';
    const until=new Date(Date.now()+21600000-600000).toISOString();
    await db.query("INSERT INTO catalog_state(key,generation,updated_at,stats) VALUES($1,'old',now()-interval '10 minutes',$2)",
      [key,{cooldown_until:until,last_error_status:503,consecutive_errors:5}]);
    try {
      const before=sourceCalls.length;
      const status=await (await request('/catalog-status',{cookie:firstCookie})).json() as any;
      expect(status.detailCooldown.nc.active).toBe(false);
      expect((await request('/movies/'+slug+'?refresh=1',{cookie:firstCookie})).status).toBe(200);
      expect(sourceCalls.length).toBe(before+1);
      const saved=(await db.query('SELECT stats FROM catalog_state WHERE key=$1',[key])).rows[0].stats;
      expect(saved.cooldown_until).toBeNull();expect(saved.consecutive_errors).toBe(0);
      for(const code of [403,429]) {
        await db.query("UPDATE catalog_state SET stats=$1,updated_at=now()-interval '10 minutes' WHERE key=$2",
          [{cooldown_until:until,last_error_status:code,consecutive_errors:1,policy_version:3,last_retry_after_seconds:21600},key]);
        expect((await request('/movies/'+slug+'?refresh=1',{cookie:firstCookie})).status).toBe(503);
        expect(sourceCalls.length).toBe(before+1);
      }
    } finally {await db.query('DELETE FROM catalog_state WHERE key=$1',[key]);}
  });
  it('honors a transient Retry-After immediately and retains private reason only server-side',async()=>{
    const original=env.SOURCES;let calls=0;
    env.SOURCES={fetch:async()=>{calls++;return new Response(JSON.stringify({detail:'Nguồn phim tạm thời không phản hồi. Vui lòng thử lại.'}),{
      status:503,headers:{'Content-Type':'application/json','Retry-After':'1000','X-Cinevo-Upstream-Status':'503','X-Cinevo-Upstream-Reason':'transport'}});}} as unknown as Fetcher;
    try {
      const first=await request('/movies/film-1234567890abcdef12345678',{cookie:firstCookie});
      expect((await first.json() as any).code).toBe('SOURCE_UPSTREAM_NETWORK');
      expect(first.headers.has('X-Cinevo-Upstream-Reason')).toBe(false);
      const blocked=await request('/movies/film-1234567890abcdef12345678',{cookie:firstCookie});
      expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(990);expect(calls).toBe(1);
      expect((await db.query("SELECT stats FROM catalog_state WHERE key='source:edge-detail:nc'")).rows[0].stats.last_error_reason).toBe('transport');
    } finally {env.SOURCES=original;await db.query("DELETE FROM catalog_state WHERE key='source:edge-detail:nc'");}
  });
  it('uses upstream 429 Retry-After rather than adding a six-hour interactive ban',async()=>{
    const original=env.SOURCES;let calls=0;
    env.SOURCES={fetch:async()=>{calls++;return new Response(JSON.stringify({detail:'Nguồn phim đang giới hạn yêu cầu. Vui lòng thử lại sau.'}),{
      status:503,headers:{'Content-Type':'application/json','Retry-After':'57','X-Cinevo-Upstream-Status':'429'}});}} as unknown as Fetcher;
    try {
      expect((await request('/movies/film-1234567890abcdef12345678',{cookie:firstCookie})).status).toBe(503);
      const blocked=await request('/movies/film-1234567890abcdef12345678',{cookie:firstCookie});
      expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(40);
      expect(Number(blocked.headers.get('Retry-After'))).toBeLessThan(90);expect(calls).toBe(1);
      expect((await blocked.json() as any).code).toBe('SOURCE_RATE_LIMITED');
    } finally {env.SOURCES=original;await db.query("DELETE FROM catalog_state WHERE key='source:edge-detail:nc'");}
  });
  it('saves repeat progress from the same validated account row without source requests',async()=>{
    const original=env.SOURCES;let details=0;
    env.SOURCES={fetch:async(url:any,init:any)=>{
      if(JSON.parse(init.body).operation==='detail'){details++;return new Response(JSON.stringify({detail:'Nguồn phim tạm thời không phản hồi. Vui lòng thử lại.'}),{status:503});}
      return original.fetch(url,init);
    }} as Fetcher;
    try {
      const body={server:detail.episodes[0].id,episode_slug:'1',event_version:50,position:110,duration:1000};
      expect((await request('/progress/phim-thu',{cookie:firstCookie,body})).status).toBe(200);
      expect((await request('/progress/phim-thu',{cookie:firstCookie,body:{...body,event_version:51,position:120}})).status).toBe(200);
      expect(details).toBe(0);
      // Another profile or a never-validated episode cannot borrow the existing row.
      expect((await request('/progress/phim-thu',{cookie:secondCookie,body})).status).toBe(503);
      expect((await request('/progress/phim-thu',{cookie:firstCookie,body:{...body,episode_slug:'unverified'}})).status).toBe(503);
      expect(details).toBe(2);
      const stored=(await request('/library/phim-thu',{cookie:firstCookie}));const lib=await stored.json() as any;
      expect(lib.progress.find((p:any)=>p.episode_slug==='1')).toMatchObject({position:120,event_version:51});
    } finally {env.SOURCES=original;}
  });
  it('bookmarks an indexed card without querying episode metadata',async()=>{
    const before=sourceCalls.length;
    expect((await request('/favorites/mua-dem',{method:'PUT',cookie:firstCookie})).status).toBe(200);
    expect(sourceCalls.length).toBe(before);
    const list=await (await request('/favorites',{cookie:firstCookie})).json() as any;
    expect(list.items.some((m:any)=>m.slug==='mua-dem')).toBe(true);
    await request('/favorites/mua-dem',{method:'DELETE',cookie:firstCookie});
  });
  it('handles duplicate registration races without orphan profiles',async () => {
    const before=Number((await db.query('SELECT count(*) AS n FROM viewer_profiles')).rows[0].n);
    const body={name:'Racing Viewer',email:'race@example.com',password:'Password-2026!'};
    const responses=await Promise.all([request('/auth/register',{body}),request('/auth/register',{body})]);
    expect(responses.map(r=>r.status).sort()).toEqual([201,409]);
    expect(Number((await db.query('SELECT count(*) AS n FROM viewer_profiles')).rows[0].n)).toBe(before+1);
  },15000);
  it('merges legacy guest rows, retires the UUID, and never treats an account profile as a guest',async () => {
    const guest=crypto.randomUUID();
    await db.query('INSERT INTO viewer_profiles(id,retired,created_at) VALUES($1,false,now())',[guest]);
    const movie=(await db.query("SELECT id FROM movies WHERE slug='phim-thu'")).rows[0].id;
    await db.query('INSERT INTO favorites(profile_id,movie_id,created_at) VALUES($1,$2,now())',[guest,movie]);
    await db.query(`INSERT INTO watch_progress(profile_id,movie_id,server,episode_slug,episode_name,event_version,position,duration,completed,updated_at)
      VALUES($1,$2,$3,'1','Tập 1',100,50,1000,false,now())`,[guest,movie,detail.episodes[0].id]);
    const response=await request('/auth/register',{cookie:'viewer='+guest,
      body:{name:'Merged Viewer',email:'merged@example.com',password:'Password-2026!'}});
    expect(response.status).toBe(201);
    const mergedCookie=cookie(response);
    const library=await (await request('/library/phim-thu',{cookie:mergedCookie})).json() as any;
    expect(library.favorite).toBe(true); expect(library.progress[0].position).toBe(50);
    expect((await db.query('SELECT retired FROM viewer_profiles WHERE id=$1',[guest])).rows[0].retired).toBe(true);
    expect((await request('/favorites',{cookie:'viewer='+guest})).status).toBe(401);
    const accountProfile=(await db.query('SELECT profile_id FROM accounts WHERE id=$1',[firstId])).rows[0].profile_id;
    const other=await request('/auth/register',{cookie:'viewer='+accountProfile,
      body:{name:'Safe Viewer',email:'safe@example.com',password:'Password-2026!'}});
    expect(other.status).toBe(201);
    expect((await (await request('/favorites',{cookie:cookie(other)})).json() as any).items).toEqual([]);
    expect((await db.query('SELECT retired FROM viewer_profiles WHERE id=$1',[accountProfile])).rows[0].retired).toBe(false);
  },15000);
  it('keeps persistent database rate limits even for failed passwords',async () => {
    for(let i=0;i<10;i++) expect((await request('/auth/login',{body:{email:'unknown@example.com',password:'wrong'}})).status).toBe(401);
    const blocked=await request('/auth/login',{body:{email:'unknown@example.com',password:'wrong'}});
    expect(blocked.status).toBe(429); expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(Number((await db.query('SELECT max(hits) AS hits FROM auth_rate_limits')).rows[0].hits)).toBeGreaterThanOrEqual(11);
  },25000);
  it('enables RLS with no browser policies on every app table',async () => {
    const tables=await db.query("SELECT relname,relrowsecurity FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN ('accounts','account_sessions','watch_progress','favorites','catalog_entries')");
    expect(tables.rows).toHaveLength(5); expect(tables.rows.every(r=>r.relrowsecurity)).toBe(true);
    expect((await db.query("SELECT * FROM pg_policies WHERE schemaname='public'")).rows).toHaveLength(0);
  });
  it('revokes sessions immediately and rejects stale cookies on private APIs',async () => {
    const old=firstCookie;
    expect((await request('/auth/logout',{method:'POST',cookie:old})).status).toBe(200);
    expect((await request('/favorites',{cookie:old})).status).toBe(401);
    const me=await request('/auth/me',{cookie:old}); expect(await me.json()).toEqual({user:null});
    expect(me.headers.get('Set-Cookie')).toContain('Max-Age=0');
    const login=await request('/auth/login',{body:{email:'first@example.com',password:'Password-2026!'}});
    expect(login.status).toBe(200); firstCookie=cookie(login); expect(firstCookie).not.toBe(old);
    const token=firstCookie.split('=')[1]; const row=await db.query('SELECT * FROM account_sessions WHERE token_hash=$1',[await tokenHash(token)]);
    expect(row.rows).toHaveLength(1);
  },15000);
});
