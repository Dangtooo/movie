import type { Database } from './db';
import { source, state } from './source';
import type { Env, Row } from './types';
import { listingParams } from './validation';

const types: Record<string,string> = { 'phim-le':'single','phim-bo':'series','hoat-hinh':'hoathinh','tv-shows':'tvshows' };
const cardDefaults: Row = {
  source_id:null, slug:'',name:'',origin_name:'',poster_url:'',thumb_url:'',year:null,quality:'',
  episode_current:'',lang:'',type:'',category:[],country:[],time:'',trailer_url:'',rating:null,
  rating_source:'',age_rating:'',tmdb_id:'',tmdb_type:'',tmdb_season:null,imdb_id:'',modified_at:'',rank:null,
};
const card = (payload: Row) => Object.fromEntries(Object.entries(cardDefaults).map(([k,v]) => [k,payload[k] ?? v]));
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
  const active = await state(db); const checkpoint = await state(db,'sync');
  const runner = await state(db,'runner');
  const live = runner && Date.now()-runner.updated_at.getTime()<90000 ? runner.stats : {};
  const job = checkpoint ? { generation:checkpoint.generation,...checkpoint.stats } : {};
  // Only a fresh heartbeat can claim the external CLI is still running.
  return { ...job,syncing:live.syncing ?? false,phase:live.phase ?? job.phase ?? 'idle',
    completed:live.completed ?? (job.nc_next ? job.nc_next-1 : 0),
    total:live.total ?? job.nc_pages ?? job.primary_pages ?? 0,error:live.error ?? null,ready:!!active,
    complete:!!active && (active.stats.complete ?? true),totalMovies:active?.stats.total ?? null,
    addedMovies:active?.stats.added ?? 0,pendingPages:(job.pending_pages ?? []).length,
    updatedAt:active?.updated_at?.toISOString() ?? null };
}
