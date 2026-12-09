import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import Hero from '../Hero';
import { Pagination } from './Explore';
import { Carousel, GenreRow } from '../Carousel';
import { useApi } from '../api';
import { MovieGrid, State } from '../components';
import { continueItems, readStore, useStore, writeStore } from '../storage';
const empty = {}, emptyDaily = { items:{} };
export default function Home({ catalogs, onlyNew = false }) {
  const [params] = useSearchParams(), query=params.get('q') || '';
  const recent=useApi(!query ? '/movies' : null), singles=useApi(!query ? '/movies?type=phim-le' : null), series=useApi(!query ? '/movies?type=phim-bo' : null), animation=useApi(!query ? '/movies?type=hoat-hinh' : null);
  const featured=useApi(!query ? '/featured' : null);
  const television=useApi(!query ? '/movies?type=tv-shows' : null);
  const releases=useApi(!query ? '/movies?year='+new Date().getFullYear() : null);
  const discovery=useApi(!query ? '/discovery' : null), history=useApi(!query ? '/continue' : null);
  const results=useApi(query ? '/movies?keyword='+encodeURIComponent(query)+'&page='+(params.get('page')||1) : null);
  const records=useStore('progress',empty), daily=useStore('daily',emptyDaily);
  useEffect(()=>{if(!history.data)return;const previous=readStore('progress',{}), merged={...previous};let changed=false;
    history.data.items.forEach(m=>{const key=m.slug+'/'+m.progress.server+'/'+m.progress.episode_slug;if(!previous[key]||previous[key].progress.event_version<m.progress.event_version){merged[key]={...previous[key],...m};changed=true;}});if(changed)writeStore('progress',merged);
  },[history.data]);
  if(query) return <div className="search-page page-content"><h1>Kết quả cho “{query}”</h1>{results.loading||results.error||!results.data?.items.length?<State {...results} count={12} empty={'Không tìm thấy kết quả cho “'+query+'”'}/>:<MovieGrid key={query} items={results.data.items}/>}<SearchPages resource={results} params={params}/></div>;
  const all=[...(recent.data?.items||[]),...(singles.data?.items||[]),...(series.data?.items||[]),...(animation.data?.items||[]),...(television.data?.items||[])];
  const unique=[...new Map(all.map(m=>[m.slug,m])).values()];
  const rankedRatings=unique.filter(m=>m.rating>0).sort((a,b)=>b.rating-a.rating).slice(0,18);
  const hero=(discovery.data?.trending?.length?discovery.data.trending:featured.data?.items||recent.data?.items||[]).filter(m=>m.thumb_url).slice(0,6);
  const localTop=daily.date===new Date().toLocaleDateString('en-CA')?Object.values(daily.items).sort((a,b)=>b.count-a.count).slice(0,10).map((m,i)=>({...m.movie,rank:i+1})):[];
  const top=discovery.data?.trending?.length?discovery.data.trending:localTop;
  const progress=continueItems(records);
  return <><Hero movies={hero}/><div className="home-rows">
    {!onlyNew&&progress.length>0&&<Carousel title="Tiếp tục xem" items={progress}/>}
    {recent.data&&<Carousel title="Mới cập nhật" items={recent.data.items} href="/browse"/>}
    {discovery.error&&<div className="row-loading"><State error="Không tải được bảng xếp hạng." retry={discovery.retry}/></div>}
    {top.length>0&&<Carousel title="Top 10 hôm nay" ranked items={top} explanation={discovery.data?.configured?'Thứ hạng TMDB hôm nay, chỉ hiện phim có trong kho':'Theo lượt mở trên trình duyệt này hôm nay'}/>}
    {discovery.data?.trending?.length>0&&<Carousel title="Đang thịnh hành" items={discovery.data.trending}/>}
    {discovery.data?.popular?.length>0&&<Carousel title="Phổ biến" items={discovery.data.popular}/>}
    <Carousel title="Đánh giá cao" items={discovery.data?.top_rated?.length?discovery.data.top_rated:rankedRatings} explanation="Điểm TMDB / IMDb thật do nguồn cung cấp"/>
    {releases.data?<Carousel title="Mới chiếu" items={releases.data.items} href={"/browse?year="+new Date().getFullYear()} explanation={"Phim phát hành năm "+new Date().getFullYear()}/>:<div className="row-loading"><h2>Mới chiếu</h2><State {...releases}/></div>}
    {singles.data&&<Carousel title="Phim lẻ" items={singles.data.items} href="/danh-sach/phim-le"/>}
    {series.data&&<Carousel title="Phim bộ" items={series.data.items} href="/danh-sach/phim-bo"/>}
    {animation.data&&<Carousel title="Hoạt hình" items={animation.data.items} href="/danh-sach/hoat-hinh"/>}
    {television.data&&<Carousel title="TV Shows" items={television.data.items} href="/danh-sach/tv-shows"/>}
    {!onlyNew&&catalogs.data?.categories.map(g=><GenreRow genre={g} key={g.slug}/>)}
  </div></>;
}
function SearchPages({ resource, params }) {
  const [,setParams]=useSearchParams(),page=Number(params.get('page'))||1,pages=resource.data?.pagination.totalPages;
  if(resource.loading||!resource.data?.items.length||!pages||pages<=1)return null;
  const go=n=>{const next=new URLSearchParams(params);next.set('page',n);setParams(next);window.scrollTo({top:0,behavior:'instant'});};
  return <Pagination page={page} pages={pages} onPage={go}/>;
}
