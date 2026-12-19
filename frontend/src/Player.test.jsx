import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, screen, cleanup, act } from '@testing-library/react';
import Player from './Player';
import { api } from './api';
import Hls from 'hls.js';
const mocks = vi.hoisted(() => ({ instances: [] }));
vi.mock('./api', () => ({ api: vi.fn(() => Promise.resolve({ saved: true })), getSessionVersion:()=>0 }));
vi.mock('hls.js', () => {
  class MockHls {
    static isSupported = vi.fn(()=>true);
    static DefaultConfig={loader:class {load(context,config,callbacks){this.callbacks=callbacks;}}};
    static Events = { ERROR: 'error', LEVEL_LOADED:'levelLoaded' };
    static ErrorTypes = { MEDIA_ERROR: 'media' };
    constructor(config) { this.config=config;this.handlers = {}; mocks.instances.push(this); }
    loadSource = vi.fn(); attachMedia = vi.fn(); destroy = vi.fn(); recoverMediaError = vi.fn();
    on(name, fn) { this.handlers[name] = fn; }
  }
  return { default: MockHls };
});
const movie = { slug: 'movie', name: 'Phim thử' };
const server = { id: 'server-b' };
const episode = { slug: 'tap-1', name: 'Tập 1', link_m3u8: 'https://cdn.test/one.m3u8', link_embed: 'https://embed.test/one' };
let native = '';
beforeEach(() => {
  api.mockClear(); mocks.instances.length = 0; native = '';Hls.isSupported.mockReturnValue(true);
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockImplementation(() => native);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks(); });
async function mount(overrides={}) {
  let result;
  await act(async () => { result = render(<Player movie={movie} server={server} episode={episode} {...overrides}/>); });
  return result;
}
describe('player lifecycle and persistence', () => {
  it('filters before buffering, has no ad-seek control, and maps source resume/progress onto the clean timeline',async()=>{
    const source='https://s6.kkphimplayer6.com/movie/index.m3u8';
    const {container}=await mount({episode:{...episode,link_m3u8:source},progress:{position:950}});const video=container.querySelector('video');
    const loader=new mocks.instances[0].config.pLoader({});const success=vi.fn();loader.load({url:source},{},{onSuccess:success});
    const text='#EXTM3U\n#EXTINF:900,\nfilm.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:30,\n/v9/'+'a'.repeat(32)+'/segment_0001.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:570,\nfilm2.ts\n#EXT-X-ENDLIST';
    act(()=>loader.callbacks.onSuccess({url:source,data:text},{},{url:source},null));
    expect(success.mock.calls[0][0].data).not.toContain('/v9/');
    Object.defineProperty(video,'duration',{value:1470,configurable:true});fireEvent.loadedMetadata(video);expect(video.currentTime).toBe(920);
    video.currentTime=900.2;fireEvent.timeUpdate(video);expect(video.currentTime).toBe(900.2);
    await act(async()=>fireEvent.pause(video));expect(JSON.parse(api.mock.calls.at(-1)[1].body)).toMatchObject({position:930.2,duration:1500});
    expect(screen.queryByRole('button',{name:'Tự bỏ qua quảng cáo'})).toBeNull();expect(document.body.textContent).not.toContain('Đã bỏ qua quảng cáo');
  });
  it('waits for metadata before restoring time; saves measured time on pause', async () => {
    const { container } = await mount({ progress: { position: 42, completed: false } });
    const video = container.querySelector('video');
    Object.defineProperty(video, 'duration', { value: 200, configurable: true });
    expect(video.currentTime).toBe(0);
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(42);
    video.currentTime = 49;
    fireEvent.pause(video);
    expect(JSON.parse(api.mock.calls.at(-1)[1].body)).toMatchObject({ position: 49, duration: 200, server: 'server-b', episode_slug: 'tap-1' });
  });
  it('destroys the old HLS instance and removes listeners', async () => {
    const { container, unmount } = await mount();
    const video = container.querySelector('video');
    const hls = mocks.instances[0];
    unmount();
    expect(hls.destroy).toHaveBeenCalledOnce();
    const count = api.mock.calls.length;
    fireEvent.pause(video);
    expect(api.mock.calls.length).toBe(count);
  });
  it('allows embed fallback after a fatal HLS failure without fake timestamps', async () => {
    const { container } = await mount();
    act(() => mocks.instances[0].handlers.error(null, { fatal: true, type: 'network' }));
    expect(screen.getByRole('alert').textContent).toContain('không phát được');
    await act(async () => fireEvent.click(screen.getByText('Nguồn nhúng')));
    expect(container.querySelector('video')).toBeNull();
    expect(container.querySelector('iframe')).not.toBeNull();
    const external=screen.getByRole('link',{name:'Mở trình phát'});
    expect(external.getAttribute('href')).toBe(episode.link_embed);
    expect(external.getAttribute('target')).toBe('_blank');
    expect(external.getAttribute('rel')).toContain('noreferrer');
    const body = JSON.parse(api.mock.calls.at(-1)[1].body);
    expect(body).not.toHaveProperty('position');
    expect(body).not.toHaveProperty('duration');
  });
  it('keeps NguonC sandboxed without the persistent embed overlay',async()=>{
    const {container}=await mount({tv:true,movie:{...movie,provider:'nc'},episode:{...episode,link_m3u8:''},onEpisodes:vi.fn()});
    expect(container.querySelector('.embed-note')).toBeNull();
    expect(container.querySelector('.party-button')).toBeNull();
    expect(container.querySelector('iframe').getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-presentation');
    expect(container.querySelector('.server-toggle')).not.toBeNull();
  });
  it('explains embed-only sources and provides recovery without claiming the remote player works',async()=>{
    const onRefreshSource=vi.fn(),onEpisodes=vi.fn();
    const {container}=await mount({episode:{...episode,link_m3u8:''},onRefreshSource,onEpisodes});
    expect(container.querySelector('video')).toBeNull();expect(mocks.instances).toHaveLength(0);
    expect(container.querySelector('iframe').getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-presentation');
    fireEvent.click(screen.getByText('Khung phát trống hoặc không xem được?'));
    expect(screen.getByText(/không có link video trực tiếp/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Làm mới nguồn'}));expect(onRefreshSource).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button',{name:'Đổi server / tập'}));expect(onEpisodes).toHaveBeenCalledOnce();
    for(const [,options] of api.mock.calls){const body=JSON.parse(options.body);expect(body).not.toHaveProperty('position');expect(body).not.toHaveProperty('duration');}
  });
  it('prefers hls.js filtering even when native HLS is available', async () => {
    native='maybe';await mount();expect(mocks.instances).toHaveLength(1);expect(mocks.instances[0].loadSource).toHaveBeenCalledWith(episode.link_m3u8);
  });
  it('prepares native HLS before assigning its source when MSE is unavailable',async()=>{
    native='maybe';Hls.isSupported.mockReturnValue(false);vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,url:episode.link_m3u8,text:async()=>'#EXTM3U\n#EXTINF:200,\nfilm.ts\n#EXT-X-ENDLIST'}));
    const {container}=await mount();expect(mocks.instances).toHaveLength(0);expect(container.querySelector('video').getAttribute('src')).toBe(episode.link_m3u8);
  });
  it('saves roughly every 15 seconds, not on every timeupdate', async () => {
    vi.useFakeTimers();
    const { container } = await mount();
    const video = container.querySelector('video');
    Object.defineProperty(video, 'duration', { value: 200, configurable: true });
    fireEvent.loadedMetadata(video);
    fireEvent.timeUpdate(video);
    const count = api.mock.calls.length;
    act(() => vi.advanceTimersByTime(1000));
    fireEvent.timeUpdate(video);
    expect(api.mock.calls.length).toBe(count);
    act(() => vi.advanceTimersByTime(15000));
    video.currentTime = 16;
    fireEvent.timeUpdate(video);
    expect(api.mock.calls.length).toBe(count + 1);
  });
  it('reports ended so the page can offer the next episode', async () => {
    const onEnded = vi.fn();
    const { container } = await mount({ onEnded });
    const video = container.querySelector('video');
    Object.defineProperty(video, 'duration', { value: 200, configurable: true });
    fireEvent.loadedMetadata(video); video.currentTime = 200;
    fireEvent.ended(video);
    expect(onEnded).toHaveBeenCalledOnce();
    expect(JSON.parse(api.mock.calls.at(-1)[1].body)).toMatchObject({ position: 200, duration: 200 });
  });
  it('auto-hides custom controls after three seconds and restores them on pointer movement', async () => {
    vi.useFakeTimers();
    const { container } = await mount();
    const video = container.querySelector('video');
    Object.defineProperty(video, 'paused', { value: false, configurable: true });
    fireEvent.play(video);
    await act(async () => vi.advanceTimersByTime(3100));
    expect(container.querySelector('.player-ui').classList.contains('visible')).toBe(false);
    fireEvent.pointerMove(container.querySelector('.video-player'));
    expect(container.querySelector('.player-ui').classList.contains('visible')).toBe(true);
  });
  it('implements keyboard seek, mute and actual playback speed controls', async () => {
    const { container } = await mount();
    const video = container.querySelector('video');
    Object.defineProperty(video, 'duration', { value: 200, configurable: true });
    fireEvent.loadedMetadata(video); video.currentTime = 50;
    fireEvent.keyDown(document.body, { key: 'l' }); expect(video.currentTime).toBe(60);
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' }); expect(video.currentTime).toBe(55);
    fireEvent.keyDown(document.body, { key: 'm' }); expect(video.muted).toBe(true);
    fireEvent.change(screen.getByRole('combobox', { name: 'Tốc độ' }), { target: { value: '1.5' } });
    expect(video.playbackRate).toBe(1.5);
  });
  it('does not rewind to the initial resume when WebKit sends metadata again',async()=>{
    const {container}=await mount({progress:{position:42}});
    const video=container.querySelector('video');Object.defineProperty(video,'duration',{value:1000,configurable:true});
    fireEvent.loadedMetadata(video);expect(video.currentTime).toBe(42);
    video.currentTime=650;fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(650);expect(mocks.instances).toHaveLength(1);
  });
  it('keeps a finite back buffer on desktop MSE too',async()=>{
    await mount();expect(mocks.instances[0].config.backBufferLength).toBe(60);
    expect(mocks.instances[0].config.maxMaxBufferLength).toBe(60);
  });
  it('prefers prepared native HLS on iPhone even when MSE reports support',async()=>{
    vi.spyOn(navigator,'userAgent','get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    native='maybe';vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,url:episode.link_m3u8,text:async()=>'#EXTM3U\n#EXTINF:1200,\nfilm.ts\n#EXT-X-ENDLIST'}));
    const {container}=await mount();const video=container.querySelector('video');
    expect(mocks.instances).toHaveLength(0);expect(video.src).toBe(episode.link_m3u8);
    expect(video.disableRemotePlayback).toBe(false);
  });
  it('keeps filtering through MSE when native playlist preparation fails',async()=>{
    vi.spyOn(navigator,'userAgent','get').mockReturnValue('iPhone');native='maybe';
    vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('unavailable')));
    const {container}=await mount();
    expect(mocks.instances).toHaveLength(1);expect(mocks.instances[0].config.pLoader).toBeTruthy();
    expect(container.querySelector('video').getAttribute('src')).toBeNull();
  });
  it('never automatically assigns unfiltered native HLS after preparation fails',async()=>{
    vi.spyOn(navigator,'userAgent','get').mockReturnValue('iPhone');native='maybe';Hls.isSupported.mockReturnValue(false);
    vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('unavailable')));
    const {container}=await mount();
    expect(container.querySelector('video').getAttribute('src')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('playlist sạch');
    await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Phát nguồn gốc (chưa lọc quảng cáo)'})));
    expect(container.querySelector('video').getAttribute('src')).toBe(episode.link_m3u8);
  });
  it('tracks repeated WebKit fullscreen cycles without destroying or replacing media',async()=>{
    const {container}=await mount();const video=container.querySelector('video');
    video.webkitEnterFullscreen=vi.fn();video.webkitExitFullscreen=vi.fn();
    for(let i=0;i<4;i++){
      fireEvent(video,new Event('webkitbeginfullscreen'));
      expect(screen.getByRole('button',{name:'Thoát toàn màn hình'})).toBeTruthy();
      fireEvent.click(screen.getByRole('button',{name:'Thoát toàn màn hình'}));expect(video.webkitExitFullscreen).toHaveBeenCalledTimes(i+1);
      fireEvent(video,new Event('webkitendfullscreen'));
      expect(screen.getByRole('button',{name:'Toàn màn hình'})).toBeTruthy();
    }
    expect(mocks.instances).toHaveLength(1);expect(mocks.instances[0].destroy).not.toHaveBeenCalled();
  });
  it('recovers an actual media interruption at the current position, not the old resume',async()=>{
    const {container}=await mount({progress:{position:20}});
    const video=container.querySelector('video');Object.defineProperty(video,'duration',{value:1000,configurable:true});
    fireEvent.loadedMetadata(video);video.currentTime=650;fireEvent.timeUpdate(video);
    await act(async()=>mocks.instances[0].handlers.error(null,{fatal:true,type:'network'}));
    expect(mocks.instances).toHaveLength(2);video.currentTime=0;fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(650);
  });
  it('does not periodically rebuild a healthy stream after ten minutes',async()=>{
    vi.useFakeTimers();
    const {container}=await mount();const video=container.querySelector('video');
    Object.defineProperty(video,'duration',{value:1800,configurable:true});Object.defineProperty(video,'paused',{value:false,configurable:true});
    fireEvent.loadedMetadata(video);
    for(let seconds=0;seconds<900;seconds+=5){
      video.currentTime=seconds;fireEvent.timeUpdate(video);
      await act(async()=>vi.advanceTimersByTime(5000));
    }
    expect(mocks.instances).toHaveLength(1);expect(mocks.instances[0].destroy).not.toHaveBeenCalled();
    expect(video.currentTime).toBe(895);
  });
  it('opens a real embed ahead of a movie trailer when HLS is absent',async()=>{
    const {container}=await mount({movie:{...movie,trailer_url:'https://youtu.be/abcdefghijk'},episode:{...episode,link_m3u8:''}});
    expect(container.querySelector('iframe')?.getAttribute('src')).toBe(episode.link_embed);
    expect(container.textContent).toContain('Nguồn nhúng');
  });
  it('offers original iOS HLS only after an explicit choice, preserving the saved source position',async()=>{
    vi.spyOn(navigator,'userAgent','get').mockReturnValue('iPhone');
    native='maybe';Hls.isSupported.mockReturnValue(false);
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,url:episode.link_m3u8,text:async()=>'#EXTM3U\n#EXTINF:1200,\nfilm.ts\n#EXT-X-ENDLIST'}));
    const {container}=await mount({progress:{position:42}});
    const video=container.querySelector('video');
    fireEvent.error(video);
    expect(screen.getByRole('button',{name:'Phát nguồn gốc (chưa lọc quảng cáo)'})).toBeTruthy();
    await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Phát nguồn gốc (chưa lọc quảng cáo)'})));
    expect(container.textContent).toContain('theo lựa chọn của bạn');
    Object.defineProperty(video,'duration',{value:1200,configurable:true});fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(42);
  });
  it('does not restore a saved position outside the current duration', async () => {
    const { container } = await mount({ progress: { position: 999, completed: false } });
    const video = container.querySelector('video');
    Object.defineProperty(video, 'duration', { value: 100, configurable: true });
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(0);
  });
});
