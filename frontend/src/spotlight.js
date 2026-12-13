// This is a shortlist, not a chart of global views. Shrink tiny samples toward 6.
export function shortlist(items,year=new Date().getFullYear()) {
  const score=m=>{
    const votes=Math.max(0,m.votes||0);
    const rating=((m.rating||6)*votes+300)/(votes+50);
    return rating+Math.log10(1+votes)*1.15-Math.min(7,(year-(m.year||year-10))*1.25);
  };
  const seen=new Set();
  return items.filter(m=>m.thumb_url&&(!m.year||m.year<=year)&&!/trailer|chưa chiếu|sắp chiếu/i.test(m.episode_current))
    .sort((a,b)=>score(b)-score(a)).filter(m=>{
      const id=m.tmdb_id?`${m.tmdb_type}:${m.tmdb_id}`:m.slug;
      if(seen.has(id))return false;
      seen.add(id);return true;
    }).slice(0,12);
}

export function artwork(payload,slug){
  const data=payload?.data;
  if(data?.slug!==slug||!Array.isArray(data.images))return [];
  return data.images.filter(i=>i?.type==='backdrop'&&i.width>=1280&&i.height>=720&&i.width/i.height>=1.4&&i.width/i.height<=2.2&&/^\/[\w-]+\.(jpg|png|webp)$/i.test(i.file_path))
    .sort((a,b)=>Number(!!a.iso_639_1)-Number(!!b.iso_639_1)||b.width-a.width).slice(0,2).map(i=>{
      const root='https://image.tmdb.org/t/p/',url=root+'original'+i.file_path;
      const widths=[780,1280].filter(w=>w<i.width).map(w=>`${root}w${w}${i.file_path} ${w}w`);
      return {url,srcset:[...widths,`${url} ${i.width}w`].join(', ')};
    });
}

export function watchedSeed(records){
  return Object.values(records).filter(m=>m.category?.[0]?.slug&&(m.progress?.completed||m.progress?.position>0))
    .sort((a,b)=>b.progress.event_version-a.progress.event_version)[0];
}
export function related(seed,items,records){
  const seen=new Set(Object.values(records).map(m=>m.slug));
  const matches=(m,key)=>m[key]?.filter(t=>seed[key]?.some(s=>s.slug===t.slug)).length||0;
  const score=m=>matches(m,'category')*5+matches(m,'country')*2+Number(m.type===seed.type)+(m.rating||0)/10;
  return [...new Map(items.map(m=>[m.slug,m])).values()].filter(m=>!seen.has(m.slug)&&matches(m,'category')&&
    !(seed.tmdb_id&&seed.tmdb_id===m.tmdb_id&&seed.tmdb_type===m.tmdb_type)&&!/^trailer/i.test(m.episode_current))
    .sort((a,b)=>score(b)-score(a)).slice(0,16);
}
