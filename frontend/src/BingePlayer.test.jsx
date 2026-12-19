import {act,cleanup,fireEvent,render,waitFor,within} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {webcrypto} from 'node:crypto';
import {api} from './api';
import BingePlayer from './BingePlayer';
import {BINGE_ORIGIN} from './binge';

vi.mock('./api',()=>({getSessionVersion:()=>1,api:vi.fn(async()=>({saved:true}))}));
const props={movie:{slug:'test-film',name:'Film',provider:'kk'},server:{id:'31d280a329bf7f5f'},episode:{name:'Full',slug:'full',binge:'/embed/movie/83533'},onEnded:vi.fn(),onEpisodes:vi.fn()};
function mount(extra={}){
  const view=render(<BingePlayer {...props} {...extra} progress={{position:66,event_version:20}}/>);
  const frame=view.container.querySelector('iframe');
  const send=vi.spyOn(frame.contentWindow,'postMessage').mockImplementation(()=>{});
  const signal=(event,info=null)=>act(()=>{window.dispatchEvent(new MessageEvent('message',{origin:BINGE_ORIGIN,source:frame.contentWindow,data:{source:'bingeapi_player',event,info}}));});
  return {ui:within(view.container),send,signal};
}
afterEach(()=>{cleanup();vi.useRealTimers();vi.clearAllMocks();vi.unstubAllGlobals();location.hash='';});
it('only falls back on TV when playback fails to advance, even if metadata arrived',()=>{
  vi.useFakeTimers();
  const onStartupFailure=vi.fn(),{signal,ui,send}=mount({tv:true,onStartupFailure});
  fireEvent.click(ui.getByLabelText('Phát'));
  expect(send.mock.calls[0][0].command).toBe('play');
  signal('duration',300);signal('serverchange');signal('play');signal('time',0);
  act(()=>vi.advanceTimersByTime(15000));
  expect(onStartupFailure).toHaveBeenCalledOnce();
});
it('keeps advancing video, intentional pauses and invited guests on their chosen server',()=>{
  vi.useFakeTimers();
  for(const mode of ['advancing','paused','invited']){
    if(mode==='invited')location.hash='#/watch/test?room='+'a'.repeat(64);
    const onStartupFailure=vi.fn(),{signal}=mount({tv:true,onStartupFailure});
    signal('play');signal('time',1);
    if(mode==='advancing')signal('time',2);
    if(mode==='paused')signal('pause');
    act(()=>vi.advanceTimersByTime(16000));
    expect(onStartupFailure).not.toHaveBeenCalled();
    cleanup();
  }
});
it('restores once, saves measured progress in the existing profile schema and opens the shared server picker',()=>{
  const {signal,send,ui}=mount();
  signal('duration',300);signal('duration',300);
  expect(send).toHaveBeenCalledTimes(1);expect(send.mock.calls[0][0]).toMatchObject({command:'seek',value:66});
  signal('play');signal('time',76);signal('pause');
  const [path,options]=api.mock.calls.at(-1);
  expect(path).toBe('/progress/test-film');
  expect(JSON.parse(options.body)).toMatchObject({server:props.server.id,episode_slug:'full',position:expect.closeTo(76,1),duration:300});
  expect(options.body).not.toContain('bingeapi');
  fireEvent.click(ui.getByText('Server và tập'));expect(props.onEpisodes).toHaveBeenCalled();
});
it('relays real adapter events between two room clients without applying the guest resume point',async()=>{
  vi.stubGlobal('crypto',webcrypto);
  const sockets=[];
  vi.stubGlobal('WebSocket',class {
    constructor(url,protocol){this.protocol=protocol;this.readyState=1;sockets.push(this);}
    receive(payload){this.onmessage({data:JSON.stringify(payload)});}
    send(raw){if(raw==='resync')return sockets[0].receive({type:'resync'});if(raw!=='end')sockets[1]?.receive({type:'sync',...JSON.parse(raw)});}
    close(){}
  });
  const host=mount(),id='1'.repeat(64);
  fireEvent.click(host.ui.getByLabelText('Xem chung'));fireEvent.click(host.ui.getByText('Tạo phòng'));
  await waitFor(()=>expect(sockets.length).toBe(1));
  act(()=>sockets[0].receive({type:'welcome',id}));
  const link=host.ui.getByLabelText('Liên kết mời').value;
  expect(link).not.toContain('source=original');location.hash=new URL(link).hash;
  const guest=mount();guest.signal('duration',300);expect(guest.send).not.toHaveBeenCalled();
  fireEvent.click(guest.ui.getByText('Tham gia phòng'));
  await waitFor(()=>expect(sockets.length).toBe(2));
  expect(sockets[0].protocol.split('.').at(-1)).toBe(sockets[1].protocol.split('.').at(-1));
  act(()=>{sockets[1].receive({type:'welcome',id});for(const s of sockets)s.receive({type:'presence',count:2,online:true});});
  host.signal('duration',300);host.signal('seek',120);host.signal('play');
  await waitFor(()=>expect(guest.send.mock.calls.some(([p])=>p.command==='play')).toBe(true));
  expect(guest.send.mock.calls.some(([p])=>p.command==='seek'&&p.value>=120)).toBe(true);
  guest.signal('seek',120);guest.signal('play');
  expect(host.ui.queryByText('Đồng bộ ngay')).toBeNull();
  host.signal('time',128);guest.send.mockClear();
  fireEvent.click(guest.ui.getByLabelText('Đóng bảng xem chung'));
  expect(guest.ui.queryByLabelText('Phòng xem chung')).toBeNull();
  fireEvent.click(guest.ui.getByRole('button',{name:'Đồng bộ ngay'}));
  await waitFor(()=>expect(guest.send.mock.calls.some(([p])=>p.command==='seek'&&p.value>=128)).toBe(true));
  host.signal('pause');
  await waitFor(()=>expect(guest.send.mock.calls.some(([p])=>p.command==='pause')).toBe(true));
});
