import type { Database } from './db';
import { ApiError, type Row } from './types';

const blocked='Máy chủ nguồn đang chặn truy cập. Vui lòng thử lại sau hoặc chọn nguồn khác.';
function retrySeconds(value: string | undefined, at: number) {
  if(!value)return 0;
  const number=Number(value);
  if(Number.isFinite(number))return Math.max(0,number);
  const date=Date.parse(value);return Number.isFinite(date)?Math.max(0,(date-at)/1000):0;
}

// A GitHub collector and the bound Cloudflare detail service are different
// request contexts. Never infer an edge outage from the collector's breaker.
export async function detailPolicy<T>(db: Database,provider: string | undefined,operation:()=>Promise<T>):Promise<T> {
  if(!['kk','nc'].includes(provider??''))return operation();
  const key='source:edge-detail:'+provider;
  const previous=(await db.query('SELECT stats FROM catalog_state WHERE key=$1',[key]))[0]?.stats??{};
  const until=Date.parse(previous.cooldown_until??'');
  if(until>Date.now())throw new ApiError(503,blocked,{'Retry-After':String(Math.max(1,Math.ceil((until-Date.now())/1000)))});
  async function record(error?:ApiError) {
    await db.transaction(async()=>{
      await db.query(`INSERT INTO catalog_state(key,generation,updated_at,stats) VALUES($1,$2,now(),$3)
        ON CONFLICT(key) DO NOTHING`,[key,'edge-detail:'+provider,{}]);
      const row=(await db.query('SELECT stats FROM catalog_state WHERE key=$1 FOR UPDATE',[key]))[0];
      const values:Row={...row.stats};
      values.operations_total=Number(values.operations_total??0)+1;
      if(!error)values.consecutive_errors=0;
      else {
        const code=error.upstreamStatus??error.status;
        const failures=Number(values.consecutive_errors??0)+1;
        values.consecutive_errors=failures;values.last_error_status=code;
        if([403,429].includes(code)||failures>=5)values.cooldown_until=new Date(Date.now()+1000*Math.max(
          21600,retrySeconds(error.headers['Retry-After'],Date.now()))).toISOString();
      }
      // Do not clear an active cooldown after a concurrent in-flight success.
      await db.query('UPDATE catalog_state SET stats=$1,updated_at=now() WHERE key=$2',[values,key]);
    });
  }
  let result:T;
  try { result=await operation(); }
  catch(error) {
    if(error instanceof ApiError) {
      if(error.status>=500||[403,429].includes(error.status))await record(error);
      else if(error.status===404)await record();
    }
    throw error;
  }
  await record();return result;
}
