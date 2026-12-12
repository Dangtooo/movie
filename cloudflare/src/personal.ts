import type { Context } from 'hono';
import type { AppEnv } from './auth';
import { requireAccount } from './auth';
import { source } from './source';
import { jsonBody, slug } from './validation';
import { ApiError } from './types';

// No global movies, ingest or catalog tables in this database. The authenticated
// profile owns every item. The private binding validates inputs without provider I/O.
export async function personal(c: Context<AppEnv>) {
  await requireAccount(c,true);
  const db=c.get('db'),profile=c.get('account')!.profile_id;
  const path=c.req.path.slice(5).split('/'),method=c.req.method;
  if(path.length===1 && method==='GET') {
    if(path[0]==='viewer')return c.json({guest:false});
    if(path[0]==='favorites') {
      const rows=await db.query(`SELECT kind,value FROM cinevo_personal WHERE profile_id=$1
        AND kind IN ('saved','likes') ORDER BY updated_at DESC,slug`,[profile]);
      return c.json({items:rows.filter(r=>r.kind==='saved').map(r=>r.value),likes:rows.filter(r=>r.kind==='likes').map(r=>r.value)});
    }
    if(path[0]==='continue') {
      const rows=await db.query(`SELECT value FROM cinevo_personal WHERE profile_id=$1 AND kind='history' ORDER BY updated_at DESC,slug`,[profile]);
      return c.json({items:rows.map(r=>r.value).filter(v=>!v.progress.completed)});
    }
  }
  if(path.length===2 && ['library','progress','favorites','likes'].includes(path[0])) {
    const id=slug(path[1]);
    if(path[0]==='library' && method==='GET') {
      const rows=await db.query(`SELECT kind,value FROM cinevo_personal WHERE profile_id=$1 AND slug=$2 AND kind IN ('saved','history')`,[profile,id]);
      return c.json({favorite:rows.some(r=>r.kind==='saved'),progress:rows.filter(r=>r.kind==='history').map(r=>r.value.progress)});
    }
    const kind=path[0]==='progress'?'history':path[0]==='likes'?'likes':'saved';
    if(path[0]!=='library' && method==='DELETE' && kind!=='history') {
      await db.query('DELETE FROM cinevo_personal WHERE profile_id=$1 AND kind=$2 AND slug=$3',[profile,kind,id]);
      return c.json({favorite:false});
    }
    if(path[0]!=='library' && method===(kind==='history'?'POST':'PUT')) {
      const value=await source(c.env,{operation:'personal_input',slug:id,params:await jsonBody(c.req.raw)});
      if(Boolean(value.progress)!==(kind==='history'))throw new ApiError(422,'Thông tin không hợp lệ.');
      const [result]=await db.query('SELECT cinevo_save($1,$2,$3::jsonb) AS saved',[profile,kind,value]);
      return c.json(kind==='history'?{saved:result.saved,event_version:value.progress.event_version}:{favorite:true});
    }
  }
  throw new ApiError(404,'Không tìm thấy tài nguyên.');
}
