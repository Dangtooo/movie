import {describe,it,expect,vi,afterEach} from 'vitest';
import {isAppleTouch,isHlsSource,hlsBufferConfig,toggleFullscreen,playerDiagnostic,playerDiagnostics} from './videoPlatform';
afterEach(()=>vi.restoreAllMocks());
describe('Apple playback and fullscreen policy',()=>{
  it('recognizes iPhone and desktop-mode iPad, not ordinary Mac/Android',()=>{
    expect(isAppleTouch({userAgent:'iPhone OS 18',platform:'iPhone'})).toBe(true);
    expect(isAppleTouch({userAgent:'Macintosh',platform:'MacIntel',maxTouchPoints:5})).toBe(true);
    expect(isAppleTouch({userAgent:'Macintosh',platform:'MacIntel',maxTouchPoints:0})).toBe(false);
    expect(isAppleTouch({userAgent:'Android',platform:'Linux'})).toBe(false);
  });
  it('uses the HLS field hint for signed extensionless URLs without mistaking MP4 for a manifest',()=>{
    const source='https://cdn.test/play?id=abc';
    expect(isHlsSource(source,{link_m3u8:source})).toBe(true);
    expect(isHlsSource('',{link_m3u8:''})).toBe(false);
    expect(isHlsSource('https://cdn.test/video.mp4',{link_m3u8:'https://cdn.test/video.mp4'})).toBe(false);
  });
  it('bounds both forward and retained back buffer instead of growing for an entire film',()=>{
    expect(hlsBufferConfig(true)).toMatchObject({maxBufferLength:30,backBufferLength:20,maxMaxBufferLength:60});
    expect(hlsBufferConfig(true).maxBufferSize).toBeLessThanOrEqual(24*1024*1024);
    expect(hlsBufferConfig(false).backBufferLength).toBe(60);
  });
  it('prefers native Apple fullscreen directly inside the user gesture and can exit it',async()=>{
    const video={webkitEnterFullscreen:vi.fn(),webkitExitFullscreen:vi.fn(),webkitDisplayingFullscreen:false};
    const root={requestFullscreen:vi.fn()};
    await toggleFullscreen(root,video,true);expect(video.webkitEnterFullscreen).toHaveBeenCalledOnce();
    expect(root.requestFullscreen).not.toHaveBeenCalled();
    video.webkitDisplayingFullscreen=true;await toggleFullscreen(root,video,true);
    expect(video.webkitExitFullscreen).toHaveBeenCalledOnce();
  });
  it('falls back after a rejected element fullscreen request',async()=>{
    const video={webkitEnterFullscreen:vi.fn()};
    await toggleFullscreen({requestFullscreen:vi.fn().mockRejectedValue(new Error('unsupported'))},video,false);
    expect(video.webkitEnterFullscreen).toHaveBeenCalledOnce();
  });
  it('keeps bounded diagnostic records without source URLs or secrets',()=>{
    for(let i=0;i<100;i++)playerDiagnostic('test',{currentTime:i,src:'https://private.test/?token=secret',error:{code:3}},'native');
    expect(playerDiagnostics()).toHaveLength(60);
    expect(JSON.stringify(playerDiagnostics())).not.toMatch(/private|secret|token|src/);
  });
});
