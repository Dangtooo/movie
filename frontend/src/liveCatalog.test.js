import { webcrypto } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { liveQuery, livePage, mergePage, ncId, normalizeCard, personalCard, routeQuery } from './liveCatalog';

afterEach(()=>vi.unstubAllGlobals());
it('keeps the historic NC public id and puts only the source routing key in the link',async()=>{
  vi.stubGlobal('crypto',webcrypto);
  const slug='ke-chu-muu-2026';
  const film=await normalizeCard({slug,name:'Kẻ Chủ Mưu',year:'2026',description:'<b>Story</b><script>evil()</script>'},'nc');
  expect(await ncId(slug)).toBe('film-953eb5b0bc832507f8e86054');
  expect(routeQuery(film.slug)).toEqual({nc:slug});
  expect(film.content).toBe('Story');
  expect(personalCard({...film,episodes:[{}]})).toEqual({provider:'nc',sourceSlug:slug,name:film.name,poster_url:'',year:2026});
});
it('prefers KK but never discards a conflicting season, identity, type or sequel',()=>{
  const a={name:'Mưa',year:2025,type:'series',sourceSlug:'mua',tmdb_id:'7',tmdb_season:0};
  const b={...a,name:'Mua',sourceSlug:'rain'};
  expect(mergePage([a],[b])).toEqual([a]);
  for(const patch of [{tmdb_id:'8'},{tmdb_season:1},{type:'single'},{name:'Mưa 2'}])
    expect(mergePage([a],[{...b,...patch}])).toHaveLength(2);
});
it('loads the nested live genre/country lists and preserves both filters during a search',async()=>{
  const fetch=vi.fn(async url=>Response.json({data:{items:url.includes('tim-kiem')?[]:url.endsWith('the-loai')?[{name:'Bí Ẩn',slug:'bi-an'}]:[{name:'Anh',slug:'anh'}]}}));
  vi.stubGlobal('fetch',fetch);
  expect(await liveQuery('/catalogs')).toEqual({categories:[{name:'Bí Ẩn',slug:'bi-an'}],countries:[{name:'Anh',slug:'anh'}]});
  await liveQuery('/movies?keyword=film&category=bi-an&country=anh');
  const query=new URL(fetch.mock.calls.at(-1)[0]).searchParams;
  expect(Object.fromEntries(query)).toMatchObject({keyword:'film',category:'bi-an',country:'anh'});
});
it('coalesces page requests and keeps the healthy source when the other fails',async()=>{
  const fetch=vi.fn(async url=>url.includes('nguonc')?new Response('',{status:503}):Response.json({data:{items:[{slug:'a',name:'A'}],params:{pagination:{totalPages:7}}}}));
  vi.stubGlobal('fetch',fetch);
  const params=new URLSearchParams('keyword=rain&page=2');
  const [page]=await Promise.all([livePage(params),livePage(params)]);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(page).toMatchObject({partial:true,items:[{slug:'a'}],pagination:{currentPage:2,totalPages:7}});
  for(const [url,opts] of fetch.mock.calls){expect(url).toContain('page=2');expect(opts.credentials).toBe('omit');}
});
