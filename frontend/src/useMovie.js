import { useEffect } from 'react';
import { useApi } from './api';
const cache = new Map();
export function useMovie(slug, enabled = true) {
  const cached = cache.get(slug);
  const valid = enabled && cached && cached.until > Date.now();
  const resource = useApi(enabled && slug && !valid ? '/movies/' + encodeURIComponent(slug) : null);
  useEffect(() => { if (resource.data && slug) { if (cache.size > 100) cache.clear(); cache.set(slug, { data: resource.data, until: Date.now() + 300000 }); } }, [resource.data, slug]);
  return valid ? { data: cached.data, loading: false, error: '', retry: resource.retry } : resource;
}
