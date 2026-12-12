import type { Database } from './db';
import { ApiError, type Row } from './types';

const blocked='Máy chủ nguồn đang chặn truy cập. Vui lòng thử lại sau hoặc chọn nguồn khác.';
const temporary='Nguồn phim tạm thời không phản hồi. Vui lòng thử lại sau ít phút.';
function retrySeconds(value: string | undefined, at: number) {
  if(!value)return 0;
  const number=Number(value);
  if(Number.isFinite(number))return Math.max(0,number);
  const date=Date.parse(value);return Number.isFinite(date)?Math.max(0,(date-at)/1000):0;
}
function transientDelay(failures:number) {
  return Math.min(300,30*2**Math.min(4,Math.max(0,failures-5)));
}
export function detailCooldown(stats:Row,updatedAt:Date|string|undefined) {
  const recorded=Date.parse(stats.cooldown_until??'');
  if(!Number.isFinite(recorded))return 0;
  const code=Number(stats.cooldown_status??stats.last_error_status);
  if(code===403||stats.policy_version>=3)return recorded;
  const updated=updatedAt instanceof Date?updatedAt.getTime():Date.parse(updatedAt??'');
  if(code===429) {
    // Old interactive policy replaced every Retry-After with at least six hours.
    // Keep known/explicit longer limits; an unknown old default gets a conservative
    // ten-minute recovery window, not repeated immediate retries.
    if(stats.last_retry_after_seconds!=null||!Number.isFinite(updated)||recorded-updated>21660000)return recorded;
    return Math.min(recorded,updated+600000);
  }
  if(stats.policy_version===2||!(code>=500&&code<=599))return recorded;
  // v1 classified five generic 503s as a six-hour access block. Reinterpret
  // only that old default; real 403/429 and explicitly longer waits stay intact.
  if(!Number.isFinite(updated)||recorded-updated>21601000)return recorded;
  return Math.min(recorded,updated+300000);
}
function deferred(stats:Row,until:number) {
  const code=Number(stats.cooldown_status??stats.last_error_status);
  const message=code===429?'Nguồn phim đang giới hạn yêu cầu. Vui lòng thử lại.':code===403?blocked:temporary;
  const error=new ApiError(503,message,{'Retry-After':String(Math.max(1,Math.ceil((until-Date.now())/1000)))});
  error.code=code===403?'SOURCE_ACCESS_BLOCKED':code===429?'SOURCE_RATE_LIMITED':'SOURCE_TEMPORARILY_UNAVAILABLE';
  return error;
}

// The collector and the bound detail service have independent breakers.
export async function detailPolicy<T>(db: Database,provider: string | undefined,operation:()=>Promise<T>):Promise<T> {
  if(!['kk','nc'].includes(provider??''))return operation();
  const key='source:edge-detail:'+provider;
  const previous=(await db.query('SELECT stats,updated_at FROM catalog_state WHERE key=$1',[key]))[0];
  const until=detailCooldown(previous?.stats??{},previous?.updated_at);
  if(until>Date.now())throw deferred(previous.stats,until);
  async function record(error?:ApiError) {
    await db.transaction(async()=>{
      await db.query(`INSERT INTO catalog_state(key,generation,updated_at,stats) VALUES($1,$2,now(),$3)
        ON CONFLICT(key) DO NOTHING`,[key,'edge-detail:'+provider,{}]);
      const row=(await db.query('SELECT stats,updated_at FROM catalog_state WHERE key=$1 FOR UPDATE',[key]))[0];
      const values:Row={...row.stats};
      const activeUntil=detailCooldown(values,row.updated_at);
      values.operations_total=Number(values.operations_total??0)+1;
      // Materialize the effective old-policy expiry before marking this v2.
      values.cooldown_until=activeUntil>Date.now()?new Date(activeUntil).toISOString():null;
      if(!error)values.consecutive_errors=0;
      else {
        const code=error.upstreamStatus??error.status;
        const failures=Number(values.consecutive_errors??0)+1;
        values.consecutive_errors=failures;values.last_error_status=code;
        values.last_error_message=error.message;
        values.last_error_reason=error.upstreamReason??error.code??'unknown';
        const retry=retrySeconds(error.headers['Retry-After'],Date.now());
        values.last_retry_after_seconds=retry;
        if([403,429].includes(code)||failures>=5||retry>0) {
          const delay=code===403?21600:code===429?(retry>0?0:60):failures>=5?transientDelay(failures):0;
          const nextUntil=Date.now()+1000*Math.max(delay,retry);
          if(nextUntil>=activeUntil)values.cooldown_status=code;
          values.cooldown_until=new Date(Math.max(activeUntil,nextUntil)).toISOString();
        }
      }
      values.policy_version=3;
      // A concurrent in-flight success cannot clear an active access block.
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
