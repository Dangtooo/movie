import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import LandingPage from './LandingPage';
const auth=vi.hoisted(()=>({user:null,register:vi.fn(),login:vi.fn()}));
vi.mock('../AuthContext',async original=>({...await original(),useAuth:()=>auth}));
vi.mock('./FluidBackground',()=>({default:({paused})=><div data-testid="fluid" data-paused={paused}/> }));
beforeEach(()=>{auth.user=null;auth.register.mockReset();auth.login.mockReset();});
afterEach(cleanup);
function mount(path='/'){return render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/" element={<LandingPage/>}/><Route path="/dang-ky" element={<LandingPage mode="register"/>}/><Route path="/dang-nhap" element={<LandingPage mode="login"/>}/><Route path="/trang-chu" element={<h1>Movie home</h1>}/></Routes></MemoryRouter>);}
it('shows only account UI, without catalog links, quotes or slogans, and carries email into signup',()=>{
  mount();expect(document.body.textContent).not.toMatch(/Kho phim|Vào xem|Khám phá|How it works|Pricing|Products|Blog|Waitlist|cảm xúc|câu chuyện|theo cách|Chào mừng/i);
  expect(screen.getByRole('heading',{name:'Đăng nhập Cinevo'})).toBeTruthy();
  expect(screen.queryByRole('link',{name:/phim/i})).toBeNull();
  fireEvent.change(screen.getByLabelText('Email'),{target:{value:'cinevo@example.com'}});
  fireEvent.click(screen.getByRole('link',{name:'Tạo tài khoản'}));
  expect(screen.getByLabelText('Email').value).toBe('cinevo@example.com');expect(screen.getByLabelText('Tên hiển thị')).toBeTruthy();
});
it('pauses and resumes the visual effect',()=>{
  mount();fireEvent.click(screen.getByRole('button',{name:'Tạm dừng hiệu ứng'}));expect(screen.getByTestId('fluid').dataset.paused).toBe('true');
  fireEvent.click(screen.getByRole('button',{name:'Bật hiệu ứng'}));expect(screen.getByTestId('fluid').dataset.paused).toBe('false');
});
it('validates password confirmation before sending a registration request',async()=>{
  mount('/dang-ky');fireEvent.change(screen.getByLabelText('Tên hiển thị'),{target:{value:'Người xem'}});fireEvent.change(screen.getByLabelText('Email'),{target:{value:'viewer@example.com'}});
  fireEvent.change(screen.getByLabelText('Mật khẩu'),{target:{value:'correct-password'}});fireEvent.change(screen.getByLabelText('Xác nhận mật khẩu'),{target:{value:'different-password'}});
  fireEvent.click(screen.getByRole('button',{name:'Tạo tài khoản'}));expect(screen.getByRole('alert').textContent).toContain('chưa khớp');expect(auth.register).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Xác nhận mật khẩu'),{target:{value:'correct-password'}});
  await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Tạo tài khoản'})));
  expect(auth.register).toHaveBeenCalledWith({name:'Người xem',email:'viewer@example.com',password:'correct-password'});
});
it('shows a real login failure and toggles password visibility',async()=>{
  auth.login.mockRejectedValue(new Error('Email hoặc mật khẩu không đúng.'));mount('/dang-nhap');
  fireEvent.change(screen.getByLabelText('Email'),{target:{value:'viewer@example.com'}});fireEvent.change(screen.getByLabelText('Mật khẩu'),{target:{value:'wrong-password'}});
  fireEvent.click(screen.getByRole('button',{name:'Hiện mật khẩu'}));expect(screen.getByLabelText('Mật khẩu').type).toBe('text');
  await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Đăng nhập'})));expect(screen.getByRole('alert').textContent).toContain('không đúng');
});
it('redirects an already signed-in visitor away from the auth form',()=>{auth.user={name:'Viewer'};mount('/dang-nhap?next=%2Ftrang-chu');expect(screen.getByRole('heading',{name:'Movie home'})).toBeTruthy();});
