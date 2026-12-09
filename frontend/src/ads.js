// Conservative classification only. The clean-playlist loader removes confirmed
// standalone inserts before hls.js sees them; no playback-time seeking.
const MAX_BREAK = 120;
export function isKkStream(value) {
  try {return /^(?:[a-z0-9-]+\.)*(?:(?:kkphimplayer\d+|kvp\d+)\.com|phim1280\.tv)$/i.test(new URL(value).hostname);}
  catch {return false;}
}
function insertSignature(fragment, source) {
  if(!isKkStream(source))return false;
  try {
    const url=new URL(fragment.url,source);
    // convertv* clips can contain the actual movie with a burned-in sponsor banner.
    // They are deliberately NOT skipped.
    return url.hostname===new URL(source).hostname && /^\/v\d+\/[a-f0-9]{32}\/segment_\d+\.ts$/i.test(url.pathname);
  } catch {return false;}
}
export function detectAdRanges(fragments=[],source='') {
  const ranges=[];
  const last=fragments.at(-1),end=last?last.start+last.duration:0;
  function add(start,finish,kind){if(Number.isFinite(start)&&Number.isFinite(finish)&&start>=0&&finish>start&&finish-start<=MAX_BREAK&&finish<=end+.01)ranges.push({start,end:finish,kind});}
  let cue=null;
  for(const fragment of fragments){
    for(const [name,value=''] of fragment.tagList||[]){
      const tag=name.replace(/^#?EXT-X-/,'');
      if(tag==='CUE-IN') {if(cue)add(cue.start,fragment.start,'cue');cue=null;}
      if(tag==='CUE-OUT') {
        if(cue&&cue.duration>0)add(cue.start,cue.start+cue.duration,'cue');
        const duration=Number((value.match(/(?:^|,)DURATION=([\d.]+)/i)||[])[1]||value);
        cue={start:fragment.start,duration};
      }
    }
  }
  if(cue&&cue.duration>0)add(cue.start,cue.start+cue.duration,'cue');
  // Never identify an entire playlist, a preroll/postroll or a plain discontinuity as an ad.
  for(let index=0;index<fragments.length;index++){
    if(!insertSignature(fragments[index],source))continue;
    const first=index;
    while(index+1<fragments.length&&insertSignature(fragments[index+1],source))index++;
    const previous=fragments[first-1],following=fragments[index+1];
    if(!previous||!following||!Number.isFinite(previous.cc)||!Number.isFinite(following.cc))continue;
    if(previous.cc===fragments[first].cc||following.cc===fragments[index].cc)continue;
    const group=fragments.slice(first,index+1);
    if(group.some((fragment,index)=>!Number.isFinite(fragment.duration)||fragment.duration<=0||fragment.duration>60||(index>0&&Math.abs(fragment.start-group[index-1].start-group[index-1].duration)>.1)))continue;
    const finish=fragments[index].start+fragments[index].duration;
    if(Math.abs(following.start-finish)>.1)continue;
    add(fragments[first].start,finish,'kk-insert');
  }
  // Merge overlapping boundaries without ever expanding an ad by a guessed time offset.
  const merged=[];
  for(const range of ranges.sort((a,b)=>a.start-b.start)){
    const previous=merged.at(-1);
    if(previous&&range.start<=previous.end+.001){previous.end=Math.max(previous.end,range.end);}
    else merged.push({...range});
  }
  return merged.filter(range=>range.end-range.start<=MAX_BREAK);
}
export function parseAdPlaylist(text,url) {
  const fragments=[];let start=0,duration=null,cc=0,tags=[];
  for(const raw of text.split(/\r?\n/)){
    const line=raw.trim();
    if(line.startsWith('#EXTINF:'))duration=Number(line.slice(8).split(',')[0]);
    else if(line==='#EXT-X-DISCONTINUITY')cc++;
    else if(/^#EXT-X-CUE-(?:OUT|IN)(?::|$)/.test(line)){const at=line.indexOf(':');tags.push([at<0?line.slice(1):line.slice(1,at),at<0?'':line.slice(at+1)]);}
    else if(line&&!line.startsWith('#')&&Number.isFinite(duration)&&duration>0){
      fragments.push({start,duration,cc,tagList:tags,url:new URL(line,url).href});start+=duration;duration=null;tags=[];
    }
  }
  return fragments;
}
