import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { youtubeId } from './media';
export default function Trailer({ url, muted = true, onPlaying, onEnded, onUnavailable, controls = false, className = '' }) {
  const frame = useRef(null), callbacks = useRef({ onPlaying, onEnded, onUnavailable });
  callbacks.current = { onPlaying, onEnded, onUnavailable };
  const [playing, setPlaying] = useState(false);
  const id = youtubeId(url);
  const origin = 'https://www.youtube-nocookie.com';
  const send = (func, args = []) => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), origin);
  useEffect(() => { send(muted ? 'mute' : 'unMute'); }, [muted, playing]);
  useEffect(() => {
    if (!id) return;
    let started = false;
    const timeout = setTimeout(() => { if (!started) callbacks.current.onUnavailable?.(); }, 10000);
    const message = event => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
      let data; try { data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data; } catch { return; }
      if (data?.event === 'onStateChange' && data.info === 1) { started = true; clearTimeout(timeout); setPlaying(true); callbacks.current.onPlaying?.(); }
      if (data?.event === 'onStateChange' && data.info === 0) callbacks.current.onEnded?.();
      if (data?.event === 'onError') callbacks.current.onUnavailable?.();
    };
    const visibility = () => send(document.hidden ? 'pauseVideo' : 'playVideo');
    window.addEventListener('message', message);
    document.addEventListener('visibilitychange', visibility);
    return () => { clearTimeout(timeout); window.removeEventListener('message', message); document.removeEventListener('visibilitychange', visibility); };
  }, [id]);
  if (!id) return null;
  const query = new URLSearchParams({ autoplay:'1', mute:muted?'1':'0', controls:controls?'1':'0', modestbranding:'1', playsinline:'1', rel:'0', enablejsapi:'1', loop:'1', playlist:id, origin:window.location.origin });
  return <motion.iframe ref={frame} className={'trailer-frame ' + className} title="Trailer" tabIndex={controls?0:-1} aria-hidden={controls?undefined:true} src={origin + '/embed/' + id + '?' + query}
    initial={{ opacity:0 }} animate={{ opacity:playing || controls ? 1 : 0 }} transition={{ duration:.6 }}
    onLoad={() => { frame.current?.contentWindow?.postMessage(JSON.stringify({ event:'listening', id:'cinevo' }), origin); send('addEventListener', ['onStateChange']); send('addEventListener', ['onError']); send(muted ? 'mute' : 'unMute'); send('playVideo'); }}
    allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin"/>;
}
