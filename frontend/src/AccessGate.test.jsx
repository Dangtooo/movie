import React from 'react';
import {cleanup,render,screen} from '@testing-library/react';
import {MemoryRouter,Route,Routes,useLocation} from 'react-router-dom';
import {afterEach,expect,it,vi} from 'vitest';
import AccessGate from './AccessGate';
const auth=vi.hoisted(()=>({user:null}));
vi.mock('./AuthContext',async original=>({...await original(),useAuth:()=>auth}));
const protectedMount=vi.fn();
function Protected(){protectedMount();return <h1>Movie page</h1>;}
function Probe(){const location=useLocation();return <><output>{location.pathname+location.search}</output><Routes><Route path="/dang-nhap" element={<h1>Login page</h1>}/><Route path="*" element={<AccessGate><Protected/></AccessGate>}/></Routes></>;}
afterEach(()=>{cleanup();auth.user=null;protectedMount.mockClear();});
for(const path of ['/browse','/watch/movie?server=a&episode=2','/phim/movie','/list','/new','/the-loai/hanh-dong','/?q=mai'])it('requires login before mounting '+path,()=>{
  render(<MemoryRouter initialEntries={[path]}><Probe/></MemoryRouter>);
  expect(screen.getByRole('heading',{name:'Login page'})).toBeTruthy();expect(protectedMount).not.toHaveBeenCalled();
  const destination=new URLSearchParams(screen.getByRole('status').textContent.split('?').slice(1).join('?')).get('next');
  expect(destination).toBe(path==='/?q=mai'?'/trang-chu?q=mai':path);
});
it('allows a verified account through without changing its episode URL',()=>{
  auth.user={id:'account'};render(<MemoryRouter initialEntries={['/watch/movie?episode=2']}><Probe/></MemoryRouter>);
  expect(screen.getByRole('heading',{name:'Movie page'})).toBeTruthy();expect(screen.getByRole('status').textContent).toBe('/watch/movie?episode=2');
});
