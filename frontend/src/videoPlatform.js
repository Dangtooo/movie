// Apple native fullscreen and ManagedMediaSource need different handling to desktop MSE.
export function isAppleTouch(nav = navigator) {
  return /iP(hone|ad|od)/.test(nav.userAgent || '') ||
    (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
}
export function isHlsSource(source,episode) {
  return !!source && (/\.m3u8(?:$|[?#])/i.test(source) ||
    (source===episode?.link_m3u8 && !/\.(?:mp4|m4v|webm|mov)(?:$|[?#])/i.test(source)));
}
export function hlsBufferConfig(apple = isAppleTouch()) {
  return { maxBufferLength:apple?30:60, maxMaxBufferLength:60,
    backBufferLength:apple?20:60, maxBufferSize:(apple?24:60)*1024*1024,
    capLevelToPlayerSize:true };
}
export function nativeFullscreen(video) {
  return !!(video?.webkitDisplayingFullscreen || video?.webkitPresentationMode === 'fullscreen');
}
export async function toggleFullscreen(root,video,apple = isAppleTouch()) {
  if (nativeFullscreen(video)) { video.webkitExitFullscreen?.(); return; }
  if (document.fullscreenElement) { await document.exitFullscreen?.(); return; }
  if (apple && video?.webkitEnterFullscreen) { video.webkitEnterFullscreen(); return; }
  if (root?.requestFullscreen) {
    try { await root.requestFullscreen(); return; }
    catch (error) { if (!video?.webkitEnterFullscreen) throw error; }
  }
  if (video?.webkitEnterFullscreen) { video.webkitEnterFullscreen(); return; }
  throw new Error('Fullscreen unavailable');
}
const events=[];
export function playerDiagnostic(event,video,engine) {
  // No URLs, account IDs, cookies, manifests or query tokens in diagnostics.
  events.push({event,engine,at:new Date().toISOString(),time:Number(video?.currentTime||0),
    readyState:video?.readyState,errorCode:video?.error?.code||0,fullscreen:nativeFullscreen(video)||(typeof document!=='undefined'&&!!document.fullscreenElement)});
  if(events.length>60)events.shift();
}
export const clearPlayerDiagnostics=()=>{events.length=0;};
export const playerDiagnostics=()=>events.map(e=>({...e}));
