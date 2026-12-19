import {afterEach,expect,it,vi} from 'vitest';
import {installRemote,neighbor} from './remote';

let stop;
afterEach(()=>{stop?.();document.body.replaceChildren();});
const rect=(left,top,width=100,height=50)=>({left,top,width,height});
it('prefers cards in the current row and the closest column below',()=>{
  const candidates=[{node:'right',rect:rect(135,0)},{node:'below',rect:rect(12,78)},{node:'other',rect:rect(130,78)}];
  expect(neighbor(rect(0,0),candidates,'ArrowRight')).toBe('right');
  expect(neighbor(rect(0,0),candidates,'ArrowDown')).toBe('below');
  expect(neighbor(rect(0,0),candidates,'ArrowLeft')).toBeUndefined();
});
function key(keyCode){document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{keyCode,bubbles:true,cancelable:true}));}
it('routes remote OK, transport, server picker and Samsung Return without trapping playback focus',()=>{
  document.body.innerHTML=`<div id="root"><div class="watch-page"><div class="player-top">
    <button aria-label="Quay lại"></button><button data-tv-toggle aria-label="Phát"></button>
    <button aria-label="Tiến 10 giây"></button><button class="server-toggle"></button>
  </div></div></div>`;
  const [back,play,skip,server]=document.querySelectorAll('button');
  for(const node of [back,play,skip,server])node.onclick=vi.fn();
  play.focus();stop=installRemote(vi.fn());
  key(13);key(39);key(19);
  expect(play.onclick).toHaveBeenCalledTimes(1);expect(skip.onclick).toHaveBeenCalledOnce();
  key(38);expect(document.activeElement).toBe(server);key(13);expect(server.onclick).toHaveBeenCalledOnce();
  key(40);expect(document.activeElement).toBe(play);key(10009);expect(back.onclick).toHaveBeenCalledOnce();
});
