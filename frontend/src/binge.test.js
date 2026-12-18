import {expect,it,vi} from 'vitest';
import {BINGE_ORIGIN,BingeMedia,bingePath,bingeUrl,withBinge} from './binge';
import {normalizeCard} from './liveCatalog';
import {follow} from './WatchParty';

const full={name:'Full',slug:'full',link_m3u8:'https://example.test/video.m3u8'};
const episode={name:'Tập 02',slug:'tap-02'};
const tv={tmdb_type:'tv',tmdb_season:4,tmdb_id:'153312'};
it('uses trusted movie IDs without changing the artwork or old resume IDs',async()=>{
  const movie=await normalizeCard({slug:'film',name:'Film',poster_url:'https://images.test/poster.jpg',tmdb:{type:'movie',id:68721},imdb:{id:'tt1300854'}},'kk');
  expect(movie.poster_url).toBe('https://images.test/poster.jpg');
  const group={id:'server',server_data:[full]};
  expect(withBinge(movie,[group])[0]).toEqual({id:group.id,server_data:[{...full,binge:'/embed/movie/68721'}]});
  expect(bingePath({...movie,tmdb_id:''},full)).toBe('/embed/movie/tt1300854');
  expect(withBinge(movie,[])[0].server_data[0].binge).toBe('/embed/movie/68721');
  expect(withBinge({tmdb_id:'0',imdb_id:'../bad'},[group])).toEqual([group]);
});
it('uses show, season and actual episode, not the list index; leaves specials to the original player',()=>{
  expect(bingePath(tv,episode)).toBe('/embed/tv/153312/4/2');
  expect(bingePath({...tv,tmdb_season:0},episode)).toBeNull();
  expect(bingePath(tv,{slug:'special',name:'OVA'})).toBeNull();
  expect(bingePath(tv,{slug:'tap-1',name:'Tập 2'})).toBeNull();
  expect(bingePath({type:'series',name:'Tên (Phần 3)',imdb_id:'tt0903747'},episode)).toBe('/embed/tv/tt0903747/3/2');
  const url=new URL(bingeUrl(bingePath(tv,episode),true));
  expect(url.origin).toBe(BINGE_ORIGIN);expect(Object.fromEntries(url.searchParams)).toMatchObject({autoplay:'0',autonext:'0',episodes:'0',next:'0',resume:'0',sub_lang:'vie',sub_os:'1'});
});
it('only accepts signals from the mounted Binge window and targets commands to that exact origin',()=>{
  const clock=vi.spyOn(performance,'now').mockReturnValue(1000);
  const source={postMessage:vi.fn()},media=new BingeMedia({current:{contentWindow:source}});
  const signal=(event,info,overrides)=>media.receive({origin:BINGE_ORIGIN,source,data:{source:'bingeapi_player',event,info},...overrides});
  media.pause();expect(source.postMessage).not.toHaveBeenCalled();
  signal('time',90,{origin:'https://fake.test'});signal('time',110,{source:{}});signal('time',-1);signal('time',Infinity);
  expect(media.currentTime).toBe(0);expect(media.readyState).toBe(0);
  signal('duration',500);signal('time',10);
  follow(media,[],{playing:true,position:45,rate:1});
  expect(source.postMessage.mock.calls).toEqual([[{source:'bingeapi_player_command',command:'seek',value:45},BINGE_ORIGIN],[{source:'bingeapi_player_command',command:'play',value:undefined},BINGE_ORIGIN]]);
  signal('play');signal('seek',45);expect(media.paused).toBe(false);expect(media.currentTime).toBe(45);
  clock.mockReturnValue(1800);expect(media.currentTime).toBeCloseTo(45.8);
  signal('buffering',true);clock.mockReturnValue(3000);expect(media.currentTime).toBeCloseTo(45.8);
  signal('buffering',false);clock.mockReturnValue(3300);expect(media.currentTime).toBeCloseTo(46.1);
  clock.mockRestore();
  follow(media,[],{playing:false,position:45,rate:1});expect(source.postMessage.mock.calls.at(-1)[0].command).toBe('pause');
});
