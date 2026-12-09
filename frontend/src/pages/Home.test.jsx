import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import Home from './Home';
vi.mock('../Hero',()=>({default:({movies})=><div data-testid="featured">{movies.map(m=>m.name).join(', ')}</div>}));
vi.mock('../Carousel',()=>({Carousel:({title,items=[]})=><section><h2>{title}</h2>{items.map(m=><p key={m.slug}>{m.name}</p>)}</section>,GenreRow:()=>null}));
vi.mock('../components',()=>({MovieGrid:()=>null,State:()=>null}));
vi.mock('../storage',()=>({continueItems:()=>[],readStore:()=>({}),writeStore:vi.fn(),useStore:(key,fallback)=>fallback}));
vi.mock('../api',()=>({useApi:path=>({loading:false,error:'',data:path==='/discovery'?{configured:false,trending:[],popular:[],top_rated:[]}:path==='/continue'?{items:[]}:path==='/featured'?{items:[{slug:'hd',name:'Phim nổi bật HD',thumb_url:'https://images.test/hd.jpg'}]}:{items:[{slug:'added',name:'Phim được bổ sung',thumb_url:'https://images.test/movie.jpg'}],pagination:{totalItems:40000}}})}));
afterEach(()=>cleanup());
it('removes the all-source banner and keeps the HD billboard separate from merged recent movies',()=>{
  const view=render(<MemoryRouter><Home catalogs={{data:{categories:[]}}}/></MemoryRouter>);
  expect(view.container.querySelector('.catalog-entry')).toBeNull();
  expect(view.container.textContent).not.toMatch(/KKPhim|NguonC|nguonc|Toàn bộ kho phim/i);
  expect(screen.getByTestId('featured').textContent).toBe('Phim nổi bật HD');
  expect(screen.getByRole('heading',{name:'Mới cập nhật'}).parentElement.textContent).toContain('Phim được bổ sung');
});
