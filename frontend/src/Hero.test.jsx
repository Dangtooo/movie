import React from 'react';
import { act,cleanup,fireEvent,render,screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach,afterEach,expect,it,vi } from 'vitest';
import Hero, { HeroBackdrop } from './Hero';
const { artworkApi }=vi.hoisted(()=>({artworkApi:vi.fn()}));
vi.mock('./api',()=>({useApi:(...args)=>artworkApi(...args)}));
vi.mock('./useMovie',()=>({useMovie:()=>{throw new Error('Hero must not request movie details');}}));
vi.mock('./ModalContext',()=>({useDetailModal:()=>({selected:null,open:()=>{}})}));
const movies=[{slug:'a',name:'Phim A',thumb_url:'https://image.test/a.jpg'},{slug:'b',name:'Phim B',thumb_url:'https://image.test/b.jpg'}];
beforeEach(()=>{
  artworkApi.mockReturnValue({data:null});
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','Date','performance']});
  vi.stubGlobal('requestAnimationFrame',fn=>setTimeout(()=>fn(performance.now()),16));
  vi.stubGlobal('cancelAnimationFrame',id=>clearTimeout(id));
  vi.stubGlobal('IntersectionObserver',class{observe(){}disconnect(){}});
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener:()=>{},removeEventListener:()=>{},addListener:()=>{},removeListener:()=>{}}));
  vi.spyOn(document,'hidden','get').mockReturnValue(false);
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals();});
it('uses a genuine high-resolution landscape with responsive candidates',()=>{
  const backdrops=[{url:'https://image.tmdb.org/t/p/original/hd.jpg',srcset:'https://image.tmdb.org/t/p/w1280/hd.jpg 1280w, https://image.tmdb.org/t/p/original/hd.jpg 3840w'}];
  const view=render(<HeroBackdrop movie={{...movies[0],slug:'hd',backdrops}}/>),image=view.container.querySelector('img');
  expect(image.getAttribute('src')).toContain('/original/hd.jpg');expect(image.getAttribute('srcset')).toContain('3840w');expect(image.getAttribute('sizes')).toContain('76vw');
  expect(artworkApi).not.toHaveBeenCalled();
  fireEvent.error(image);expect(image.getAttribute('src')).toBe(movies[0].thumb_url);expect(image.getAttribute('srcset')).toBeNull();
});
it('keeps the source image available when optional artwork is missing',()=>{
  const view=render(<HeroBackdrop movie={movies[0]}/>);expect(view.container.querySelector('img').getAttribute('src')).toBe(movies[0].thumb_url);
});
it('keeps HD artwork visible instead of autoplaying a lower-quality trailer',()=>{
  const view=render(<MemoryRouter><Hero movies={[{...movies[0],trailer_url:'https://www.youtube.com/watch?v=5OxvtkU9Z08'}]}/></MemoryRouter>);
  act(()=>vi.advanceTimersByTime(5000));expect(view.container.querySelector('.hero-trailer')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Xem trailer'}));expect(view.container.querySelector('.hero-trailer')).not.toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Dừng trailer'}));expect(view.container.querySelector('.hero-trailer')).toBeNull();
});
const mount=()=>render(<MemoryRouter><Hero movies={movies}/></MemoryRouter>);
it('keeps the previous slide while decoding and ignores a late HD response after fallback',async()=>{
  const pending={};
  vi.stubGlobal('Image',class {decode(){return new Promise(resolve=>{pending[this.src]=resolve;});}});
  const slides=movies.map(m=>({...m,provider:'kk',backdrops:[{url:'https://hd.test/'+m.slug}]}));
  const view=render(<MemoryRouter><Hero movies={slides}/></MemoryRouter>);
  const sources=()=>[...view.container.querySelectorAll('.hero-backdrop img')].map(i=>i.src);
  await act(async()=>vi.advanceTimersByTimeAsync(100));
  expect(sources()).toEqual([]);
  await act(async()=>pending['https://hd.test/a']());
  fireEvent.click(screen.getByLabelText('Phim tiếp'));
  await act(async()=>vi.advanceTimersByTimeAsync(1850));
  expect(sources()).toEqual(['https://hd.test/a']);
  expect(screen.getByRole('heading').textContent).toBe('Phim A');
  await act(async()=>pending[movies[1].thumb_url]());
  expect(sources()).toContain(movies[1].thumb_url);
  await act(async()=>pending['https://hd.test/b']());
  expect(sources()).not.toContain('https://hd.test/b');
});
it('rotates at eight seconds and manual indicators restart the timeline',()=>{
  mount();act(()=>vi.advanceTimersByTime(7900));expect(screen.getByLabelText('Phim 1: Phim A').getAttribute('aria-pressed')).toBe('true');
  act(()=>vi.advanceTimersByTime(200));expect(screen.getByLabelText('Phim 2: Phim B').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByLabelText('Phim 1: Phim A'));act(()=>vi.advanceTimersByTime(7900));
  expect(screen.getByLabelText('Phim 1: Phim A').getAttribute('aria-pressed')).toBe('true');
});
it('pauses rotation on hover and resumes without accumulating hidden time',()=>{
  const view=mount();fireEvent.mouseEnter(view.container.querySelector('.hero-content'));
  act(()=>vi.advanceTimersByTime(10000));expect(screen.getByLabelText('Phim 1: Phim A').getAttribute('aria-pressed')).toBe('true');
  fireEvent.mouseLeave(view.container.querySelector('.hero-content'));act(()=>vi.advanceTimersByTime(8100));
  expect(screen.getByLabelText('Phim 2: Phim B').getAttribute('aria-pressed')).toBe('true');
});
it('ignores arrow shortcuts in text fields and changes slides with keyboard otherwise',()=>{
  mount();const input=document.createElement('input');document.body.append(input);
  fireEvent.keyDown(input,{key:'ArrowRight'});expect(screen.getByLabelText('Phim 1: Phim A').getAttribute('aria-pressed')).toBe('true');
  fireEvent.keyDown(document.body,{key:'ArrowRight'});expect(screen.getByLabelText('Phim 2: Phim B').getAttribute('aria-pressed')).toBe('true');input.remove();
});
