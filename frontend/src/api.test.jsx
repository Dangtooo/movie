import { act, renderHook, waitFor } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import { useApi, api, getSessionVersion, setApiIdentity } from './api';
it('aborts and ignores outdated search responses', async () => {
  const pending = [];
  vi.stubGlobal('fetch', vi.fn((url, options) => new Promise(resolve => pending.push({ url, options, resolve }))));
  const { result, rerender, unmount } = renderHook(({ path }) => useApi(path), { initialProps: { path: '/movies?keyword=old' } });
  rerender({ path: '/movies?keyword=new' });
  expect(pending[0].options.signal.aborted).toBe(true);
  await act(async () => pending[1].resolve({ ok: true, json: async () => ({ items: ['new'] }) }));
  await waitFor(() => expect(result.current.data.items).toEqual(['new']));
  await act(async () => pending[0].resolve({ ok: true, json: async () => ({ items: ['old'] }) }));
  expect(result.current.data.items).toEqual(['new']);
  unmount(); vi.unstubAllGlobals();
});

it('times out a stalled connection with a visible error instead of an endless spinner', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn((url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  })));
  const result = api('/movies?keyword=timeout').catch(e => e.message);
  await vi.advanceTimersByTimeAsync(25000);
  expect(await result).toContain('quá thời gian');
  vi.useRealTimers(); vi.unstubAllGlobals();
});

it('uses one cookie handshake before concurrent private requests', async () => {
  let release;
  const fetchMock = vi.fn((url) => url === '/api/viewer'
    ? new Promise(resolve => { release = () => resolve({ ok: true, json: async () => ({ guest: true }) }); })
    : Promise.resolve({ ok: true, json: async () => ({ items: [] }) }));
  vi.stubGlobal('fetch', fetchMock);
  const requests = [api('/favorites'), api('/continue')];
  expect(fetchMock).toHaveBeenCalledTimes(1);
  release();
  await Promise.all(requests);
  expect(fetchMock.mock.calls.map(call => call[0])).toEqual(['/api/viewer', '/api/favorites', '/api/continue']);
  vi.unstubAllGlobals();
});

it('rejects stale private writes without a fetch after an account change', async()=>{
  const previous=getSessionVersion();setApiIdentity('new-account');const fetchMock=vi.fn();vi.stubGlobal('fetch',fetchMock);
  await expect(api('/progress/movie',{method:'POST',sessionVersion:previous,body:'{}'})).rejects.toHaveProperty('name','AbortError');
  expect(fetchMock).not.toHaveBeenCalled();setApiIdentity();vi.unstubAllGlobals();
});
