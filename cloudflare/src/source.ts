import { ApiError, type Env, type Row } from './types';
import type { Database } from './db';

export async function source(env: Env, body: Row): Promise<any> {
  const response = await env.SOURCES.fetch('https://sources.internal/internal', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!response.ok) {
    let detail = 'Nguồn phim tạm thời không phản hồi. Vui lòng thử lại.';
    try { const data = await response.json() as Row; if (typeof data.detail === 'string') detail = data.detail; } catch {}
    const retry = response.headers.get('Retry-After');
    throw new ApiError(response.status, detail, retry ? { 'Retry-After': retry } : {});
  }
  return response.json();
}
export async function state(db: Database, key = 'active'): Promise<Row | undefined> {
  return (await db.query('SELECT generation, updated_at, stats FROM catalog_state WHERE key=$1', [key]))[0];
}
export async function lookup(db: Database, slug: string) {
  return (await db.query(`SELECT provider, source_slug FROM catalog_entries
    WHERE generation=(SELECT generation FROM catalog_state WHERE key='active') AND public_slug=$1 LIMIT 1`, [slug]))[0];
}
export async function detail(env: Env, db: Database, slug: string) {
  const location = await lookup(db, slug);
  const active = location?.provider === 'nc' || !location ? await state(db) : undefined;
  const result = await source(env, { operation: 'detail', slug: location?.source_slug ?? slug,
    provider: location?.provider ?? '', categories: active?.stats.categories ?? [], countries: active?.stats.countries ?? [] });
  return { ...result, slug }; // Keep the stable public ID used by favorites and resume.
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
