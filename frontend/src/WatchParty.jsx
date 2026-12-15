import {useEffect,useRef,useState} from 'react';
import {Users, X, Copy, Check} from 'lucide-react';
import {watchUrl} from './playback';
import {cleanToSource,sourceToClean} from './cleanHls';
import './party.css';

const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const digest=async value=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))));
const valid=id=>/^[0-9a-f]{64}$/.test(id||'');
const notices={4000:'Chủ phòng đã kết thúc buổi xem.',4003:'Phòng đã đủ 12 người.',4004:'Không tìm thấy phòng cho tập này. Hãy kiểm tra lại liên kết.',4005:'Phòng đang mở ở cửa sổ khác.'};

// Both clients use original-source seconds even when their filtered HLS playlists differ.
export function follow(video,timeline,packet,elapsed=0){
  if(!video?.readyState)return;
  const target=sourceToClean(packet.position+(packet.playing?elapsed*packet.rate:0),timeline);
  if(Math.abs(video.currentTime-target)>(packet.playing?1:.25))video.currentTime=Math.min(target,video.duration||target);
  if(video.playbackRate!==packet.rate)video.playbackRate=packet.rate;
  if(!packet.playing){if(!video.paused)video.pause();return;}
  if(video.paused&&!video.ended)return video.play();
}

export default function WatchParty({videoRef,timeline,movie,server,episode,available,onFollowing,bingePath}){
  const invitation=new URLSearchParams(location.hash.split('?')[1]).get('room');
  const [panel,setPanel]=useState(!!invitation),[connection,setConnection]=useState(null);
  const [room,setRoom]=useState(''),[count,setCount]=useState(0),[copied,setCopied]=useState(false);
  const [message,setMessage]=useState(''),[blocked,setBlocked]=useState(false);
  const latest=useRef(null),field=useRef(null);
  const identity=JSON.stringify([movie.slug,server.id,episode.slug,...(bingePath?[bingePath]:[])]);
  const host=connection?.host;
  const link=room?location.origin+location.pathname+'#'+watchUrl(movie.slug,server.id,episode.slug)+(bingePath?'':'&source=original')+'&room='+room:'';
  const show=()=>{setPanel(true);setCopied(false);};
  function start(join){
    if(!crypto.subtle)return setMessage('Cần mở Cinevo qua HTTPS để xem chung.');
    if(join&&!valid(invitation))return setMessage('Liên kết mời không hợp lệ.');
    setMessage('Đang kết nối…');setCopied(false);setRoom('');setCount(0);setBlocked(false);
    setConnection({host:!join,key:join?invitation:hex(crypto.getRandomValues(new Uint8Array(32)))});
  }
  function leave(){
    setConnection(null);setRoom('');setCount(0);setPanel(false);setBlocked(false);setMessage('');
  }
  useEffect(()=>{
    if(!connection||!available)return;
    const video=videoRef.current;
    let leaderOnline=false,disconnectTimer;
    let active=true,retries=0,welcomed=false,ws,retryTimer,publishTimer,watchdog,offlineTimer,lastSent=-Infinity;
    const stop=text=>{
      if(!active)return;
      if(!host)video.pause();
      setMessage(text);setPanel(true);setRoom('');setConnection(null);setBlocked(false);
    };
    function publish(){
      if(!host||!welcomed||ws?.readyState!==1||!video.readyState)return;
      clearTimeout(publishTimer);
      const wait=120-(performance.now()-lastSent);
      if(wait>0){publishTimer=setTimeout(publish,wait+5);return;}
      lastSent=performance.now();
      ws.send(JSON.stringify({position:cleanToSource(video.currentTime,timeline.current),playing:!video.paused&&!video.ended&&!video.seeking&&video.readyState>=3,rate:video.playbackRate}));
    }
    function apply(){
      if(!active||host||!leaderOnline||!latest.current)return;
      const packet=latest.current;
      follow(video,timeline.current,packet,(performance.now()-packet.received)/1000)?.catch(()=>{
        if(active&&latest.current?.playing)setBlocked(true);
      });
    }
    function retry(code){
      if(!active)return;
      clearTimeout(watchdog);welcomed=false;leaderOnline=false;
      if(notices[code]&&!(code===4004&&latest.current))return stop(notices[code]);
      if(++retries>6)return stop('Không thể kết nối phòng. Kiểm tra mạng, đăng nhập rồi thử lại.');
      if(code!==4001){setMessage('Đang kết nối lại…');if(!host)video.pause();}
      retryTimer=setTimeout(connect,code===4001?100:Math.min(5000,500*2**retries));
    }
    async function connect(){
      const film=await digest(identity);
      if(!active)return;
      const scheme=location.protocol==='https:'?'wss:':'ws:';
      try{ws=new WebSocket(`${scheme}//${location.host}/api/rooms`,`cinevo.${host?'host':'join'}.${connection.key}.${film}`);}
      catch{return stop('Không thể mở kết nối xem chung.');}
      watchdog=setTimeout(()=>ws.close(),12000);
      ws.onclose=e=>retry(e.code);
      ws.onmessage=e=>{
        if(!active)return;
        const data=JSON.parse(e.data);
        if(data.type==='welcome'){
          clearTimeout(watchdog);welcomed=true;retries=0;setRoom(data.id);setMessage('');
        }else if(data.type==='presence'){
          leaderOnline=data.online;
          setCount(data.count);clearTimeout(offlineTimer);clearTimeout(disconnectTimer);
          if(!data.online){
            setMessage('Đang chờ chủ phòng kết nối lại…');
            disconnectTimer=setTimeout(()=>video.pause(),2000);
            offlineTimer=setTimeout(()=>stop('Chủ phòng đã rời phòng.'),30000);
          }else{setMessage('');publish();}
        }else if(data.type==='sync'&&!host){
          latest.current={...data,received:performance.now()};
          if(!data.playing)setBlocked(false);
          apply();
        }
      };
    }
    onFollowing(!host);
    const events=host?['playing','pause','seeked','ratechange','waiting','ended','canplay']:['loadedmetadata','canplay','seeked','ratechange','play',...(bingePath?['playing','pause']:[])];
    const listener=host?publish:apply;
    for(const event of events)video.addEventListener(event,listener);
    const timer=host?setInterval(publish,5000):null;
    connect();
    return ()=>{
      active=false;latest.current=null;onFollowing(false);
      clearInterval(timer);clearTimeout(retryTimer);clearTimeout(publishTimer);clearTimeout(watchdog);clearTimeout(offlineTimer);
      for(const event of events)video.removeEventListener(event,listener);
      clearTimeout(disconnectTimer);
      if(host&&ws?.readyState===1)ws.send('end');
      ws?.close();
    };
  },[connection,identity,available,videoRef,timeline,onFollowing,host,bingePath]);
  async function copy(){
    try{await navigator.clipboard.writeText(link);setCopied(true);}
    catch{field.current?.select();setMessage('Chọn và sao chép liên kết bên dưới.');}
  }
  return <>
    <button className={'party-button'+(room?' joined':'')} aria-label="Xem chung" aria-expanded={panel} onClick={()=>panel?setPanel(false):show()}><Users size={19}/><b>{room?count+' người':'Xem chung'}</b></button>
    {panel&&<aside className="party-panel" aria-label="Phòng xem chung" onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape')setPanel(false);}}>
      <header><strong>{room?(host?'Bạn là chủ phòng':'Đang xem chung'):'Phòng xem chung'}</strong><button aria-label="Đóng bảng xem chung" onClick={()=>setPanel(false)}><X size={18}/></button></header>
      {!available?<p>Nguồn nhúng không hỗ trợ đồng bộ. Hãy chọn server phát trực tiếp.</p>:<>
        <p>{room?`${count}/12 người · `:''}Chủ phòng điều khiển phát, tạm dừng và tua. {bingePath?'Giữ tốc độ 1× và nhấn Play trong Binge nếu trình duyệt yêu cầu.':'Tốc độ phát cũng được đồng bộ.'} Phòng chỉ dành cho tập này.</p>
        {message&&<p role="status">{message}</p>}
        {room&&<><input ref={field} aria-label="Liên kết mời" value={link} readOnly onFocus={e=>e.target.select()}/><button className="party-action" onClick={copy}>{copied?<Check size={17}/>:<Copy size={17}/>}{copied?'Đã sao chép':'Sao chép liên kết mời'}</button></>}
        {!connection&&<button className="party-action" onClick={()=>start(!!invitation)}>{invitation?'Tham gia phòng':'Tạo phòng'}</button>}
        {connection&&<button className="party-leave" onClick={leave}>{room?(host?'Kết thúc phòng':'Rời phòng'):'Hủy'}</button>}
      </>}
    </aside>}
    {blocked&&<button className="party-enable" onClick={()=>videoRef.current.play().then(()=>setBlocked(false)).catch(()=>setBlocked(true))}>Nhấn để phát cùng mọi người</button>}
  </>;
}
