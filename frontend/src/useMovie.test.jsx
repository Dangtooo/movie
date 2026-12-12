import {it,expect,vi,afterEach,beforeEach} from 'vitest';
import {act,cleanup,renderHook} from '@testing-library/react';
import {useMovie} from './useMovie';
import {setApiIdentity} from './api';

const movie=slug=>({slug,episodes:[{server_data:[{link_embed:'https://video.test/'}]}]});
const ok=slug=>Response.json(movie(slug));
const limited=(seconds=5)=>Response.json({code:'SOURCE_RATE_LIMITED',detail:'Giới hạn'},
  {status:503,headers:{'Retry-After':String(seconds)}});
const advance=ms=>act(async()=>{await vi.advanceTimersByTimeAsync(ms);});
let fetchMock;
beforeEach(()=>{
  vi.useFakeTimers();setApiIdentity('viewer');
  fetchMock=vi.fn();vi.stubGlobal('fetch',fetchMock);
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals();});

it('does not display or cache a late response under a newly selected slug',async()=>{
  let finish;
  fetchMock.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValueOnce(ok('b'));
  const view=renderHook(slug=>useMovie(slug),{initialProps:'a'});
  view.rerender('b');await advance(0);
  finish(ok('a'));await advance(0);
  expect(view.result.current.data.slug).toBe('b');
});
it('shares an in-flight modal with watch and always honors explicit refresh',async()=>{
  fetchMock.mockImplementation(async()=>ok('film'));
  const modal=renderHook(()=>useMovie('film'));modal.unmount();
  const watch=renderHook(()=>useMovie('film',true,{fresh:true}));await advance(0);
  expect(watch.result.current.data.slug).toBe('film');expect(fetchMock).toHaveBeenCalledTimes(1);
  act(()=>watch.result.current.retry());await advance(0);
  expect(fetchMock.mock.calls.map(c=>c[0])).toEqual(['/api/movies/film','/api/movies/film?refresh=1']);
});
it('reuses just-loaded playable data, not stale links or a different session',async()=>{
  fetchMock.mockImplementation(async()=>ok('test'));
  renderHook(()=>useMovie('test'));await advance(1000);
  const play=()=>renderHook(()=>useMovie('test',true,{fresh:true}));
  play();expect(fetchMock).toHaveBeenCalledTimes(1);
  await advance(120000);renderHook(()=>useMovie('test'));expect(fetchMock).toHaveBeenCalledTimes(1);
  play();await advance(0);expect(fetchMock.mock.calls[1][0]).toBe('/api/movies/test?refresh=1');
  setApiIdentity('other');play();await advance(0);expect(fetchMock).toHaveBeenCalledTimes(3);
});
it('waits the full advertised interval, counts down and retries only once',async()=>{
  fetchMock.mockImplementation(async()=>limited(9));
  const view=renderHook(()=>useMovie('test'));await advance(0);
  expect(view.result.current.waiting).toContain('9 giây');await advance(8999);
  expect(fetchMock).toHaveBeenCalledTimes(1);await advance(1);
  expect(fetchMock).toHaveBeenCalledTimes(2);await advance(20000);
  expect(fetchMock).toHaveBeenCalledTimes(2);expect(view.result.current.error).toBe('Giới hạn');
});
it('does not retry after closing; reopening respects the original deadline',async()=>{
  fetchMock.mockResolvedValueOnce(limited()).mockResolvedValueOnce(ok('test'));
  const modal=renderHook(()=>useMovie('test'));await advance(1000);modal.unmount();
  const watch=renderHook(()=>useMovie('test',true,{fresh:true}));await advance(3999);
  expect(fetchMock).toHaveBeenCalledTimes(1);await advance(1);
  expect(watch.result.current.data.slug).toBe('test');expect(fetchMock).toHaveBeenCalledTimes(2);
});
it('never schedules background retries after leaving or changing accounts',async()=>{
  fetchMock.mockImplementation(async()=>limited());
  const first=renderHook(()=>useMovie('first'));renderHook(()=>useMovie('second'));await advance(0);
  first.unmount();setApiIdentity('other');await advance(10000);expect(fetchMock).toHaveBeenCalledTimes(2);
});
it('does not auto-retry long limits or unrelated service errors',async()=>{
  fetchMock.mockResolvedValueOnce(limited(90)).mockResolvedValueOnce(Response.json({detail:'Lỗi'},{status:503}));
  renderHook(()=>useMovie('one'));renderHook(()=>useMovie('two'));await advance(100000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
