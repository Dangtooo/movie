import { tokenHash } from './passwords';
import type { Env } from './types';

// The link contains the room digest, never the independent creation nonce.
// Binding it to the authenticated account prevents an invitee taking over.
export async function upgradeRoom(request:Request,env:Env,accountId:string){
  const protocol=request.headers.get('Sec-WebSocket-Protocol')||'';
  const match=/^cinevo\.(host|join)\.([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(protocol);
  if(!match||request.headers.get('Upgrade')?.toLowerCase()!=='websocket'||request.headers.get('Origin')!==new URL(request.url).origin)
    return new Response(null,{status:403});
  if(!env.ROOMS)return new Response(null,{status:503});
  const [,role,key,film]=match;
  const id=role==='host'?await tokenHash(`${accountId}:${key}:${film}`):key;
  const room=env.ROOMS.get(env.ROOMS.idFromName(id));
  // Forward no cookies, user names, URLs or arbitrary client headers.
  return room.fetch('https://room.internal/',{headers:{Upgrade:'websocket','Sec-WebSocket-Protocol':protocol,
    'X-Room':id,'X-Film':film,'X-Role':role}});
}

type Seat={host:boolean,film:string,until:number,last:number};
const seat=(socket:WebSocket)=>socket.deserializeAttachment() as Seat;

// No SQL or permanent room data. Hibernation keeps sockets across idle periods.
export class WatchRoom {
  constructor(private ctx:DurableObjectState){}
  peers(){return this.ctx.getWebSockets().filter(s=>s.readyState===1);}
  broadcast(value:object){
    const json=JSON.stringify(value);
    for(const s of this.peers())try{s.send(json);}catch{s.close(1011,'Disconnected');}
  }
  presence(){
    const peers=this.peers();
    this.broadcast({type:'presence',count:peers.length,online:peers.some(s=>seat(s).host)});
  }
  async fetch(req:Request){
    const host=req.headers.get('X-Role')==='host',film=req.headers.get('X-Film')!;
    const peers=this.peers(),leader=peers.find(s=>seat(s).host);
    const pair=new WebSocketPair(),client=pair[0],server=pair[1];
    const response=new Response(null,{status:101,webSocket:client,headers:{'Sec-WebSocket-Protocol':req.headers.get('Sec-WebSocket-Protocol')!}});
    if(!host&&(!leader||seat(leader).film!==film||peers.length>=12)){
      server.accept();server.close(leader&&peers.length>=12?4003:4004,'Unavailable');return response;
    }
    if(host&&leader)leader.close(4005,'Replaced');
    const until=Date.now()+120000;
    server.serializeAttachment({host,film,until,last:0});
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify({type:'welcome',id:req.headers.get('X-Room'),host}));
    this.presence();
    const alarm=await this.ctx.storage.getAlarm();
    if(alarm===null||alarm>until)await this.ctx.storage.setAlarm(until);
    return response;
  }
  webSocketMessage(ws:WebSocket,raw:string|ArrayBuffer){
    const info=seat(ws),now=Date.now();
    if(now>=info.until){ws.close(4001,'Renew');return;}
    if(typeof raw!=='string'||raw.length>256){ws.close(1008,'Invalid');return;}
    if(ws.readyState!==1)return;
    if(!info.host){
      if(raw!=='resync'||now-info.last<1500)return;
      info.last=now;ws.serializeAttachment(info);
      this.peers().find(s=>seat(s).host)?.send('{"type":"resync"}');
      return;
    }
    if(raw==='end'){
      for(const peer of this.peers())peer.close(4000,'Ended');return;
    }
    // Allow short bursts (seek + play) without dropping the final state on jitter.
    if(info.last>now+70)return;
    info.last=Math.max(now,info.last)+70;ws.serializeAttachment(info);
    let data;try{data=JSON.parse(raw);}catch{return;}
    const {position,playing,rate}=data||{};
    if(typeof playing!=='boolean'||!Number.isFinite(position)||position<0||position>604800||!Number.isFinite(rate)||rate<0.25||rate>4)return;
    this.broadcast({type:'sync',position,playing,rate});
  }
  webSocketClose(ws:WebSocket){ws.close(1000,'Closed');this.presence();}
  webSocketError(ws:WebSocket){ws.close(1011,'Disconnected');this.presence();}
  async alarm(){
    const now=Date.now();let next=Infinity;
    for(const s of this.peers()){
      const {until}=seat(s);
      if(until<=now)s.close(4001,'Renew');else next=Math.min(next,until);
    }
    if(Number.isFinite(next))await this.ctx.storage.setAlarm(next);
  }
}
