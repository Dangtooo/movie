import { useEffect, useState } from 'react';

async function request(path, options = {}) {
  let response;
  let timedOut = false;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (options.signal?.aborted) abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 25000);
  try {
    response = await fetch('/api' + path, { credentials: 'same-origin', ...options, signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...options.headers } });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (timedOut) throw new Error('Kết nối quá thời gian chờ. Vui lòng thử lại.');
    if (error.name === 'AbortError') throw error;
    throw new Error('Không thể kết nối. Kiểm tra mạng rồi thử lại nhé.');
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const error=new Error(typeof data.detail === 'string' ? data.detail : 'Không thể xử lý yêu cầu. Vui lòng thử lại.');
    error.status=response.status;
    error.code=data.code;
    const retry=response.headers?.get('Retry-After');
    if(retry) error.retryAt=/^\d+$/.test(retry) ? Date.now()+Number(retry)*1000 : Date.parse(retry);
    throw error;
  }
  return response.json();
}

let guest;
let sessionVersion=0,identity='guest';
export const getSessionVersion=()=>sessionVersion;
export function setApiIdentity(value='guest') {
  identity=value;sessionVersion++;guest=undefined;
}
const staleSession=()=>new DOMException('Tài khoản đã thay đổi','AbortError');
// All private calls share one handshake: parallel requests cannot create different cookies.
export function identify() {
  if (!guest) guest = request('/viewer',{headers:{'X-Cinevo-Identity':identity}}).catch(error => { guest = undefined; throw error; });
  return guest;
}

export async function api(path, options = {}) {
  const {sessionVersion:expected=sessionVersion,...rest}=options;
  const privateCall=/^\/(viewer|favorites|likes|progress|continue|library)(\/|$)/.test(path);
  try{
    if(privateCall){
      if(expected!==sessionVersion)throw staleSession();
      await identify();
      if(expected!==sessionVersion)throw staleSession();
      rest.headers={...rest.headers,'X-Cinevo-Identity':identity};
    }
    return await request(path,rest);
  }catch(error){
    if(!path.startsWith('/auth/')&&[401,409].includes(error.status))window.dispatchEvent(new Event('cinevo:session-changed'));
    throw error;
  }
}

export function useApi(path, revision = 0, loader = api) {
  const key = path + ':' + revision;
  const [state, setState] = useState({ key, data: null, loading: true, error: '' });
  const [retryCount, setRetryCount] = useState(0);
  useEffect(() => {
    if (!path) { setState({ key, data: null, loading: false, error: '' }); return; }
    const controller = new AbortController();
    let active = true;
    setState({ key, data: null, loading: true, error: '' });
    loader(path, { signal: controller.signal })
      .then(data => { if (active) setState({ key, data, loading: false, error: '' }); })
      .catch(error => { if (active && error.name !== 'AbortError') setState({ key, data: null, loading: false, error: error.message }); });
    return () => { active = false; controller.abort(); };
  }, [path, revision, retryCount, loader]);
  return { ...(state.key === key ? state : { data: null, loading: true, error: '' }), retry: () => setRetryCount(n => n + 1) };
}
