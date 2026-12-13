import {expect,it} from 'vitest';
import {artwork,related,shortlist,watchedSeed} from './spotlight';

it('weights vote confidence and recency rather than the order of edits',()=>{
  const film={year:2026,thumb_url:'wide',slug:'popular',votes:2100,rating:7.7};
  const items=[{...film,slug:'one',votes:1,rating:10},{...film,slug:'old',year:2002,votes:20000},film,
    {...film,slug:'preview',episode_current:'Trailer'},{...film,slug:'future',year:2027}];
  expect(shortlist(items,2026).map(m=>m.slug)).toEqual(['popular','one','old']);
});
it('only builds responsive images for the requested movie and verified wide files',()=>{
  const hd={width:3840,height:2160,file_path:'/wide.jpg',type:'backdrop'};
  const result={data:{slug:'film',images:[{...hd,width:640},{...hd,file_path:'//bad.host/a.jpg'},hd]}};
  expect(artwork(result,'other')).toEqual([]);
  expect(artwork(result,'film')).toHaveLength(1);
  expect(artwork(result,'film')[0].srcset).toContain('3840w');
});
it('uses watched titles including completed ones, not empty opens, and excludes watched results',()=>{
  const a={slug:'a'},b={slug:'b'};
  const seed={slug:'seen',category:[a,b],progress:{completed:true,event_version:3}};
  const records={seed,other:{slug:'open',category:[b],progress:{position:0,event_version:4}}};
  expect(watchedSeed(records)).toBe(seed);
  expect(related(seed,[seed,{slug:'first',category:[b]},{slug:'best',category:[a,b]},{slug:'none',category:[]}],records).map(m=>m.slug)).toEqual(['best','first']);
});
