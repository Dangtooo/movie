import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import Hero from '../Hero';
import { Pagination } from './Explore';
import { Carousel, GenreRow } from '../Carousel';
import { useApi } from '../api';
import { MovieGrid, State } from '../components';
import { continueItems, readStore, useStore, writeStore } from '../storage';
import { related, watchedSeed } from '../spotlight';
import { useLive } from '../useLive';
const empty = {};
const fresh=(items,year)=>items.filter(m=>m.year>=year-1&&m.year<=year&&!/trailer|chưa chiếu|sắp chiếu/i.test(m.episode_current||'')&&!(m.type==='series'&&Number(m.time?.match(/\d+/)?.[0])>0&&Number(m.time?.match(/\d+/)?.[0])<10));
export default function Home({ catalogs, onlyNew = false }) {
  const [params] = useSearchParams(), query=params.get('q') || '';
  const year=new Date().getFullYear();
  const recommendations=useLive(!query?'/recommendations':null),home=recommendations.data;
  const fallback=!query&&!recommendations.loading&&!recommendations.error&&!home?.ready;
  const rails=home?.live && !home.partial;
  // Never mistake an old title whose metadata was edited today for a new release.
  const recent=useLive(fallback?'/movies?year='+year:null),singles=useLive(rails?'/rail?type=phim-le':fallback?'/movies?type=phim-le&year='+year:null),
    series=useLive(rails?'/rail?type=phim-bo':fallback?'/movies?type=phim-bo&year='+year:null),animation=useLive(rails?'/rail?type=hoat-hinh':fallback?'/movies?type=hoat-hinh&year='+year:null);
  const television=useLive(rails?'/rail?type=tv-shows':fallback?'/movies?type=tv-shows&year='+year:null);
  const discovery=useLive(!query ? '/discovery' : null), history=useApi(!query ? '/continue' : null);
  const results=useLive(query ? '/movies?keyword='+encodeURIComponent(query)+'&page='+(params.get('page')||1) : null);
  const records=useStore('progress',empty);
  const seed=!onlyNew&&!query&&watchedSeed(records);
  const similar=useLive(seed?'/movies?category='+encodeURIComponent(seed.category[0].slug):null);
  useEffect(()=>{if(!history.data)return;const previous=readStore('progress',{}), merged={...previous};let changed=false;
    history.data.items.forEach(m=>{const key=m.slug+'/'+m.progress.server+'/'+m.progress.episode_slug;if(!previous[key]||previous[key].progress.event_version<m.progress.event_version){merged[key]={...previous[key],...m};changed=true;}});if(changed)writeStore('progress',merged);
  },[history.data]);
  if(query) return <div className="search-page page-content"><h1>Kết quả cho “{query}”</h1>{results.loading||results.error||!results.data?.items.length?<State {...results} count={12} empty={'Không tìm thấy kết quả cho “'+query+'”'}/>:<MovieGrid key={query} items={results.data.items}/>}<SearchPages resource={results} params={params}/></div>;
  if(recommendations.error)return <div className="page-content"><State {...recommendations}/></div>;
  const rows={recent:fresh(home?.ready?home.recent||[]:recent.data?.items||[],year),
    singles:fresh(rails&&singles.data?.items.length?singles.data.items:home?.ready?home.new_movies||[]:singles.data?.items||[],year),
    series:fresh(rails&&series.data?.items.length?series.data.items:home?.ready?home.new_series||[]:series.data?.items||[],year),
    animation:fresh(rails&&animation.data?.items.length?animation.data.items:home?.ready?home.animation||[]:animation.data?.items||[],year),
    television:fresh(rails&&television.data?.items.length?television.data.items:home?.ready?home.television||[]:television.data?.items||[],year)};
  const all=[...rows.recent,...rows.singles,...rows.series,...rows.animation];
  const unique=[...new Map(all.map(m=>[m.slug,m])).values()];
  const rankedRatings=unique.filter(m=>m.rating>0).sort((a,b)=>b.rating-a.rating).slice(0,18);
  const hero=(discovery.data?.trending?.length?discovery.data.trending:home?.hero?.length?home.hero:rows.recent).filter(m=>m.thumb_url||m.poster_url).slice(0,6);
  const top=discovery.data?.configured?discovery.data.trending||[]:[];
  const progress=continueItems(records);
  return <><Hero movies={hero}/><div className="home-rows">
    {!onlyNew&&progress.length>0&&<Carousel title="Tiếp tục xem" items={progress}/>}
    {seed&&<Carousel title={'Vì bạn đã xem “'+seed.name+'”'} items={related(seed,[...(similar.data?.items||[]),...unique,...(home?.featured||[])],records)}/>}
    {rows.recent.length>0&&<Carousel title="Mới ra mắt" items={rows.recent} href={"/browse?year="+year} explanation="Phim phát hành trong năm nay và năm trước, không xếp theo lần sửa metadata"/>}
    {home?.featured?.length>0&&<Carousel title="Phim nổi bật" items={home.featured} explanation="Ưu tiên phim gần đây có nhiều lượt đánh giá và điểm tốt, không phải bảng xếp hạng lượt xem"/>}
    {discovery.error&&<div className="row-loading"><State error="Không tải được bảng xếp hạng." retry={discovery.retry}/></div>}
    {top.length>0&&<Carousel title="Top 10 hôm nay" ranked items={top} explanation="Thứ hạng TMDB hôm nay, chỉ hiện phim có trong kho"/>}
    {discovery.data?.trending?.length>0&&<Carousel title="Đang thịnh hành" items={discovery.data.trending}/>}
    {discovery.data?.popular?.length>0&&<Carousel title="Phổ biến" items={discovery.data.popular}/>}
    <Carousel title="Đánh giá cao" items={discovery.data?.top_rated?.length?discovery.data.top_rated:rankedRatings} explanation="Điểm TMDB / IMDb thật do nguồn cung cấp"/>
    {!home?.ready&&(recommendations.loading||!rows.recent.length)&&<div className="row-loading"><h2>Mới chiếu</h2><State {...(recommendations.loading?recommendations:recent)} empty="Chưa có gợi ý phim mới. Vui lòng thử lại sau."/></div>}
    {rows.singles.length>0&&<Carousel title="Phim lẻ mới" items={rows.singles} href="/danh-sach/phim-le"/>}
    {rows.series.length>0&&<Carousel title="Phim bộ mới" items={rows.series} href="/danh-sach/phim-bo"/>}
    {rows.animation.length>0&&<Carousel title="Hoạt hình mới" items={rows.animation} href="/danh-sach/hoat-hinh"/>}
    {rows.television.length>0&&<Carousel title="TV Shows" items={rows.television} href="/danh-sach/tv-shows"/>}
    {!onlyNew&&catalogs.data?.categories.map(g=><GenreRow genre={g} items={unique.filter(m=>m.category?.some(tag=>tag.slug===g.slug))} key={g.slug}/>)}
  </div></>;
}
function SearchPages({ resource, params }) {
  const [,setParams]=useSearchParams(),page=Number(params.get('page'))||1,pages=resource.data?.pagination.totalPages;
  if(resource.loading||!resource.data?.items.length||!pages||pages<=1)return null;
  const go=n=>{const next=new URLSearchParams(params);next.set('page',n);setParams(next);window.scrollTo({top:0,behavior:'instant'});};
  return <Pagination page={page} pages={pages} onPage={go}/>;
}
