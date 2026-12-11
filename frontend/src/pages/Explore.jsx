import { useEffect, useId, useRef, useState } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, ChevronsLeft, ChevronsRight, Search, X } from 'lucide-react';
import { useApi } from '../api';
import { MovieGrid, State } from '../components';
import { TYPES } from '../config';

export function Pagination({ page, pages, onPage }) {
  const [target,setTarget]=useState(String(page)), id=useId();
  useEffect(()=>setTarget(String(page)),[page]);
  const go=value=>onPage(Math.max(1,Math.min(pages||100000,value)));
  return <nav className="pagination" aria-label="Phân trang">
    <div className="pagination-controls">
      <button aria-label="Trang đầu" disabled={page<=1} onClick={()=>go(1)}><ChevronsLeft size={18}/></button>
      <button aria-label="Trang trước" disabled={page<=1} onClick={()=>go(page-1)}><ArrowLeft size={18}/><span className="pagination-label">Trước</span></button>
      <span aria-live="polite">Trang {page}{pages!=null&&' / '+pages}</span>
      <button aria-label="Trang tiếp" disabled={pages!=null&&page>=pages} onClick={()=>go(page+1)}><span className="pagination-label">Tiếp</span><ArrowRight size={18}/></button>
      <button aria-label="Trang cuối" disabled={pages==null||page>=pages} onClick={()=>go(pages)}><ChevronsRight size={18}/></button>
    </div>
    <form className="page-jump" onSubmit={e=>{e.preventDefault();const value=Number(target);if(target.trim()&&Number.isInteger(value))go(value);}}>
      <label htmlFor={id}>Đến trang</label><input id={id} aria-label="Số trang" type="number" min="1" max={pages||100000} step="1" required value={target} onChange={e=>setTarget(e.target.value)}/><button type="submit">Đi</button>
    </form>
  </nav>;
}
export function FilterBar({ catalogs, params, draft, onDraft, onUpdate, onReset, onSubmit, onClear, routeType }) {
  const searchInput=useRef(null);
  const keyword = params.get('keyword') || '';
  return <div className="filters"><form className="explore-search" role="search" aria-label="Tìm kiếm trong kho phim" onSubmit={onSubmit}><div className="search-field explore-search-field"><Search size={20} aria-hidden="true"/><input ref={searchInput} type="text" autoComplete="off" spellCheck={false} enterKeyHint="search" aria-label="Tìm kiếm phim" placeholder="Tìm tên phim trong kho…" value={draft} onChange={e => onDraft(e.target.value)}/>{draft&&<button className="search-clear" type="button" aria-label="Xóa từ khóa" onClick={()=>{if(onClear)onClear();else onDraft('');searchInput.current?.focus();}}><X size={18}/></button>}</div><button className="search-submit" type="submit" aria-label="Tìm kiếm"><span>Tìm kiếm</span><ArrowRight size={18} aria-hidden="true"/></button></form>
    <div className="filter-row">{!routeType && <label>Loại phim<select aria-label="Loại phim" value={keyword ? '' : params.get('type') || ''} disabled={!!keyword} onChange={e => onUpdate('type', e.target.value)}><option value="">Tất cả</option>{TYPES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>}
      <label>Thể loại<select value={params.get('category') || ''} onChange={e => onUpdate('category', e.target.value)}><option value="">Tất cả thể loại</option>{catalogs.data?.categories.map(c => <option key={c.slug} value={c.slug}>{c.name}</option>)}</select></label>
      <label>Quốc gia<select value={params.get('country') || ''} onChange={e => onUpdate('country', e.target.value)}><option value="">Tất cả quốc gia</option>{catalogs.data?.countries.map(c => <option key={c.slug} value={c.slug}>{c.name}</option>)}</select></label>
      <label>Năm<select value={params.get('year') || ''} onChange={e => onUpdate('year', e.target.value)}><option value="">Tất cả năm</option>{Array.from({ length: new Date().getFullYear() - 1879 }, (_, i) => new Date().getFullYear() - i).map(y => <option key={y}>{y}</option>)}</select></label>
      <label>Sắp xếp<select value={params.get('sort') || ''} onChange={e => onUpdate('sort', e.target.value)}><option value="">Mới cập nhật</option><option value="year-desc">Năm mới nhất</option><option value="year-asc">Năm cũ nhất</option></select></label>
      <button className="reset-filter" onClick={onReset}>Xóa bộ lọc</button></div>
    {keyword && <p className="filter-note">Tìm theo tên trong toàn bộ kho phim; có thể lọc thêm thể loại, quốc gia và năm.</p>}
    {catalogs.error && <p className="inline-error" role="alert">Không tải được bộ lọc. <button className="text-button" onClick={catalogs.retry}>Thử lại</button></p>}
  </div>;
}
export function catalogRange(data) {
  const {currentPage,totalItemsPerPage,totalItems}=data.pagination;
  if(!data.items.length)return '0 phim';
  if(!totalItemsPerPage)return data.items.length+' phim';
  const start=(currentPage-1)*totalItemsPerPage+1,end=start+data.items.length-1;
  return 'Hiển thị '+start.toLocaleString('vi-VN')+'–'+end.toLocaleString('vi-VN')+(totalItems!=null?' / '+totalItems.toLocaleString('vi-VN')+' phim':'');
}
export default function Explore({ catalogs, categoryRoute = false, countryRoute = false }) {
  const route = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const keyword = params.get('keyword') || '';
  const [draft, setDraft] = useState(keyword);
  const timer = useRef();
  useEffect(() => { clearTimeout(timer.current); setDraft(keyword); }, [keyword, route.type, route.slug]);
  useEffect(() => () => clearTimeout(timer.current), []);
  function update(key, value, search = draft) {
    clearTimeout(timer.current);
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    if (key !== 'page') next.delete('page');
    if (key !== 'keyword') { if (search) next.set('keyword', search); else next.delete('keyword'); }
    if (next.get('keyword')) next.delete('type');
    if (categoryRoute && key === 'category' || countryRoute && key === 'country') {
      next.delete(key);
      navigate((value ? (categoryRoute ? '/the-loai/' : '/quoc-gia/') + value : '/kham-pha') + '?' + next);
    } else setParams(next);
  }
  const filters = new URLSearchParams(params);
  if (route.type && !keyword) filters.set('type', route.type);
  if (categoryRoute && !filters.has('category')) filters.set('category', route.slug);
  if (countryRoute && !filters.has('country')) filters.set('country', route.slug);
  const query = new URLSearchParams();
  for (const key of ['keyword', 'type', 'category', 'country', 'year', 'page']) if (filters.get(key)) query.set(key, filters.get(key));
  const sort = params.get('sort');
  if (['year-desc', 'year-asc'].includes(sort)) { query.set('sort_field', 'year'); query.set('sort_type', sort.split('-')[1]); }
  const coverage = useApi('/catalog-status');
  const results = useApi('/movies?' + query);
  const page = Math.max(1, Number(params.get('page')) || 1);
  const categoryName = catalogs.data?.categories.find(c => c.slug === route.slug)?.name;
  const countryName = catalogs.data?.countries.find(c => c.slug === route.slug)?.name;
  const title = keyword ? 'Tìm kiếm phim' : categoryRoute ? categoryName || 'Thể loại' : countryRoute ? countryName || 'Quốc gia' : TYPES.find(([id]) => id === (route.type || params.get('type')))?.[1] || 'Kho phim';
  return <div className="page-content explore-page"><div className="page-heading"><h1>{title}</h1>{results.data?.pagination.totalItems != null && <span className="mono muted">{results.data.pagination.totalItems.toLocaleString('vi-VN')} phim</span>}</div>
    <FilterBar catalogs={catalogs} params={filters} draft={draft} routeType={route.type} onDraft={value => { setDraft(value); clearTimeout(timer.current); timer.current = setTimeout(() => update('keyword', value.trim()), 300); }}
      onUpdate={update} onClear={()=>{setDraft('');update('keyword','');}} onSubmit={e => { e.preventDefault(); update('keyword', draft.trim()); }} onReset={() => { clearTimeout(timer.current); setDraft(''); setParams({}); }}/>
    {coverage.data?.metadataOnly&&<p className="filter-note">{coverage.data.complete?'Đã lập chỉ mục danh sách hai nguồn.':'Đang lập chỉ mục; số lượng hiển thị là phần đã đọc được.'}{coverage.data.unclassified>0&&' Một số phim đang bổ sung thông tin thể loại/quốc gia khi mở; bộ lọc chỉ tính metadata đã biết.'}</p>}
    <section id="ket-qua" className="results-section" data-scroll-section={keyword ? 'Kết quả tìm kiếm' : title} aria-labelledby="results-title"><div className="section-heading"><h2 id="results-title">{keyword ? '“' + keyword + '”' : title}</h2>{results.data?.items.length>0&&<p className="catalog-range">{catalogRange(results.data)}</p>}</div>
      {results.loading || results.error || !results.data?.items.length ? <State {...results}/> : <MovieGrid items={results.data.items}/>}
      {!results.loading && !results.error && results.data?.pagination.totalPages > 0 && <Pagination page={page} pages={results.data.pagination.totalPages} onPage={p => update('page', String(p))}/>}
    </section></div>;
}
