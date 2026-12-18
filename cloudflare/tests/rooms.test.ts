import {it,expect,vi} from 'vitest';
import {WatchRoom} from '../src/rooms';

function seat(host:boolean){
  let data={host,until:Date.now()+120000,last:0};
  return {readyState:1,deserializeAttachment:()=>data,serializeAttachment:(state:typeof data)=>{data=state;},send:vi.fn(),close:vi.fn()} as unknown as WebSocket;
}
it('only the host can broadcast valid playback fields or end a room',()=>{
  const host=seat(true),guest=seat(false);
  const room=new WatchRoom({getWebSockets:()=>[host,guest]} as unknown as DurableObjectState);
  const packet={playing:true,position:20,rate:1.5};
  room.webSocketMessage(guest,JSON.stringify(packet));room.webSocketMessage(guest,'end');
  expect(host.send).not.toHaveBeenCalled();expect(host.close).not.toHaveBeenCalled();
  room.webSocketMessage(host,JSON.stringify({...packet,url:'private',type:'welcome'}));
  expect(guest.send).toHaveBeenCalledWith(JSON.stringify({type:'sync',position:20,playing:true,rate:1.5}));
  room.webSocketMessage(host,'end');expect(guest.close).toHaveBeenCalledWith(4000,'Ended');
});
it('forwards only a rate-limited sync request to the host and preserves rapid host updates',()=>{
  const host=seat(true),guest=seat(false);
  const room=new WatchRoom({getWebSockets:()=>[host,guest]} as unknown as DurableObjectState);
  room.webSocketMessage(guest,'resync');room.webSocketMessage(guest,'resync');
  expect(host.send).toHaveBeenCalledExactlyOnceWith('{"type":"resync"}');
  expect(guest.send).not.toHaveBeenCalled();
  for(const playing of [true,false])room.webSocketMessage(host,JSON.stringify({position:80,playing,rate:1}));
  expect(guest.send).toHaveBeenCalledTimes(2);
});
it('rejects malformed, out-of-range and expired control messages',()=>{
  const host=seat(true),guest=seat(false);
  const room=new WatchRoom({getWebSockets:()=>[host,guest]} as unknown as DurableObjectState);
  room.webSocketMessage(host,JSON.stringify({playing:true,position:-1,rate:1}));
  host.serializeAttachment({host:true,until:1,last:0});
  room.webSocketMessage(host,JSON.stringify({playing:true,position:10,rate:1}));
  expect(guest.send).not.toHaveBeenCalled();expect(host.close).toHaveBeenCalledWith(4001,'Renew');
});
