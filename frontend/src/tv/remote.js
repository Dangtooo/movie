// Pick the nearest control in the requested direction, preferring the current row/column.
export function neighbor(origin,items,key) {
  const horizontal=key==='ArrowLeft'||key==='ArrowRight';
  const sign=key==='ArrowLeft'||key==='ArrowUp'?-1:1;
  const x=r=>r.left+r.width/2, y=r=>r.top+r.height/2;
  let best,score=Infinity;
  for(const {node,rect} of items){
    const along=sign*(horizontal?x(rect)-x(origin):y(rect)-y(origin));
    if(along<3)continue;
    const across=Math.abs(horizontal?y(rect)-y(origin):x(rect)-x(origin));
    const gap=across-(horizontal?rect.height+origin.height:rect.width+origin.width)/2;
    const cost=along+across*.85+Math.max(0,gap)*4;
    if(cost<score){score=cost;best=node;}
  }
  return best;
}

const selector='button:not(:disabled),a[href],input:not([type=range]):not(:disabled),select:not(:disabled),summary';
const keyNames={37:'ArrowLeft',38:'ArrowUp',39:'ArrowRight',40:'ArrowDown',13:'Enter',10009:'Back',27:'Escape',415:'MediaPlay',19:'MediaPause',10252:'MediaPlayPause',412:'MediaRewind',417:'MediaFastForward',413:'MediaStop'};
const remembered=new Map();
function visible(node){
  return node.getClientRects().length && getComputedStyle(node).visibility!=='hidden';
}
function move(node){
  if(!node)return;
  node.focus({preventScroll:true});
  if(node.closest('.tv-nav'))return;
  if(node.closest('.tv-hero'))window.scrollTo(0,0);
  else if(!node.closest('.watch-page')||node.closest('dialog,.party-panel'))
    node.scrollIntoView({block:'nearest',inline:'nearest'});
}
export function installRemote(back){
  const find=s=>document.querySelector(s);
  const menu=()=>find('dialog[open]')||find('.party-panel')||find('.player-error');
  let starting=true;
  function initial(){
    const scope=menu()||document;
    if(!starting&&scope.contains(document.activeElement)&&document.activeElement!==document.body&&visible(document.activeElement))return;
    if(starting&&find('.tv-body .tv-message[data-loading]')&&(!find('.tv-body input')||remembered.has(location.hash)))return;
    if(starting&&remembered.get(location.hash)?.startsWith('Tiếp tục xem')&&find('[data-tv-history-loading]'))return;
    starting=false;
    const controls=[...scope.querySelectorAll(selector)].filter(visible);
    const last=remembered.get(location.hash);
    const restore=last&&controls.find(n=>n.dataset.tvId===last);
    move(restore||scope.querySelector('[data-tv-start],[data-tv-toggle]:not(:disabled),.episodes a[aria-current=true]')||
      controls.find(n=>n.closest('.tv-body'))||controls[0]);
  }
  let frame;
  const plan=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(initial);};
  const observer=new MutationObserver(plan);
  observer.observe(document.getElementById('root'),{childList:true,subtree:true,attributes:true,attributeFilter:['open']});
  function focus(e){
    if(!e.target.dataset.tvId)return;
    if(remembered.size>40)remembered.delete(remembered.keys().next().value);
    remembered.set(location.hash,e.target.dataset.tvId);
  }
  function press(e){
    if(e.altKey||e.ctrlKey||e.metaKey||e.isComposing)return;
    const key=keyNames[e.keyCode]||e.key;
    const el=document.activeElement,watch=find('.watch-page');
    const take=()=>{e.preventDefault();e.stopPropagation();};
    if(['Back','Escape','BrowserBack','GoBack','MediaStop'].includes(key)){
      // At the root a hosted widget may not have access to Tizen's application API.
      // Leave Samsung's Return key to the system in that case.
      if(!watch&&key==='Back'&&!window.tizen?.application&&['','/','#/','#/trang-chu'].includes(location.hash))return;
      take();if(e.repeat)return;
      const close=find('dialog[open] .round-button,.party-panel [aria-label="Đóng bảng xem chung"]');
      if(close)close.click();
      else if(document.fullscreenElement)document.exitFullscreen?.();
      else if(watch){
        const exit=find('.watch-page [aria-label="Quay lại"],.watch-loading button');
        if(exit)exit.click();else back();
      }
      else back();
      return;
    }
    if(watch&&key.startsWith('Media')){
      take();
      if(key==='MediaRewind'||key==='MediaFastForward')find('[aria-label="'+(key==='MediaRewind'?'Lùi':'Tiến')+' 10 giây"]')?.click();
      else {
        const toggle=find('[data-tv-toggle]'),v=find('video');
        const paused=v?v.paused:toggle?.getAttribute('aria-label')==='Phát';
        if(key==='MediaPlayPause'||(key==='MediaPlay'&&paused)||(key==='MediaPause'&&!paused))toggle?.click();
      }
      return;
    }
    if(el.matches('input')&&e.keyCode===65376){
      take();
      if(el.name==='keyword')el.form?.requestSubmit();
      else {
        const fields=[...el.form.querySelectorAll('input')];
        move(fields[fields.indexOf(el)+1]||el.form.querySelector('.landing-submit'));
      }
      return;
    }
    if(el.matches('input,select')&&key==='Enter')return;
    if(el.matches('input')&&((key==='ArrowLeft'&&el.selectionStart!==0)||(key==='ArrowRight'&&el.selectionEnd!==el.value.length)))return;
    if(key==='Enter'){
      take();
      if(!e.repeat){if(el.matches(selector))el.click();else initial();}
      return;
    }
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(key))return;
    take();
    if(el===document.body){initial();return;}
    if(watch&&!menu()&&el.hasAttribute('data-tv-toggle')&&key==='ArrowUp'){
      move(find('.server-toggle'));return;
    }
    if(watch&&!menu()&&el.closest('.player-top')&&key==='ArrowDown'){
      move(find('[data-tv-toggle]:not(:disabled)'));return;
    }
    if(watch&&el.hasAttribute('data-tv-toggle')&&(key==='ArrowLeft'||key==='ArrowRight')){
      find('[aria-label="'+(key==='ArrowLeft'?'Lùi':'Tiến')+' 10 giây"]')?.click();
      return;
    }
    const scope=menu()||document;
    const controls=[...scope.querySelectorAll(selector)].filter(n=>n!==el&&visible(n));
    const nav=el.closest('.tv-nav');
    if(nav&&key==='ArrowRight'){move(find('[data-tv-start]')||find('.tv-body button'));return;}
    const row=el.closest('.tv-rail,.tv-actions,.tv-episodes,.tv-grid,.player-top,.player-bottom');
    const inRow=row&&(key==='ArrowLeft'||key==='ArrowRight');
    const candidates=controls.filter(n=>nav?nav.contains(n):!n.closest('.tv-nav')&&(!inRow||row.contains(n)));
    const next=neighbor(el.getBoundingClientRect(),candidates.map(node=>({node,rect:node.getBoundingClientRect()})),key);
    if(next)move(next);
    else if(watch&&key==='ArrowRight'&&el.closest('.player-top')&&!menu())move(find('.server-toggle'));
    else if(key==='ArrowLeft'&&!nav&&!menu())move(find('.tv-nav [aria-current=page]')||find('.tv-nav a'));
  }
  document.addEventListener('keydown',press,true);
  document.addEventListener('focusin',focus);
  plan();
  return ()=>{cancelAnimationFrame(frame);observer.disconnect();document.removeEventListener('keydown',press,true);document.removeEventListener('focusin',focus);};
}
