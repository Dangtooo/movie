import React from 'react';
import { act,cleanup,fireEvent,render,screen } from '@testing-library/react';
import { MemoryRouter,useLocation } from 'react-router-dom';
import { afterEach,expect,it,vi } from 'vitest';
import Header from './Header';
vi.mock('./AuthContext',()=>({useAuth:()=>({user:null})}));
vi.mock('./FavoritesContext',()=>({useFavorites:()=>({syncError:''})}));
function Location(){const l=useLocation();return <output data-testid="location">{l.pathname+l.search}</output>;}
afterEach(()=>{cleanup();vi.useRealTimers();});
it('uses one accessible shared field and removes the hidden trigger from keyboard order',()=>{
  render(<MemoryRouter><Header/></MemoryRouter>);const trigger=screen.getByRole('button',{name:'Tìm kiếm'});
  fireEvent.click(trigger);expect(trigger.getAttribute('aria-expanded')).toBe('true');expect(trigger.tabIndex).toBe(-1);
  expect(screen.getByRole('search',{name:'Tìm kiếm nhanh'}).classList.contains('search-field')).toBe(true);
  expect(screen.getByRole('textbox',{name:'Tìm kiếm phim'}).getAttribute('autocomplete')).toBe('off');
});
it('expands search, debounces once and clearing returns to home',async()=>{
  vi.useFakeTimers();
  render(<MemoryRouter><Header/><Location/></MemoryRouter>);
  fireEvent.click(screen.getByRole('button',{name:'Tìm kiếm'}));
  const input=screen.getByRole('textbox',{name:'Tìm kiếm phim'});
  fireEvent.change(input,{target:{value:'m'}});fireEvent.change(input,{target:{value:'mai'}});
  await act(async()=>vi.advanceTimersByTime(349));expect(screen.getByTestId('location').textContent).toBe('/');
  await act(async()=>vi.advanceTimersByTime(2));expect(screen.getByTestId('location').textContent).toBe('/browse?keyword=mai');
  fireEvent.click(screen.getByRole('button',{name:'Xóa tìm kiếm'}));expect(screen.getByTestId('location').textContent).toBe('/trang-chu');
});
