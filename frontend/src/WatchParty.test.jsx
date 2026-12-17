import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {webcrypto} from 'node:crypto';
import WatchParty,{follow} from './WatchParty';

afterEach(()=>{cleanup();vi.unstubAllGlobals();location.hash='';});
it('follows original-source seconds across different ad filtering and ignores slight drift',()=>{
  const v={currentTime:1,duration:120,playbackRate:1,paused:true,readyState:4,play:vi.fn(),pause:vi.fn()};
  const packet={position:60,rate:1.5,playing:true};
  follow(v,[{start:10,end:15}],packet,2);
  expect(v.currentTime).toBe(58);expect(v.playbackRate).toBe(1.5);expect(v.play).toHaveBeenCalled();
  v.paused=false;v.currentTime=59.8;
  follow(v,[],packet);expect(v.currentTime).toBe(59.8);
  follow(v,[],packet,0,true);expect(v.currentTime).toBe(60);
  v.currentTime=59.4;follow(v,[],packet);expect(v.currentTime).toBe(60);
  follow(v,[],{...packet,playing:false});expect(v.currentTime).toBe(60);expect(v.pause).toHaveBeenCalled();
});
it('only shares the room digest with the exact movie and episode, never a media URL or owner key',async()=>{
  vi.stubGlobal('crypto',webcrypto);
  let socket;
  vi.stubGlobal('WebSocket',class {
    constructor(url,protocol){this.url=url;this.protocol=protocol;this.readyState=1;socket=this;}
    send=vi.fn();close=vi.fn();
  });
  const id='a'.repeat(64),video=document.createElement('video');
  render(<WatchParty available movie={{slug:'film'}} server={{id:'s'}} episode={{slug:'tap-2',link_m3u8:'https://example.com/private.m3u8'}} videoRef={{current:video}} timeline={{current:[]}} onFollowing={vi.fn()}/>);
  fireEvent.click(screen.getByRole('button',{name:'Xem chung'}));fireEvent.click(screen.getByText('Tạo phòng'));
  await waitFor(()=>expect(socket?.onmessage).toBeTruthy());
  expect(socket.url.endsWith('/api/rooms')).toBe(true);
  act(()=>socket.onmessage({data:JSON.stringify({type:'welcome',id})}));
  const link=screen.getByLabelText('Liên kết mời').value;
  expect(link).toContain('#/watch/film?server=s&episode=tap-2&source=original&room='+id);
  expect(link).not.toContain(socket.protocol.split('.')[2]);expect(link).not.toContain('m3u8');
  fireEvent.click(screen.getByText('Kết thúc phòng'));expect(socket.send).toHaveBeenCalledWith('end');expect(socket.close).toHaveBeenCalled();
});
