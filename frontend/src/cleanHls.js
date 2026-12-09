import { detectAdRanges, parseAdPlaylist } from './ads.js';

export function sourceToClean(time,ranges=[]) {
  let removed=0;
  for(const range of ranges){
    if(time<range.start)break;
    if(time<range.end)return range.start-removed;
    removed+=range.end-range.start;
  }
  return Math.max(0,time-removed);
}
export function cleanToSource(time,ranges=[]) {
  let result=time,removed=0;
  for(const range of ranges){
    if(time<range.start-removed)break;
    result+=range.end-range.start;removed+=range.end-range.start;
  }
  return result;
}
function attributes(line){return Object.fromEntries([...line.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)].map(([,key,value])=>[key,value.replace(/^"|"$/g,'')]));}
const emptyResult=(text,reason='')=>({text,ranges:[],removed:0,originalDuration:0,reason});
const sameRanges=(a,b)=>a.length===b.length&&a.every((range,index)=>Math.abs(range.start-b[index].start)<.1&&Math.abs(range.end-b[index].end)<.1);
const interstitial=line=>/^#EXT-X-DATERANGE:/.test(line)&&attributes(line).CLASS==='com.apple.hls.interstitial';

export function cleanMediaPlaylist(text,url) {
  if(typeof text!=='string'||!text.trimStart().startsWith('#EXTM3U')||text.length>2097152)return emptyResult(text,'invalid');
  if(text.includes('#EXT-X-STREAM-INF:'))return emptyResult(text);
  // Live/LL-HLS needs sequence/wall-clock synchronization, not VOD splicing.
  if(!text.includes('#EXT-X-ENDLIST')||/#EXT-X-(?:PART|SKIP|GAP|I-FRAMES-ONLY|DEFINE)(?::|$)/m.test(text))return emptyResult(text,'unsupported');
  const lines=text.split(/\r?\n/),fragments=parseAdPlaylist(text,url),ranges=detectAdRanges(fragments,url);
  if(!ranges.length)return {...emptyResult(lines.filter(line=>!interstitial(line)).join('\n')),originalDuration:fragments.at(-1)?.start+fragments.at(-1)?.duration||0};
  // Unknown timed metadata or encryption formats are left unchanged, not guessed.
  if(lines.some(line=>line.startsWith('#EXT-X-DATERANGE:')&&!interstitial(line)))return emptyResult(text,'timed-metadata');
  const sequence=BigInt((text.match(/^#EXT-X-MEDIA-SEQUENCE:(\d+)/m)||[])[1]||'0');
  const remove=new Set(),replace=new Map(),inject=new Map();
  let index=0,inf=-1,byterange=-1,pdt=-1,key=null,previousRange=null;
  for(let row=0;row<lines.length;row++){
    const line=lines[row].trim();
    if(line.startsWith('#EXT-X-KEY:')){
      const attrs=attributes(line);key={line,attrs};
      if(!['NONE','AES-128'].includes(attrs.METHOD)||(attrs.KEYFORMAT&&attrs.KEYFORMAT!=='identity'))return emptyResult(text,'encryption');
    }
    if(line.startsWith('#EXTINF:'))inf=row;
    if(line.startsWith('#EXT-X-BYTERANGE:'))byterange=row;
    if(line.startsWith('#EXT-X-PROGRAM-DATE-TIME:'))pdt=row;
    if(!line||line.startsWith('#'))continue;
    const fragment=fragments[index];if(!fragment||inf<0)return emptyResult(text,'malformed');
    const overlapping=ranges.find(range=>fragment.start<range.end-.000001&&fragment.start+fragment.duration>range.start+.000001);
    // CUE boundaries inside a segment cannot be removed without cutting film frames.
    if(overlapping&&(fragment.start<overlapping.start-.001||fragment.start+fragment.duration>overlapping.end+.001))return emptyResult(text,'partial-segment');
    if(byterange>=0){
      const match=lines[byterange].match(/^#EXT-X-BYTERANGE:(\d+)(?:@(\d+))?$/);
      if(!match)return emptyResult(text,'byterange');
      const length=Number(match[1]),offset=match[2]!==undefined?Number(match[2]):previousRange?.url===fragment.url?previousRange.end:NaN;
      if(!Number.isSafeInteger(length)||length<=0||!Number.isSafeInteger(offset)||offset<0)return emptyResult(text,'byterange');
      replace.set(byterange,`#EXT-X-BYTERANGE:${length}@${offset}`);previousRange={url:fragment.url,end:offset+length};
    }else previousRange=null;
    if(overlapping){remove.add(row);remove.add(inf);if(byterange>=0)remove.add(byterange);if(pdt>=0)remove.add(pdt);}
    else if(key?.attrs.METHOD==='AES-128'&&!key.attrs.IV){
      // Renumbering HLS segments must not change AES's implicit media-sequence IV.
      const iv=(sequence+BigInt(index)).toString(16).padStart(32,'0');
      inject.set(row,`${key.line},IV=0x${iv}`);
    }
    index++;inf=-1;byterange=-1;pdt=-1;
  }
  if(index!==fragments.length||!remove.size)return emptyResult(text,'malformed');
  const output=[];
  for(let row=0;row<lines.length;row++){
    let line=lines[row];
    if(remove.has(row)||interstitial(line)||/^#EXT-X-(?:PROGRAM-DATE-TIME|CUE-OUT|CUE-IN|CUE-OUT-CONT)(?::|$)/.test(line))continue;
    if(line.startsWith('#EXT-X-START:')){
      const attrs=attributes(line),offset=Number(attrs['TIME-OFFSET']);
      if(Number.isFinite(offset)){
        const end=fragments.at(-1).start+fragments.at(-1).duration;
        const mapped=offset<0?sourceToClean(end+offset,ranges)-sourceToClean(end,ranges):sourceToClean(offset,ranges);
        line=line.replace(/TIME-OFFSET=[^,]+/,'TIME-OFFSET='+mapped);
      }
    }
    if(inject.has(row))output.push(inject.get(row));
    output.push(replace.get(row)||line);
  }
  // Adjacent discontinuities around an omitted insert collapse into one splice.
  const compact=[];let discontinuity=false;
  for(const line of output){
    if(line==='#EXT-X-DISCONTINUITY'){if(discontinuity)continue;discontinuity=true;}
    else if(line.trim()&&!line.startsWith('#'))discontinuity=false;
    compact.push(line);
  }
  return {text:compact.join('\n'),ranges,removed:ranges.reduce((sum,range)=>sum+range.end-range.start,0),originalDuration:fragments.at(-1).start+fragments.at(-1).duration,reason:''};
}

export function createCleanPlaylistLoader(BaseLoader,onTimeline=()=>{}) {
  const state={ranges:null,disabled:false};
  return class CleanPlaylistLoader extends BaseLoader {
    load(context,config,callbacks){
      super.load(context,config,{...callbacks,onSuccess:(response,stats,loaded,network)=>{
        if(typeof response.data!=='string')return callbacks.onSuccess(response,stats,loaded,network);
        const data=response.data,url=response.url||loaded.url;
        if(data.includes('#EXT-X-STREAM-INF:')){
          // Do not desynchronize sidecar audio/subtitle tracks by editing only video.
          if(/^#EXT-X-MEDIA:.*URI=/m.test(data)){state.disabled=true;onTimeline(emptyResult(data,'sidecar-tracks'));}
          return callbacks.onSuccess({...response,data:data.split(/\r?\n/).filter(line=>!interstitial(line)).join('\n')},stats,loaded,network);
        }
        if(state.disabled)return callbacks.onSuccess(response,stats,loaded,network);
        const result=cleanMediaPlaylist(data,url);
        if(state.ranges!==null&&!sameRanges(state.ranges,result.ranges)){
          callbacks.onError({code:0,text:'Các mức chất lượng không cùng timeline.'},loaded,network,stats);return;
        }
        state.ranges=result.ranges;onTimeline(result);
        callbacks.onSuccess({...response,data:result.text},stats,loaded,network);
      }});
    }
  };
}

export function absolutePlaylist(text,url){
  return text.split(/\r?\n/).map(line=>{
    if(line&&!line.startsWith('#'))return new URL(line.trim(),url).href;
    return line.replace(/\bURI="([^"]+)"/g,(_,uri)=>'URI="'+new URL(uri,url).href+'"');
  }).join('\n');
}
export async function prepareNativePlaylist(source,signal){
  const blobs=[];
  const dispose=()=>{for(const url of blobs)URL.revokeObjectURL(url);};
  const makeBlob=text=>{const url=URL.createObjectURL(new Blob([text],{type:'application/vnd.apple.mpegurl'}));blobs.push(url);return url;};
  async function read(url){const response=await fetch(url,{credentials:'omit',signal});if(!response.ok)throw new Error('Không tải được playlist');const text=await response.text();if(text.length>2097152||!text.trimStart().startsWith('#EXTM3U'))throw new Error('Playlist không hợp lệ');return {text,url:response.url||url};}
  try{
    const root=await read(source);
    if(!root.text.includes('#EXT-X-STREAM-INF:')){
      const result=cleanMediaPlaylist(root.text,root.url);
      return {url:result.text===root.text?source:makeBlob(absolutePlaylist(result.text,root.url)),timeline:result,dispose};
    }
    if(/^#EXT-X-MEDIA:.*URI=/m.test(root.text)||root.text.includes('#EXT-X-DEFINE:'))return {url:source,timeline:emptyResult(root.text,'sidecar-tracks'),dispose};
    const lines=root.text.split(/\r?\n/),variants=lines.map((line,row)=>({line:line.trim(),row})).filter(item=>item.line&&!item.line.startsWith('#'));
    if(!variants.length||variants.length>8)return {url:source,timeline:emptyResult(root.text,'variants'),dispose};
    const results=await Promise.all(variants.map(async item=>{const media=await read(new URL(item.line,root.url).href);if(media.text.includes('#EXT-X-STREAM-INF:'))throw new Error('Playlist lồng quá sâu');return {item,media,result:cleanMediaPlaylist(media.text,media.url)};}));
    const timeline=results[0].result;
    if(results.some(value=>!sameRanges(timeline.ranges,value.result.ranges)))return {url:source,timeline:emptyResult(root.text,'variant-timelines'),dispose};
    if(!results.some(value=>value.result.text!==value.media.text))return {url:source,timeline,dispose};
    for(const {item,media,result} of results)lines[item.row]=makeBlob(absolutePlaylist(result.text,media.url));
    return {url:makeBlob(absolutePlaylist(lines.filter(line=>!interstitial(line)).join('\n'),root.url)),timeline,dispose};
  }catch(error){dispose();throw error;}
}
