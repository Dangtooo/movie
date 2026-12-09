export function youtubeId(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return '';
    let id = '';
    if (['youtu.be','www.youtu.be'].includes(url.hostname)) id = url.pathname.slice(1);
    if (['youtube.com','www.youtube.com','youtube-nocookie.com','www.youtube-nocookie.com'].includes(url.hostname))
      id = url.searchParams.get('v') || url.pathname.match(/^\/(?:embed|shorts)\/([^/]+)/)?.[1] || '';
    return /^[\w-]{11}$/.test(id) ? id : '';
  } catch { return ''; }
}
export function formatTime(seconds = 0) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const s = Math.floor(seconds), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  return (h ? h + ':' + String(m).padStart(2,'0') : m) + ':' + String(s % 60).padStart(2,'0');
}
export function safeSource(value) {
  if(!value || typeof value !== 'string')return '';
  try { const u = new URL(value,window.location.origin); return ['https:', 'http:'].includes(u.protocol) && !u.username ? u.href : ''; } catch { return ''; }
}
