import React from 'react';
import { act,cleanup,fireEvent,render,screen,waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach,beforeEach,expect,it,vi } from 'vitest';
import DetailModal from './DetailModal';
import { ModalProvider,useDetailModal } from './ModalContext';
import { MovieCard } from './components';
import { useMovie } from './useMovie';
import { useApi } from './api';
vi.mock('./useMovie',()=>({useMovie:vi.fn()}));
vi.mock('./api',()=>({useApi:vi.fn()}));
vi.mock('./FavoritesContext',()=>({useFavorites:()=>({items:[],likes:{},toggle:vi.fn(),like:vi.fn()})}));
vi.mock('./Trailer',()=>({default:({onUnavailable,controls,muted})=><div data-testid="trailer-player" data-controls={controls} data-muted={muted}><iframe title="Trailer"/><button onClick={onUnavailable}>Simulate trailer unavailable</button></div>}));
const movie={slug:'portrait-film',name:'Phim ảnh dọc',origin_name:'Original title',poster_url:'https://images.test/portrait.jpg',thumb_url:'https://images.test/landscape.jpg',
  year:2026,quality:'HD',category:[{slug:'hanh-dong',name:'Hành động'}],country:[{slug:'viet-nam',name:'Việt Nam'}],content:'Nội dung phim từ nguồn.',actor:['Diễn viên A'],trailer_url:'https://www.youtube.com/watch?v=dQw4w9WgXcQ'};
function Trigger(){const modal=useDetailModal();return <button onClick={e=>modal.open(movie,e.currentTarget)}>Mở thông tin phim</button>;}
function mount(){return render(<MemoryRouter><ModalProvider><Trigger/><DetailModal/></ModalProvider></MemoryRouter>);}
beforeEach(()=>{
  useMovie.mockReset().mockReturnValue({data:movie,loading:false,error:'',retry:vi.fn()});
  useApi.mockReset().mockReturnValue({data:{items:[]},loading:false,error:''});
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals();});
it('uses the portrait poster in both the catalog card and detail header',()=>{
  const view=render(<MemoryRouter><ModalProvider><MovieCard movie={movie}/></ModalProvider></MemoryRouter>);
  const card=view.container.querySelector('.card-trigger .portrait-poster img');
  expect(card.getAttribute('src')).toBe(movie.poster_url);
  view.unmount();mount();fireEvent.click(screen.getByText('Mở thông tin phim'));
  const dialog=screen.getByRole('dialog');
  expect(dialog.querySelector('.modal-poster img').getAttribute('src')).toBe(movie.poster_url);
  expect(screen.getByRole('heading',{name:movie.name})).toBeTruthy();
  expect(screen.getByText(movie.content)).toBeTruthy();
  expect(dialog.querySelector('iframe')).toBeNull();
});
it('does not request detail on card hover',()=>{
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia',q=>({matches:q.includes('hover: hover'),addListener:()=>{},removeListener:()=>{},addEventListener:()=>{},removeEventListener:()=>{}}));
  const view=render(<MemoryRouter><ModalProvider><MovieCard movie={movie}/></ModalProvider></MemoryRouter>);
  fireEvent.mouseEnter(view.container.querySelector('.movie-card'));
  act(()=>vi.advanceTimersByTime(1000));
  expect(view.container.querySelector('.preview-panel')).toBeTruthy();
  expect(useMovie).not.toHaveBeenCalled();
});
it('uses listing metadata for similar cards instead of fetching six details on open',()=>{
  useApi.mockReturnValue({data:{items:[{...movie,slug:'other-a',name:'Other A'},{...movie,slug:'other-b',name:'Other B'}]}});
  mount();fireEvent.click(screen.getByText('Mở thông tin phim'));
  expect(screen.getByRole('button',{name:'Thông tin khác: Other A'})).toBeTruthy();
  expect(useMovie.mock.calls.every(([slug])=>slug===movie.slug)).toBe(true);
});
it('opens a controlled trailer below the summary only after a click, and can close it',()=>{
  mount();fireEvent.click(screen.getByText('Mở thông tin phim'));
  const toggle=screen.getByRole('button',{name:'Xem trailer'});
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(toggle);
  const trailer=screen.getByRole('region',{name:'Trailer '+movie.name});
  expect(trailer.parentElement.className).toBe('modal-body');
  expect(document.querySelector('.modal-summary').querySelector('iframe')).toBeNull();
  expect(document.querySelector('.modal-summary').compareDocumentPosition(trailer)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByTestId('trailer-player').getAttribute('data-controls')).toBe('true');
  expect(screen.getByTestId('trailer-player').getAttribute('data-muted')).toBe('false');
  fireEvent.click(screen.getByRole('button',{name:'Đóng khung trailer'}));
  expect(screen.queryByTitle('Trailer')).toBeNull();
  expect(screen.getByRole('button',{name:'Xem trailer'}).getAttribute('aria-expanded')).toBe('false');
});
it('keeps unavailable trailer feedback below rather than silently removing the section',()=>{
  mount();fireEvent.click(screen.getByText('Mở thông tin phim'));fireEvent.click(screen.getByRole('button',{name:'Xem trailer'}));
  fireEvent.click(screen.getByText('Simulate trailer unavailable'));
  expect(screen.getByRole('alert').textContent).toContain('Trailer hiện không phát được');
  expect(screen.getByRole('region',{name:'Trailer '+movie.name})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Thử lại trailer'}));expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByTitle('Trailer')).toBeTruthy();
});
it('closes with Escape and restores body scroll and focus to the opener',async()=>{
  mount();const trigger=screen.getByText('Mở thông tin phim');
  trigger.focus();fireEvent.click(trigger);expect(document.body.style.overflow).toBe('hidden');
  await act(async()=>fireEvent.keyDown(document,{key:'Escape'}));
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(()=>expect(document.body.style.overflow).toBe(''));
  expect(document.activeElement).toBe(trigger);
});
