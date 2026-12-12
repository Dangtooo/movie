import { useEffect } from 'react';
import { useApi } from './api';
const cache = new Map();
export function useMovie(slug, enabled = true, {fresh=false} = {}) {
  const cached = cache.get(slug);
  const valid = !fresh && enabled && cached && cached.until > Date.now();
  const resource = useApi(enabled && slug && !valid ? '/movies/' + encodeURIComponent(slug) + (fresh?'?refresh=1':'') : null);
  const data=resource.data?.slug===slug?resource.data:null;
  useEffect(() => { if (data && slug) { if (cache.size > 100) cache.clear(); cache.set(slug, { data, until: Date.now() + 15 * 60000 }); } }, [data, slug]);
  // useApi may still expose the previous request until its effect runs. Never cache
  // or display that movie under the newly selected slug.
  return valid ? { data: cached.data, loading: false, error: '', retry: resource.retry } :
    {...resource,data,loading:resource.loading||!!(enabled&&slug&&resource.data&&!data)};
}
