import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import AppShell from './AppShell';
import './styles.css';
import './spotlight.css';
// Preserve shared deep links from the previous BrowserRouter version.
if(location.pathname!=='/'&&!location.pathname.endsWith('/index.html')&&!location.hash.startsWith('#/'))history.replaceState(null,'','/#'+location.pathname+location.search);
window.addEventListener('vite:preloadError', event => {
  const key='cinevo.lastAssetReload', now=Date.now();
  try { if(now-Number(sessionStorage.getItem(key)||0)>15000){event.preventDefault();sessionStorage.setItem(key,String(now));location.reload();} } catch { /* fallback boundary offers manual reload */ }
});
createRoot(document.getElementById('root')).render(<React.StrictMode><HashRouter><AppShell/></HashRouter></React.StrictMode>);
