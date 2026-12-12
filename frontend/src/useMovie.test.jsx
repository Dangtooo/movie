import {it,expect,vi} from 'vitest';
import {renderHook} from '@testing-library/react';
import {useMovie} from './useMovie';
import {useApi} from './api';
vi.mock('./api',()=>({useApi:vi.fn()}));
it('does not display or cache the previous response under a newly selected slug',()=>{
  useApi.mockReturnValue({data:{slug:'cache-a'},loading:false,error:''});
  const {result,rerender,unmount}=renderHook(({slug})=>useMovie(slug),{initialProps:{slug:'cache-a'}});
  expect(result.current.data.slug).toBe('cache-a');
  rerender({slug:'cache-b'});expect(result.current.data).toBeNull();expect(result.current.loading).toBe(true);
  useApi.mockReturnValue({data:{slug:'cache-b'},loading:false,error:''});rerender({slug:'cache-b'});
  expect(result.current.data.slug).toBe('cache-b');unmount();
});
it('keeps descriptive metadata warm across hero rotations without changing watch freshness',()=>{
  const now=vi.spyOn(Date,'now').mockReturnValue(1000000);
  useApi.mockReturnValue({data:{slug:'hero-cached'},loading:false,error:''});
  const {rerender,unmount,result}=renderHook(()=>useMovie('hero-cached'));
  now.mockReturnValue(1120000);rerender();
  expect(result.current.data.slug).toBe('hero-cached');expect(useApi).toHaveBeenLastCalledWith(null);
  unmount();now.mockRestore();
});
it('bypasses metadata cache when fresh playback URLs are requested',()=>{
  useApi.mockReturnValue({data:{slug:'cache-fresh'},loading:false,error:''});
  const {rerender,unmount}=renderHook(({fresh})=>useMovie('cache-fresh',true,{fresh}),{initialProps:{fresh:false}});
  rerender({fresh:true});expect(useApi).toHaveBeenLastCalledWith('/movies/cache-fresh?refresh=1');unmount();
});
