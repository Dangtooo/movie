import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach,beforeEach,expect,it,vi } from 'vitest';
import Home from './Home';
import {useApi} from '../api';
vi.mock('../Hero',()=>({default:({movies})=><div data-testid="featured">{movies.map(m=>m.name).join(', ')}</div>}));
vi.mock('../Carousel',()=>({Carousel:({title,items=[]})=>items.length?<section><h2>{title}</h2>{items.map(m=><p key={m.slug}>{m.name}</p>)}</section>:null,GenreRow:()=>null}));
vi.mock('../components',()=>({MovieGrid:()=>null,State:()=>null}));
vi.mock('../storage',()=>({continueItems:()=>[],readStore:()=>({}),writeStore:vi.fn(),useStore:(key,fallback)=>key==='daily'?{date:new Date().toLocaleDateString('en-CA'),items:{random:{count:99,movie:{slug:'random',name:'Lượt mở không phải xu hướng'}}}}:fallback}));
vi.mock('../api',()=>({useApi:vi.fn()}));
const year=new Date().getFullYear();
const fresh={slug:'new',name:'Phim mới thật',year,poster_url:'new.jpg',thumb_url:'new-wide.jpg'};
const known={slug:'known',name:'Phim nổi tiếng được chọn',year:year-1,poster_url:'known.jpg',thumb_url:'known-wide.jpg'};
beforeEach(()=>useApi.mockImplementation(path=>({loading:false,error:'',data:path==='/recommendations'?
  {ready:true,hero:[known],featured:[known],recent:[fresh],new_movies:[fresh],new_series:[],animation:[]}:
  path==='/discovery'?{configured:false,trending:[],popular:[],top_rated:[]}:{items:[]}})));
afterEach(()=>cleanup());
const mount=()=>render(<MemoryRouter><Home catalogs={{data:{categories:[]}}}/></MemoryRouter>);
it('uses curated fresh hero and real new releases, not catalog metadata update order',()=>{
  const view=mount();
  expect(view.container.querySelector('.catalog-entry')).toBeNull();
  expect(view.container.textContent).not.toMatch(/KKPhim|NguonC|nguonc|Toàn bộ kho phim/i);
  expect(screen.getByTestId('featured').textContent).toBe(known.name);
  expect(screen.getByRole('heading',{name:'Mới ra mắt'}).parentElement.textContent).toContain(fresh.name);
  expect(screen.getByRole('heading',{name:'Phim nổi bật'}).parentElement.textContent).toContain(known.name);
  expect(useApi.mock.calls.some(([path])=>path==='/movies'||path==='/featured')).toBe(false);
});
it('never advertises browser-local opens as a global top ten',()=>{
  mount();expect(screen.queryByRole('heading',{name:'Top 10 hôm nay'})).toBeNull();
  expect(screen.queryByText('Lượt mở không phải xu hướng')).toBeNull();
});
it('keeps actual TMDB trending ranks when configured',()=>{
  useApi.mockImplementation(path=>({loading:false,data:path==='/recommendations'?{ready:true,hero:[known]}:
    path==='/discovery'?{configured:true,trending:[{...fresh,rank:1}],popular:[],top_rated:[]}:{items:[]}}));
  mount();expect(screen.getByRole('heading',{name:'Top 10 hôm nay'})).toBeTruthy();
  expect(screen.getByTestId('featured').textContent).toBe(fresh.name);
});
it('falls back to year-filtered records and does not promote old updates, future or trailer-only entries',()=>{
  const old={...fresh,slug:'old',name:'Phim cũ vừa sửa metadata',year:2001};
  useApi.mockImplementation(path=>({loading:false,data:path==='/recommendations'?{ready:false}:
    path==='/discovery'?{configured:false,trending:[],popular:[],top_rated:[]}:
    path==='/continue'?{items:[]}:{items:[fresh,old,{...fresh,slug:'future',year:year+1},{...fresh,slug:'trailer',episode_current:'Trailer'}]}}));
  mount();expect(screen.getByTestId('featured').textContent).toBe(fresh.name);
  expect(screen.queryByText(old.name)).toBeNull();
  expect(useApi.mock.calls.some(([path])=>path==='/movies?year='+year)).toBe(true);
});
