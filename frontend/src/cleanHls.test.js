import {afterEach,expect,it,vi} from 'vitest';
import {absolutePlaylist,cleanMediaPlaylist,cleanToSource,sourceToClean,createCleanPlaylistLoader,prepareNativePlaylist} from './cleanHls';
import {parseAdPlaylist} from './ads';
const url='https://a.kvp1202.com/movie/index.m3u8',ad='/v9/'+ 'd'.repeat(32)+'/segment_0001.ts';
const fixture=()=>`#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:901\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:901.48,\nfilm-a.ts\n#EXT-X-DISCONTINUITY\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:34.7,\n${ad}\n#EXT-X-DISCONTINUITY\n#EXTINF:2068.04,\nfilm-b.ts\n#EXT-X-ENDLIST`;
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
it('delivers a shorter playlist with no ad URI or duration before the player can request any segment',()=>{
 const result=cleanMediaPlaylist(fixture(),url);expect(result.removed).toBeCloseTo(34.7);expect(result.originalDuration).toBeCloseTo(3004.22);expect(result.text).not.toContain(ad);expect(result.text).not.toContain('#EXTINF:34.7');expect(result.text).toContain('film-a.ts');expect(result.text).toContain('film-b.ts');
 expect(parseAdPlaylist(result.text,url).reduce((sum,fragment)=>sum+fragment.duration,0)).toBeCloseTo(2969.52);expect((result.text.match(/#EXT-X-DISCONTINUITY/g)||[]).length).toBe(1);
});
it('keeps source and clean resume coordinates reversible, including a saved position inside a removed spot',()=>{
 const ranges=[{start:10,end:20},{start:40,end:45}];
 for(const time of [0,5,20,30,45,50])expect(cleanToSource(sourceToClean(time,ranges),ranges)).toBe(time);
 expect(sourceToClean(15,ranges)).toBe(10);expect(cleanToSource(10,ranges)).toBe(20);expect(sourceToClean(50,ranges)).toBe(35);
});
it('does not edit film segments or an unbounded root-v playlist',()=>{
 const plain='#EXTM3U\n#EXTINF:34.7,\n'+ad+'\n#EXT-X-ENDLIST';expect(cleanMediaPlaylist(plain,url).text).toBe(plain);
});
it('preserves AES-128 implicit IVs from ORIGINAL sequence numbers after removing a segment',()=>{
 const text='#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:10\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:2,\na.ts\n#EXT-X-CUE-OUT:2\n#EXTINF:2,\nad.ts\n#EXT-X-CUE-IN\n#EXTINF:2,\nb.ts\n#EXT-X-ENDLIST';
 const result=cleanMediaPlaylist(text,url);expect(result.text).toContain('IV=0x0000000000000000000000000000000a');expect(result.text).toContain('IV=0x0000000000000000000000000000000c');expect(result.text).not.toContain('ad.ts');expect(result.text).toContain('URI="key.bin"');
});
it('keeps original explicit AES IVs, key changes and init maps',()=>{
 const text=fixture().replace('#EXTINF:901.48,','#EXT-X-KEY:METHOD=AES-128,URI="key1",IV=0x01\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:901.48,');
 const result=cleanMediaPlaylist(text,url);expect(result.text).toContain('IV=0x01');expect(result.text).toContain('#EXT-X-KEY:METHOD=NONE');expect(result.text).toContain('init.mp4');
});
it('expands implicit byte offsets before removing a byte-range segment',()=>{
 const text='#EXTM3U\n#EXTINF:2,\n#EXT-X-BYTERANGE:10@0\nmedia.ts\n#EXT-X-CUE-OUT:2\n#EXTINF:2,\n#EXT-X-BYTERANGE:20\nmedia.ts\n#EXT-X-CUE-IN\n#EXTINF:2,\n#EXT-X-BYTERANGE:10\nmedia.ts\n#EXT-X-ENDLIST';
 const result=cleanMediaPlaylist(text,url);expect(result.text).toContain('#EXT-X-BYTERANGE:10@30');expect(result.text).not.toContain('#EXT-X-BYTERANGE:20');
});
it('leaves unsupported live, partial-segment cues and unfamiliar encryption unchanged',()=>{
 const live=fixture().replace('#EXT-X-ENDLIST','');expect(cleanMediaPlaylist(live,url).text).toBe(live);
 const drm=fixture().replace('METHOD=NONE','METHOD=SAMPLE-AES,URI="key"');expect(cleanMediaPlaylist(drm,url).text).toBe(drm);
 const partial='#EXTM3U\n#EXT-X-CUE-OUT:1\n#EXTINF:2,\na.ts\n#EXTINF:2,\nb.ts\n#EXT-X-ENDLIST';expect(cleanMediaPlaylist(partial,url).text).toBe(partial);
});
it('removes an external Apple interstitial declaration without deleting movie duration',()=>{
 const text='#EXTM3U\n#EXT-X-DATERANGE:ID="ad",CLASS="com.apple.hls.interstitial",X-ASSET-URI="https://ad.test/ad.m3u8"\n#EXTINF:10,\nfilm.ts\n#EXT-X-ENDLIST';
 const result=cleanMediaPlaylist(text,url);expect(result.text).not.toContain('ad.test');expect(result.removed).toBe(0);expect(result.text).toContain('#EXTINF:10');
});
it('filters onSuccess before hls.js parses anything and retains inherited abort/destroy behavior',()=>{
 class Base{load(c,config,callbacks){this.callbacks=callbacks;}abort=vi.fn();destroy=vi.fn();}
 const timeline=vi.fn(),Loader=createCleanPlaylistLoader(Base,timeline),loader=new Loader(),success=vi.fn();loader.load({url},{},{onSuccess:success});loader.callbacks.onSuccess({url,data:fixture()},{},{url},null);
 expect(success.mock.calls[0][0].data).not.toContain(ad);expect(timeline.mock.calls[0][0].removed).toBeCloseTo(34.7);loader.abort();loader.destroy();expect(loader.abort).toHaveBeenCalledOnce();expect(loader.destroy).toHaveBeenCalledOnce();
});
it('does not independently trim video when a master has external audio/subtitle tracks',()=>{
 class Base{load(c,config,callbacks){this.callbacks=callbacks;}}
 const Loader=createCleanPlaylistLoader(Base),loader=new Loader(),success=vi.fn();loader.load({url},{},{onSuccess:success});const master='#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=100\nvideo.m3u8';loader.callbacks.onSuccess({url,data:master},{},{url},null);loader.callbacks.onSuccess({url,data:fixture()},{},{url},null);expect(success.mock.calls[1][0].data).toBe(fixture());
});
it('rejects a quality switch with inconsistent edit boundaries instead of changing the video clock mid-playback',()=>{
 class Base{load(c,config,callbacks){this.callbacks=callbacks;}}
 const Loader=createCleanPlaylistLoader(Base),loader=new Loader(),success=vi.fn(),error=vi.fn();loader.load({url},{},{onSuccess:success,onError:error});loader.callbacks.onSuccess({url,data:fixture()},{},{url},null);loader.callbacks.onSuccess({url,data:fixture().replace('901.48','905.48')},{},{url},null);expect(error).toHaveBeenCalledOnce();expect(success).toHaveBeenCalledOnce();
});
it('makes native blob manifests resolve segments, keys and maps against the ORIGINAL upstream URL',()=>{
 const output=absolutePlaylist('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:2,\npart.ts',url);expect(output).toContain('https://a.kvp1202.com/movie/key.bin');expect(output).toContain('https://a.kvp1202.com/movie/init.mp4');expect(output).toContain('https://a.kvp1202.com/movie/part.ts');
});
it('builds all native master variants as clean playlists and releases their blob URLs',async()=>{
 const master='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nlow/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000\nhigh/index.m3u8';let id=0;
 vi.stubGlobal('URL',class extends URL{static createObjectURL=vi.fn(()=>`blob:variant-${++id}`);static revokeObjectURL=vi.fn();});
 const fetchMock=vi.fn(async source=>({ok:true,url:source,text:async()=>source===url?master:fixture()}));vi.stubGlobal('fetch',fetchMock);
 const prepared=await prepareNativePlaylist(url,new AbortController().signal);expect(fetchMock).toHaveBeenCalledTimes(3);expect(URL.createObjectURL).toHaveBeenCalledTimes(3);expect(prepared.timeline.removed).toBeCloseTo(34.7);prepared.dispose();expect(URL.revokeObjectURL).toHaveBeenCalledTimes(3);
});
it('does not turn an aborted native preparation into a video source',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>{throw new DOMException('Aborted','AbortError');}));
 await expect(prepareNativePlaylist(url,new AbortController().signal)).rejects.toHaveProperty('name','AbortError');
});
it('prepares and revokes a native clean playlist without ever fetching the ad media',async()=>{
 const fetchMock=vi.fn().mockResolvedValue({ok:true,url,text:async()=>fixture()});vi.stubGlobal('fetch',fetchMock);vi.stubGlobal('URL',class extends URL{static createObjectURL=vi.fn(()=>'blob:clean');static revokeObjectURL=vi.fn();});
 const prepared=await prepareNativePlaylist(url,new AbortController().signal);expect(prepared.url).toBe('blob:clean');expect(fetchMock).toHaveBeenCalledTimes(1);prepared.dispose();expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:clean');
});
