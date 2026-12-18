import { expect, it } from 'vitest';
import { Client } from 'pg';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import worker from '../src/index';
import type { Env } from '../src/types';

// Explicitly opt in with a disposable personal test DB. Never run on the supplied legacy DB.
const url=process.env.TEST_PERSONAL_DATABASE_URL;
it.skipIf(!url)('runs account, collection and resume operations without a catalog',async()=>{
  if(!new URL(url!).pathname.startsWith('/test_personal_'))throw Error('Expected a disposable test_personal_ database');
  const db=new Client({connectionString:url});await db.connect();
  const python=process.env.CINEVO_TEST_PYTHON??resolve('..',process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python');
  const helper=spawn(python,['tests/source_server.py','18790'],{stdio:'ignore'});
  const endpoint='http://127.0.0.1:18790/internal';
  try{
    await db.query(readFileSync('../backend/personal.sql','utf8'));
    for(let i=0;i<100;i++){try{await fetch(endpoint);break;}catch{await delay(100);}}
    const env={PERSONAL_ONLY:'true',DB:{connectionString:url},SOURCES:{fetch:async (_:string,init:RequestInit)=>{
      expect(['credentials','personal_input']).toContain(JSON.parse(String(init.body)).operation);
      return fetch(endpoint,init);
    }}} as unknown as Env;
    const pending:Promise<unknown>[]=[];
    const ctx={waitUntil:(p:Promise<unknown>)=>pending.push(p)} as unknown as ExecutionContext;
    let cookie='',identity='',password='';
    async function request(path:string,method='GET',body?:object){
      const r=await worker.fetch(new Request('https://cinevo.test/api/'+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json','X-Cinevo-Identity':identity},body:JSON.stringify(body)}),env,ctx);
      await Promise.all(pending.splice(0));return r;
    }
    async function register(){
      cookie='';identity='';password=crypto.randomUUID()+'Aa1';
      const r=await request('auth/register','POST',{email:crypto.randomUUID()+'@example.com',name:'Test',password});
      expect(r.status).toBe(201);identity=(await r.json() as {user:{id:string}}).user.id;cookie=r.headers.get('Set-Cookie')!.split(';')[0];
    }
    expect((await request('favorites')).status).toBe(401);
    await register();expect((await request('movies')).status).toBe(404);
    const movie={name:'Film',provider:'kk',sourceSlug:'film'};
    expect((await request('favorites/film','PUT',{movie})).status).toBe(200);
    expect((await request('likes/film','PUT',{movie})).status).toBe(200);
    expect((await request('likes/wrong','PUT',{movie})).status).toBe(422);
    const progress={movie,server:'abcd1234abcd1234',episode_slug:'1',episode_name:'Tập 1',event_version:2,position:24,duration:100};
    expect(await (await request('progress/film','POST',progress)).json()).toMatchObject({saved:true});
    expect(await (await request('progress/film','POST',{...progress,event_version:1,position:0})).json()).toMatchObject({saved:false});
    expect(await (await request('library/film')).json()).toMatchObject({favorite:true,progress:[{position:24}]});
    const first={cookie,identity,password};
    await register();expect(await (await request('favorites')).json()).toEqual({items:[],likes:[]});
    expect(await (await request('continue')).json()).toEqual({items:[]});
    const other={cookie,identity};
    cookie=first.cookie;
    expect((await request('auth/account','DELETE',{password:first.password})).status).toBe(409);
    identity=first.identity;
    expect((await request('auth/account','DELETE',{password:'incorrect'})).status).toBe(403);
    const profile=(await db.query('SELECT profile_id FROM accounts WHERE id=$1',[identity])).rows[0].profile_id;
    expect((await request('auth/account','DELETE',{password:first.password})).status).toBe(200);
    expect((await request('favorites')).status).toBe(401);
    for(const [table,key,value] of [['viewer_profiles','id',profile],['accounts','id',identity],['account_sessions','account_id',identity],['cinevo_personal','profile_id',profile]]){
      expect((await db.query('SELECT 1 FROM '+table+' WHERE '+key+'=$1',[value])).rows).toHaveLength(0);
    }
    cookie=other.cookie;identity=other.identity;
    expect((await request('favorites')).status).toBe(200);
  }finally{helper.kill();await db.end();}
},30000);
