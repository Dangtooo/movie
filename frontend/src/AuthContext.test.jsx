import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth, safeNext } from './AuthContext';
import { api, setApiIdentity } from './api';
import { getStorageScope, readStore, setStorageScope, writeStore } from './storage';
vi.mock('./api',()=>({api:vi.fn(),setApiIdentity:vi.fn()}));
const a={id:'account-a',email:'a@example.com',name:'A'},b={id:'account-b',email:'b@example.com',name:'B'};
function Probe(){const auth=useAuth();return <><output>{auth.loading?'loading':auth.user?.email||'guest'}</output><button onClick={()=>auth.register({name:'A',email:a.email,password:'test-password'})}>register</button><button onClick={()=>auth.login({email:b.email,password:'test-password'})}>login</button><button onClick={auth.logout}>logout</button></>;}
beforeEach(()=>{setStorageScope('');localStorage.clear();writeStore('list',[]);writeStore('progress',{});writeStore('likes',{});writeStore('likedItems',{});vi.clearAllMocks();api.mockImplementation(path=>Promise.resolve({user:path==='/auth/register'?a:path==='/auth/login'?b:null}));});
afterEach(()=>{cleanup();setStorageScope('');});
it('merges guest data once, persists no password/token, and isolates another account and logout',async()=>{
  writeStore('list',[{slug:'guest-movie',name:'Guest movie'}]);
  render(<AuthProvider><Probe/></AuthProvider>);
  await waitFor(()=>expect(screen.getByText('guest')).toBeTruthy());
  await act(async()=>fireEvent.click(screen.getByText('register')));
  expect(screen.getByText(a.email)).toBeTruthy();expect(getStorageScope()).toBe(a.id);expect(readStore('list',[])[0].slug).toBe('guest-movie');
  await act(async()=>fireEvent.click(screen.getByText('logout')));
  expect(getStorageScope()).toBe('');expect(readStore('list',[])).toEqual([]);
  await act(async()=>fireEvent.click(screen.getByText('login')));
  expect(getStorageScope()).toBe(b.id);expect(readStore('list',[])).toEqual([]);
  expect(JSON.stringify(localStorage)).not.toContain('test-password');expect(JSON.stringify(localStorage)).not.toContain('cinevo_session');
  expect(setApiIdentity).toHaveBeenCalledWith(a.id);expect(setApiIdentity).toHaveBeenLastCalledWith(b.id);
});
it('deletes only the confirmed account namespace after the server accepts the password',async()=>{
  let auth;
  function Capture(){auth=useAuth();return null;}
  api.mockResolvedValueOnce({user:a});
  render(<AuthProvider><Capture/></AuthProvider>);
  await waitFor(()=>expect(auth.user?.id).toBe(a.id));
  const key=id=>`cinevo.user.${id}.progress`;
  localStorage.setItem(key(a.id),'{}');localStorage.setItem(key(b.id),'{}');
  api.mockRejectedValueOnce(new Error('denied'));
  await expect(auth.deleteAccount('wrong')).rejects.toThrow('denied');
  expect(auth.user).toEqual(a);expect(localStorage.getItem(key(a.id))).toBe('{}');
  await act(async()=>auth.deleteAccount('test-password'));
  expect(api).toHaveBeenLastCalledWith('/auth/account',{method:'DELETE',headers:{'X-Cinevo-Identity':a.id},body:JSON.stringify({password:'test-password'})});
  expect(auth.user).toBeNull();expect(localStorage.getItem(key(a.id))).toBeNull();
  expect(localStorage.getItem(key(b.id))).toBe('{}');
});
it('ignores a stale session refresh which resolves after a successful login',async()=>{
  render(<AuthProvider><Probe/></AuthProvider>);await waitFor(()=>expect(screen.getByText('guest')).toBeTruthy());
  let release;api.mockImplementation(path=>path==='/auth/me'?new Promise(resolve=>{release=()=>resolve({user:null});}):Promise.resolve({user:b}));
  act(()=>window.dispatchEvent(new Event('focus')));
  await act(async()=>fireEvent.click(screen.getByText('login')));
  await act(async()=>release());expect(screen.getByText(b.email)).toBeTruthy();
});
it('only accepts local movie routes as the post-login destination',()=>{
  for(const value of ['https://evil.example','//evil.example','/\\evil.example','/dang-nhap','/dang-ky',null])expect(safeNext(value)).toBe('/trang-chu');
  expect(safeNext('/watch/slug?server=a&episode=1')).toBe('/watch/slug?server=a&episode=1');
});
