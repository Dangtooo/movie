import React from 'react';
import { cleanup,fireEvent,render,screen,act } from '@testing-library/react';
import { afterEach,expect,it,vi } from 'vitest';
import { FavoritesProvider,useFavorites } from './FavoritesContext';
import { ListButton,LikeButton } from './components';
import { readStore,writeStore } from './storage';
import { api } from './api';
vi.mock('./api',()=>({useApi:()=>({data:null}),getSessionVersion:()=>0,api:vi.fn(()=>Promise.resolve({favorite:true}))}));
const movie={slug:'movie',name:'Phim thử'};
function Probe(){const c=useFavorites();return <output>{c.likes.movie?'liked':'not liked'}</output>;}
afterEach(()=>cleanup());
it('persists list add/remove and likes independently from a network response',async()=>{
  writeStore('list',[]);writeStore('likes',{});writeStore('likedItems',{});
  const view=render(<FavoritesProvider><ListButton movie={movie}/><LikeButton movie={movie}/><Probe/></FavoritesProvider>);
  await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Thêm vào Danh sách của tôi: Phim thử'})));
  expect(readStore('list',[])[0].slug).toBe('movie');
  fireEvent.click(screen.getByRole('button',{name:'Thích: Phim thử'}));expect(readStore('likes',{}).movie).toBe(true);
  view.unmount();render(<FavoritesProvider><ListButton movie={movie}/><Probe/></FavoritesProvider>);
  expect(screen.getByRole('button',{name:'Xóa khỏi Danh sách của tôi: Phim thử'}).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText('liked')).not.toBeNull();
  await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Xóa khỏi Danh sách của tôi: Phim thử'})));
  expect(readStore('list',[])).toHaveLength(0);
});
it('serializes fast add/remove requests so a slow PUT cannot resurrect a deleted favorite',async()=>{
  writeStore('list',[]);writeStore('favoritePending',{});api.mockClear();const release=[];
  api.mockImplementation(()=>new Promise(resolve=>release.push(()=>resolve({favorite:true}))));
  render(<FavoritesProvider><ListButton movie={movie}/></FavoritesProvider>);
  await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Thêm vào Danh sách của tôi: Phim thử'})));
  await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Xóa khỏi Danh sách của tôi: Phim thử'})));
  expect(api).toHaveBeenCalledTimes(1);expect(readStore('list',[])).toEqual([]);
  await act(async()=>release[0]());expect(api).toHaveBeenCalledTimes(2);expect(api.mock.calls[1][1].method).toBe('DELETE');
  await act(async()=>release[1]());expect(readStore('favoritePending',{})).toEqual({});
});
