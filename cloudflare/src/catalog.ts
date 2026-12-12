import type { Database } from './db';
import { source, state } from './source';
import type { Env, Row } from './types';
import { listingParams } from './validation';
import { card } from './cards';
import { detailCooldown as detailCooldownUntil } from './source-policy';

const types: Record<string,string> = { 'phim-le':'single','phim-bo':'series','hoat-hinh':'hoathinh','tv-shows':'tvshows' };
const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&');

export async function listing(env: Env, db: Database, url: URL) {
  const p = listingParams(url);
  const active = await state(db);
  if (!active) return source(env, { operation:'listing',params:p });
  const params: unknown[] = [active.generation];
  const where = ['generation=$1','included=true'];
  const condition = (sql: string, value: unknown) => { params.push(value); where.push(sql.replace('?', '$' + params.length)); };
  if (p.type) condition('movie_type=?',types[p.type]);
  if (p.category) condition("categories LIKE ? ESCAPE '\\'",'%|' + escapeLike(p.category) + '|%');
  if (p.country) condition("countries LIKE ? ESCAPE '\\'",'%|' + escapeLike(p.country) + '|%');
  if (p.year) condition('year=?',p.year);
  if (p.keyword) {
    const { value } = await source(env,{ operation:'fold',params:{ keyword:p.keyword } });
    for (const word of value.split(' ').filter(Boolean)) condition("search_text LIKE ? ESCAPE '\\'",'%' + escapeLike(word) + '%');
  }
  const predicate = where.join(' AND ');
  const [{ total }] = await db.query('SELECT count(*) AS total FROM catalog_entries WHERE ' + predicate,params);
  // Only these fixed identifiers/directions enter SQL; all user values are parameters.
  const column = p.sort_field === 'year' ? 'year' : p.sort_field === '_id' ? 'public_slug' : 'modified_at';
  const direction = p.sort_type === 'asc' ? 'ASC' : 'DESC';
  const rows = await db.query(`SELECT payload FROM catalog_entries WHERE ${predicate}
    ORDER BY ${column} ${direction} NULLS LAST,public_slug ASC LIMIT $${params.length+1} OFFSET $${params.length+2}`,
    [...params,p.limit,(p.page-1)*p.limit]);
  return { items:rows.map(row => card(row.payload)),pagination:{ currentPage:p.page,totalPages:Math.ceil(Number(total)/p.limit),
    totalItems:Number(total),totalItemsPerPage:p.limit } };
}
export async function catalogs(env: Env, db: Database) {
  const active = await state(db);
  const [categories,countries] = await Promise.all([
    active?.stats.categories ?? source(env,{ operation:'catalog',kind:'the-loai' }),
    active?.stats.countries ?? source(env,{ operation:'catalog',kind:'quoc-gia' }),
  ]);
  return { categories,countries };
}
export async function catalogStatus(db: Database) {
  const active = await state(db); const checkpoint = await state(db,'index') ?? await state(db,'sync');
  const runner = await state(db,'runner');
  const live = runner && Date.now()-runner.updated_at.getTime()<90000 ? runner.stats : {};
  const job = checkpoint ? { generation:checkpoint.generation,...checkpoint.stats } : {};
  // Only a fresh heartbeat can claim the external CLI is still running.
  const providerRows=await db.query("SELECT key,stats FROM catalog_state WHERE key IN ('ingest:kk','ingest:nc','source:kk','source:nc')");
  const providers:Row={},cooldown:Row={};
  for(const row of providerRows){
    const [kind,provider]=row.key.split(':');
    if(kind==='ingest')providers[provider]=row.stats;
    else cooldown[provider]={...row.stats,active:!!row.stats.cooldown_until&&Date.parse(row.stats.cooldown_until)>Date.now()};
  }
  const detailCooldown:Row={};
  for(const row of await db.query("SELECT key,stats,updated_at FROM catalog_state WHERE key IN ('source:edge-detail:kk','source:edge-detail:nc')")) {
    const provider=row.key.split(':').at(-1);
    const until=detailCooldownUntil(row.stats,row.updated_at);
    detailCooldown[provider]={...row.stats,effective_cooldown_until:until?new Date(until).toISOString():null,active:until>Date.now()};
  }
  const staged=Object.keys(providers).length>0 || !!(await state(db,'staged_seed'));
  return { ...job,catalogMode:active?.stats.catalogMode??'legacy',providers,cooldown,detailCooldown,
    seed:(await state(db,'seed:progress'))?.stats??{},
    sources:active?.stats.sources??{},duplicates:active?.stats.duplicates??0,ambiguous:active?.stats.ambiguous??0,
    tmdb:{enabled:false},tmdbConfigured:false,
    syncing:live.syncing ?? false,phase:live.phase ?? job.phase ?? 'idle',
    completed:live.completed ?? (job.nc_next ? job.nc_next-1 : 0),
    total:live.total ?? job.nc_pages ?? job.primary_pages ?? 0,error:live.error ?? null,ready:!!active,
    complete:!!active && (active.stats.complete ?? true),totalMovies:active?.stats.total ?? null,
    addedMovies:active?.stats.added ?? 0,metadataOnly:active?.stats.metadataOnly ?? false,
    unclassified:active?.stats.unclassified ?? 0,pendingPages:staged?Object.values(providers).filter((p:any)=>['backfill','patch','delta'].includes(p.phase)).length:(job.pending_pages ?? []).length,
    updatedAt:active?.updated_at?.toISOString() ?? null };
}
