import {routeQuery} from './liveCatalog';
export function playPath(slug){const query=new URLSearchParams(routeQuery(slug)).toString();return '/watch/'+encodeURIComponent(slug)+(query?'?'+query:'');}
export const playable = ep => Boolean(ep?.binge || ep?.link_m3u8 || ep?.link_embed);
export function watchUrl(slug, server, episode) {
  return '/watch/' + encodeURIComponent(slug) + '?' + new URLSearchParams({ ...routeQuery(slug), server, episode });
}
export function resumeTarget(movie, progress = []) {
  for (const p of progress.filter(p => !p.completed)) {
    const server = movie.episodes.find(s => s.id === p.server);
    const ep = server?.server_data.find(e => e.slug === p.episode_slug && playable(e));
    if (ep) return { server, ep };
  }
  for (const server of movie.episodes) {
    const ep = server.server_data.find(playable);
    if (ep) return { server, ep };
  }
  return null;
}
export function equivalentEpisode(server, episode) {
  return server.server_data.find(e => playable(e) && e.slug === episode.slug)
    || server.server_data.find(e => playable(e) && e.name === episode.name)
    || server.server_data.find(playable);
}
