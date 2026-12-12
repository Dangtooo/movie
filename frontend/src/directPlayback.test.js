import {ncId} from './liveCatalog';
import {webcrypto} from 'node:crypto';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {directPlayback,normalizeServers} from './directPlayback';

beforeEach(()=>vi.stubGlobal('crypto',webcrypto));
afterEach(()=>vi.unstubAllGlobals());
const ep={slug:'1',name:'Một',link_m3u8:'//video.test/1.m3u8',link_embed:'javascript:bad()'};
it('matches Python server hashes and rejects unsafe URLs',async()=>{
  const group={server_name:'Vietsub',server_data:[ep,{slug:'2',link_embed:'https://user@video.test/'}]};
  const result=await normalizeServers({episodes:[group,group]},'kk');
  expect(result.map(s=>s.id)).toEqual(['31d280a329bf7f5f','5c55a4bb9f17d2d0']);
  expect(result[0].server_data[0]).toEqual({...ep,link_m3u8:'https://video.test/1.m3u8',link_embed:''});
  expect(result[0].server_data[1].link_embed).toBe('');
});
it('routes NC by original slug, retains public id, omits cookies, and parses embeds',async()=>{
  const fetchMock=vi.fn(async()=>Response.json({movie:{name:'Source',slug:'source',episodes:{server_name:'Vietsub',items:[{slug:'full',embed:'https://embed.test/player'}]}}}));
  vi.stubGlobal('fetch',fetchMock);
  const movie=await directPlayback({slug:await ncId('source'),sourceSlug:'source',provider:'nc'});
  expect(fetchMock).toHaveBeenCalledWith('https://phim.nguonc.com/api/film/source',expect.objectContaining({mode:'cors',credentials:'omit',headers:{Accept:'application/json'}}));
  expect(movie.slug).toBe(await ncId('source'));expect(movie.episodes[0].id).toBe('7f9c8de18d31f476');
  expect(movie.episodes[0].server_data[0].link_embed).toBe('https://embed.test/player');
});
it('never retries through the Worker after denied access, network failure or mismatched identity',async()=>{
  const fetchMock=vi.fn().mockResolvedValueOnce(new Response('',{status:403})).mockRejectedValueOnce(new TypeError('CORS'))
    .mockResolvedValueOnce(Response.json({movie:{slug:'other'}})).mockResolvedValueOnce(new Response('',{status:429}));
  vi.stubGlobal('fetch',fetchMock);
  const info={provider:'kk',sourceSlug:'test'};
  await expect(directPlayback({...info,sourceSlug:'../bad'})).rejects.toThrow();
  await expect(directPlayback(info)).rejects.toMatchObject({status:403});
  await expect(directPlayback(info)).rejects.toThrow('trình duyệt');
  await expect(directPlayback(info)).rejects.toThrow('đúng phim');
  await expect(directPlayback(info)).rejects.toMatchObject({manualOnly:true,code:'SOURCE_RATE_LIMITED'});
  expect(fetchMock).toHaveBeenCalledTimes(4);
});
