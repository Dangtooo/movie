import { beforeEach,expect,it } from 'vitest';
import { writeStore,readStore,saveLocalProgress,continueItems,recordOpen,setStorageScope } from './storage';
const movie={slug:'test',name:'Phim thử'};
beforeEach(()=>{setStorageScope('');writeStore('progress',{});writeStore('daily',{});});
it('keeps measured progress when an iframe opens, and ignores late events',()=>{
  saveLocalProgress(movie,{server:'a',episode_slug:'1',episode_name:'Full',position:40,duration:100,event_version:10});
  saveLocalProgress(movie,{server:'a',episode_slug:'1',event_version:11});
  saveLocalProgress(movie,{server:'a',episode_slug:'1',position:2,duration:100,event_version:9});
  const p=Object.values(readStore('progress',{}))[0].progress;
  expect(p.position).toBe(40);expect(p.duration).toBe(100);expect(p.event_version).toBe(11);
});
it('deduplicates movies, preserves server identity and skips finished episodes',()=>{
  saveLocalProgress(movie,{server:'a',episode_slug:'1',position:30,duration:100,event_version:1});
  saveLocalProgress(movie,{server:'b',episode_slug:'1',position:20,duration:100,event_version:2});
  const rows=continueItems(readStore('progress',{}));expect(rows).toHaveLength(1);expect(rows[0].progress.server).toBe('b');
  saveLocalProgress(movie,{server:'b',episode_slug:'1',position:99,duration:100,event_version:3});
  expect(continueItems(readStore('progress',{}))[0].progress.server).toBe('a');
});
it('stores small metadata instead of every episode URL on each progress tick',()=>{
  saveLocalProgress({...movie,episodes:[{link_m3u8:'https://stream.test/large-list'}],actor:['Actor']},{server:'a',episode_slug:'1',event_version:1,position:5,duration:100});
  const saved=Object.values(readStore('progress',{}))[0];expect(saved.episodes).toBeUndefined();expect(saved.name).toBe('Phim thử');
});
it('daily ranks count actual movie opens only',()=>{recordOpen(movie);recordOpen(movie);expect(readStore('daily',{}).items.test.count).toBe(2);});
it('drops late video cleanup writes after switching storage owners',()=>{
  setStorageScope('old-account');saveLocalProgress(movie,{server:'a',episode_slug:'1',event_version:10,position:40,duration:100});
  setStorageScope('new-account');saveLocalProgress(movie,{server:'a',episode_slug:'1',event_version:11,position:41,duration:100},'old-account');
  expect(readStore('progress',{})).toEqual({});setStorageScope('old-account');expect(Object.values(readStore('progress',{}))[0].progress.position).toBe(40);setStorageScope('');
});
