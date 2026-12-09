import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import Explore, { Pagination, catalogRange } from './Explore';
import { useApi } from '../api';
vi.mock('../api',()=>({useApi:vi.fn()}));
vi.mock('../components',()=>({MovieGrid:({items})=><div>{items.map(m=><p key={m.slug}>{m.name}</p>)}</div>,State:()=>null}));
afterEach(()=>{cleanup();vi.useRealTimers();});

it('can jump directly to any catalog page and reach the oldest page',()=>{
  const onPage=vi.fn();render(<Pagination page={640} pages={1280} onPage={onPage}/>);
  fireEvent.click(screen.getByRole('button',{name:'Trang cuối'}));expect(onPage).toHaveBeenLastCalledWith(1280);
  fireEvent.click(screen.getByRole('button',{name:'Trang đầu'}));expect(onPage).toHaveBeenLastCalledWith(1);
  fireEvent.change(screen.getByLabelText('Số trang'),{target:{value:'402'}});
  fireEvent.submit(screen.getByLabelText('Số trang').closest('form'));expect(onPage).toHaveBeenLastCalledWith(402);
});
it('disables boundaries and updates the jump field when the active page changes',()=>{
  const view=render(<Pagination page={1} pages={1280} onPage={()=>{}}/>);
  expect(screen.getByRole('button',{name:'Trang trước'}).disabled).toBe(true);
  view.rerender(<Pagination page={1280} pages={1280} onPage={()=>{}}/>);
  expect(screen.getByRole('button',{name:'Trang tiếp'}).disabled).toBe(true);
  expect(screen.getByRole('button',{name:'Trang cuối'}).disabled).toBe(true);
  expect(screen.getByLabelText('Số trang').value).toBe('1280');
});
it('shows the real range on a partially filled last page, not the requested limit',()=>{
  expect(catalogRange({items:Array(4).fill({}),pagination:{currentPage:1280,totalItemsPerPage:24,totalItems:30700}})).toBe('Hiển thị 30.697–30.700 / 30.700 phim');
});
function Location(){const l=useLocation();return <output data-testid="location">{l.search}</output>;}
function searchView(){
  useApi.mockImplementation(()=>({data:{items:[],pagination:{currentPage:1,totalItems:0,totalItemsPerPage:24,totalPages:0}},loading:false,error:''}));
  return render(<MemoryRouter initialEntries={['/browse?keyword=mai&country=viet-nam&year=1935&sort=year-asc&page=10']}><Explore catalogs={{data:{categories:[],countries:[{slug:'viet-nam',name:'Việt Nam'}]}}}/><Location/></MemoryRouter>);
}
it('clears only the catalog keyword, cancels pending debounce and keeps focus and filters',()=>{
  vi.useFakeTimers();searchView();const input=screen.getByRole('textbox',{name:'Tìm kiếm phim'});
  fireEvent.change(input,{target:{value:'mai mới'}});fireEvent.click(screen.getByRole('button',{name:'Xóa từ khóa'}));
  act(()=>vi.advanceTimersByTime(350));const params=new URLSearchParams(screen.getByTestId('location').textContent);
  expect(params.has('keyword')).toBe(false);expect(params.has('page')).toBe(false);expect(params.get('country')).toBe('viet-nam');expect(params.get('year')).toBe('1935');expect(params.get('sort')).toBe('year-asc');expect(document.activeElement).toBe(input);expect(input.value).toBe('');
});
it('submits the styled catalog search without dropping country/year/sort filters',()=>{
  searchView();fireEvent.change(screen.getByRole('textbox',{name:'Tìm kiếm phim'}),{target:{value:'  hà nội  '}});
  fireEvent.submit(screen.getByRole('search',{name:'Tìm kiếm trong kho phim'}));const params=new URLSearchParams(screen.getByTestId('location').textContent);
  expect(params.get('keyword')).toBe('hà nội');expect(params.get('country')).toBe('viet-nam');expect(params.get('year')).toBe('1935');expect(params.get('sort')).toBe('year-asc');expect(params.has('page')).toBe(false);
});
it('keeps filters and sort while jumping through the full catalog and includes pre-1970 years',()=>{
  useApi.mockImplementation(path=>({data:{items:[{slug:'old',name:'Phim cũ'}],pagination:{currentPage:Number(new URLSearchParams(path.split('?')[1]).get('page')||1),totalItems:30700,totalItemsPerPage:24,totalPages:1280}},loading:false,error:''}));
  const catalogs={data:{categories:[],countries:[{slug:'viet-nam',name:'Việt Nam'}]}};
  render(<MemoryRouter initialEntries={['/browse?country=viet-nam&year=1935&sort=year-asc&page=10']}><Explore catalogs={catalogs}/><Location/></MemoryRouter>);
  expect([...screen.getByLabelText('Năm').options].some(option=>option.value==='1935')).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Trang cuối'}));
  const params=new URLSearchParams(screen.getByTestId('location').textContent);
  expect(params.get('page')).toBe('1280');expect(params.get('country')).toBe('viet-nam');expect(params.get('year')).toBe('1935');expect(params.get('sort')).toBe('year-asc');
  const request=new URLSearchParams(useApi.mock.calls.at(-1)[0].split('?')[1]);
  expect(request.get('sort_field')).toBe('year');expect(request.get('sort_type')).toBe('asc');
});
