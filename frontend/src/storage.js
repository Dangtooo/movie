import { useSyncExternalStore } from 'react';
const prefix = 'cinevo.';
let scope = '';
const namespace = () => scope ? prefix + 'user.' + scope + '.' : prefix;
export const getStorageScope = () => scope;
export function setStorageScope(value='') {
  if(value===scope)return;
  scope=value;cache.clear();listeners.forEach(fn=>fn());
}
export function discardGuestStorage() {
  for(const key of ['list','likes','likedItems','progress','removed','daily','favoritePending','likePending']) {
    try { localStorage.removeItem(prefix+key); } catch { /* storage may be unavailable */ }
  }
}
const cache = new Map();
const listeners = new Set();
export function readStore(key, fallback) {
  if (cache.has(key)) return cache.get(key);
  try { const value = JSON.parse(localStorage.getItem(namespace() + key)); const valid = value != null && typeof value === typeof fallback && Array.isArray(value) === Array.isArray(fallback); cache.set(key, valid ? value : fallback); }
  catch { cache.set(key, fallback); }
  return cache.get(key);
}
export function writeStore(key, value) {
  cache.set(key, value);
  try { localStorage.setItem(namespace() + key, JSON.stringify(value)); } catch { /* private mode / quota: keep memory state */ }
  listeners.forEach(fn => fn());
}
const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn); };
export function useStore(key, fallback) {
  return useSyncExternalStore(subscribe, () => readStore(key, fallback), () => fallback);
}
window.addEventListener('storage', e => {
  const base=namespace();
  if(e.key?.startsWith(base)){cache.delete(e.key.slice(base.length));listeners.forEach(fn=>fn());}
});
export function compactMovie(movie) {
  const keys=['provider','sourceSlug','source_id','slug','name','origin_name','poster_url','thumb_url','year','quality','lang','type','category','country','time','trailer_url','rating','rating_source','age_rating','rank'];
  const summary=Object.fromEntries(keys.filter(key=>movie[key]!=null).map(key=>[key,movie[key]]));
  if(movie.content)summary.content=movie.content.slice(0,800);
  return summary;
}
export function saveLocalProgress(movie, body, owner=scope) {
  if(owner!==scope)return;
  const previous = readStore('progress', {});
  const id = movie.slug + '/' + body.server + '/' + body.episode_slug;
  const old = previous[id];
  if (old && old.progress.event_version > body.event_version) return;
  const measured = body.position != null;
  const progress = { ...old?.progress, ...body, episode_name: body.episode_name || old?.progress?.episode_name || body.episode_slug,
    updated_at: new Date().toISOString() };
  if (measured) progress.completed = body.duration > 0 && body.position >= body.duration * .95;
  writeStore('progress', { ...previous, [id]: { ...compactMovie(movie), progress } });
}
export function continueItems(records) {
  const latest = new Map();
  Object.values(records).filter(m => !m.progress.completed).sort((a,b) => b.progress.event_version - a.progress.event_version)
    .forEach(m => { if (!latest.has(m.slug)) latest.set(m.slug, m); });
  return [...latest.values()];
}
export function recordOpen(movie) {
  const today = new Date().toLocaleDateString('en-CA');
  const data = readStore('daily', {});
  const rows = data.date === today ? data.items : {};
  writeStore('daily', { date: today, items: { ...rows, [movie.slug]: { movie:compactMovie(movie), count: (rows[movie.slug]?.count || 0) + 1 } } });
}
