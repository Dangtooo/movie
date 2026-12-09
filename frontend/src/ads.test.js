import {expect,it} from 'vitest';
import {detectAdRanges,parseAdPlaylist} from './ads';
const source='https://s6.kkphimplayer6.com/episode/index.m3u8';
function fragments(){return [
 {start:0,duration:901.48,cc:0,url:'movie-a.ts'},
 {start:901.48,duration:5.833,cc:1,url:'/v9/'+'a'.repeat(32)+'/segment_0001.ts'},
 {start:907.313,duration:28.867,cc:1,url:'/v9/'+'a'.repeat(32)+'/segment_0002.ts'},
 {start:936.18,duration:500,cc:2,url:'movie-b.ts'}
];}
it('identifies the observed bounded KK insert without assuming a fixed 15-minute skip',()=>{
 const ranges=detectAdRanges(fragments(),source);expect(ranges).toEqual([{start:901.48,end:936.18,kind:'kk-insert'}]);
 expect(detectAdRanges(fragments(),'https://s4.phim1280.tv/episode/index.m3u8')).toEqual(ranges);
});
it('does not skip convertv film scenes just because a sponsor banner is burned in',()=>{
 const list=[{start:0,duration:176.84,cc:0,url:'film-a.ts'},{start:176.84,duration:4.68,cc:1,url:'convertv10/EoTFZybM.ts'},{start:181.52,duration:6.12,cc:3,url:'convertv10/6cLXOYMm.ts'},{start:187.64,duration:100,cc:4,url:'film-b.ts'}];
 expect(detectAdRanges(list,source)).toEqual([]);
});
it('does not skip NguonC/unknown hosts, whole videos or ordinary discontinuities',()=>{
 expect(detectAdRanges(fragments(),'https://other.test/movie.m3u8')).toEqual([]);
 expect(detectAdRanges(fragments().slice(1,3),source)).toEqual([]);
 const ordinary=fragments().map(fragment=>({...fragment,url:'normal-film.ts'}));expect(detectAdRanges(ordinary,source)).toEqual([]);
 const unbounded=fragments().map(fragment=>({...fragment,cc:0}));expect(detectAdRanges(unbounded,source)).toEqual([]);
});
it('rejects overly long inserts and leaves the final scene alone',()=>{
 const list=fragments();list[2].duration=130;list[3].start=1037.313;expect(detectAdRanges(list,source)).toEqual([]);
 expect(detectAdRanges(fragments().slice(0,3),source)).toEqual([]);
});
it('honors explicit CUE-IN instead of skipping the declared maximum into movie content',()=>{
 const list=[{start:0,duration:10,url:'film-a.ts'},{start:10,duration:15,url:'spot.ts',tagList:[['EXT-X-CUE-OUT','30']]},{start:25,duration:100,url:'film-b.ts',tagList:[['EXT-X-CUE-IN']]}];
 expect(detectAdRanges(list,'https://other.test/movie.m3u8')).toEqual([{start:10,end:25,kind:'cue'}]);
});
it('parses native HLS metadata without rewriting encryption or timestamps',()=>{
 const text='#EXTM3U\n#EXTINF:901.48,\nfilm.ts\n#EXT-X-DISCONTINUITY\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:34.7,\n/v9/'+ 'a'.repeat(32)+'/segment_0001.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:100,\nfilm2.ts\n#EXT-X-ENDLIST';
 const list=parseAdPlaylist(text,source);expect(list[1].start).toBe(901.48);expect(detectAdRanges(list,source)[0].end).toBeCloseTo(936.18);expect(text).toContain('#EXT-X-KEY:METHOD=NONE');
});
