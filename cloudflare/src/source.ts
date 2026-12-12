import { ApiError, type Env, type Row } from './types';
import type { Database } from './db';
import { compactCard } from './cards';
import { detailPolicy } from './source-policy';

export async function source(env: Env, body: Row): Promise<any> {
  let response:Response;
  try { response = await env.SOURCES.fetch('https://sources.internal/internal', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }); } catch {
    const error=new ApiError(503,'Nguồn phim tạm thời không phản hồi. Vui lòng thử lại.');
    error.code='SOURCE_SERVICE_UNAVAILABLE';throw error;
  }
  if (!response.ok) {
    let detail = 'Nguồn phim tạm thời không phản hồi. Vui lòng thử lại.';
    try { const data = await response.json() as Row; if (typeof data.detail === 'string') detail = data.detail; } catch {}
    const retry = response.headers.get('Retry-After');
    const error=new ApiError(response.status, detail, retry ? { 'Retry-After': retry } : {});
    const upstream=Number(response.headers.get('X-Cinevo-Upstream-Status'));
    if(upstream>=400&&upstream<=599)error.upstreamStatus=upstream;
    const reason=response.headers.get('X-Cinevo-Upstream-Reason');
    if(reason&&['transport','invalid_response','http'].includes(reason))error.upstreamReason=reason;
    error.code=upstream===403?'SOURCE_ACCESS_BLOCKED':upstream===429?'SOURCE_RATE_LIMITED':
      reason==='transport'?'SOURCE_UPSTREAM_NETWORK':reason==='invalid_response'?'SOURCE_UPSTREAM_RESPONSE_INVALID':'SOURCE_DETAIL_UNAVAILABLE';
    throw error;
  }
  return response.json();
}
export async function state(db: Database, key = 'active'): Promise<Row | undefined> {
  return (await db.query('SELECT generation, updated_at, stats FROM catalog_state WHERE key=$1', [key]))[0];
}
export async function lookup(db: Database, slug: string) {
  return (await db.query(`SELECT provider, source_slug, generation, payload FROM catalog_entries
    WHERE generation=(SELECT generation FROM catalog_state WHERE key='active') AND public_slug=$1 LIMIT 1`, [slug]))[0];
}
export async function detail(env: Env, db: Database, slug: string, refresh=false) {
  const location = await lookup(db, slug);
  const active = location?.provider === 'nc' || !location ? await state(db) : undefined;
  const result = await detailPolicy(db,location?.provider,()=>source(env, { operation: 'detail', refresh, slug: location?.source_slug ?? slug,
    provider: location?.provider ?? '', categories: active?.stats.categories ?? [], countries: active?.stats.countries ?? [] }));
  if (location?.provider==='nc' && location.payload?._index_partial) {
    try {
      const folded=await source(env,{operation:'fold',params:{keyword:result.name+' '+result.origin_name}});
      await db.transaction(async () => {
        // Same lock order as the indexer: active state first, then its catalog row.
        const active=(await db.query("SELECT generation FROM catalog_state WHERE key='active' FOR UPDATE"))[0];
        if(active?.generation!==location.generation)return;
        const rows=await db.query(`UPDATE catalog_entries SET payload=$1,movie_type=$2,year=$3,
          categories=$4,countries=$5,search_text=$6 WHERE generation=$7 AND provider='nc' AND source_slug=$8
          AND (payload->>'_index_partial')='true' RETURNING included`,
          [{...compactCard({...result,slug}),...Object.fromEntries(Object.entries(location.payload).filter(([k])=>k.startsWith('_'))),_index_partial:false,_index_unclassified:!(result.type&&result.category?.length&&result.country?.length)},
           result.type,result.year,'|'+result.category.map((t:Row)=>t.slug).join('|')+'|',
           '|'+result.country.map((t:Row)=>t.slug).join('|')+'|',folded.value,location.generation,location.source_slug]);
        if(rows[0]?.included&&result.type&&result.category?.length&&result.country?.length)await db.query(`UPDATE catalog_state SET stats=jsonb_set(stats::jsonb,'{unclassified}',
          to_jsonb(greatest(0,coalesce((stats->>'unclassified')::int,0)-1)))::json WHERE key='active' AND generation=$1`,[location.generation]);
      });
    } catch { console.warn('Catalog metadata enrichment deferred'); }
  }
  return { ...result, slug }; // Description/artwork/episodes all come from the provider.
}
export function movieJson(movie: Row) {
  return { slug: movie.slug, name: movie.name, poster_url: movie.poster_url, year: movie.year };
}
export function progressJson(progress: Row) {
  return Object.fromEntries(['server', 'episode_slug', 'episode_name', 'position', 'duration',
    'completed', 'updated_at', 'event_version'].map(k => [k, k === 'event_version' ? Number(progress[k]) : progress[k]]));
}
export async function storeMovie(db: Database, movie: Row): Promise<Row> {
  return (await db.query(`INSERT INTO movies (source_id,slug,name,poster_url,year,updated_at)
    VALUES ($1,$2,$3,$4,$5,now()) ON CONFLICT (slug) DO UPDATE SET
    source_id=EXCLUDED.source_id,name=EXCLUDED.name,poster_url=EXCLUDED.poster_url,
    year=EXCLUDED.year,updated_at=EXCLUDED.updated_at RETURNING *`,
    [movie.source_id, movie.slug, movie.name, movie.poster_url, movie.year]))[0];
}
