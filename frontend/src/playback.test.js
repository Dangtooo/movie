import { describe, it, expect } from 'vitest';
import { resumeTarget, equivalentEpisode, watchUrl, serverOptions } from './playback';
const ep = (slug, name=slug) => ({ slug, name, link_m3u8: 'https://cdn.test/'+slug });
const movie = { slug: 'movie', episodes: [
  { id: 'a', server_data: [ep('tap-1'), ep('full', 'Full')] },
  { id: 'b', server_data: [ep('tap-1'), ep('special', 'Đặc biệt')] },
] };
describe('playback routes', () => {
  it('shows a single primary player, keeps tracks distinct and retains the backup on episode changes',()=>{
    const current={...ep('tap-1'),binge:'/embed/tv/123/1/1'};
    const episodes=['KKPhim Vietsub','NguonC Thuyết Minh'].map((server_name,id)=>({server_name,id,server_data:[current]}));
    const options=serverOptions({episodes},episodes[1],current,true);
    expect(options.map(o=>o.label)).toEqual(['Server chính','Server phụ 1 · Vietsub','Server phụ 2 · Thuyết Minh']);
    expect(options.map(o=>o.active)).toEqual([false,false,true]);
    expect(watchUrl('movie','b','tap-2',true)).toContain('&source=original');
    expect(serverOptions(movie,movie.episodes[0],ep('tap-1'),false).map(o=>o.label)).toEqual(['Server chính','Server phụ']);
  });
  it('keeps server and episode in URL', () => {
    const url = new URL(watchUrl('movie', 'b', 'tap-1'), 'http://test');
    expect(url.pathname).toBe('/watch/movie');
    expect(url.searchParams.get('server')).toBe('b');
    expect(url.searchParams.get('episode')).toBe('tap-1');
  });
  it('resumes the correct server even for duplicate episode slugs', () => {
    const target = resumeTarget(movie, [{ server: 'b', episode_slug: 'tap-1', completed: false }]);
    expect(target.server.id).toBe('b');
    expect(target.ep.slug).toBe('tap-1');
  });
  it('ignores deleted and completed episodes', () => {
    const target = resumeTarget(movie, [{ server: 'x', episode_slug: 'gone' }, { server: 'b', episode_slug: 'special', completed: true }]);
    expect(target.server.id).toBe('a');
  });
  it('preserves the same episode on server changes', () => {
    expect(equivalentEpisode(movie.episodes[1], ep('tap-1')).slug).toBe('tap-1');
  });
  it('handles movies without streams', () => {
    expect(resumeTarget({ episodes: [] })).toBeNull();
    expect(resumeTarget({ episodes: [{ id: 'a', server_data: [{ slug:'1' }] }] })).toBeNull();
  });
});
