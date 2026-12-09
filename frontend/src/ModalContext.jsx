import { createContext, useContext, useRef, useState } from 'react';
const Context = createContext(null);
export function ModalProvider({ children }) {
  const [selected, setSelected] = useState(null);
  const trigger = useRef(null);
  function open(movie, element) {
    if (!selected) trigger.current = element?.matches('button,a,input,[tabindex]') ? element : element?.querySelector('button,a,[tabindex]') || document.activeElement;
    const rect = element?.getBoundingClientRect();
    setSelected({ movie, hash:window.location.hash, rect: rect ? { left:rect.left, top:rect.top, width:rect.width, height:rect.height } : null });
  }
  function close() { setSelected(null); }
  function restoreFocus() { if (trigger.current?.isConnected) trigger.current.focus({ preventScroll:true }); else document.getElementById('main')?.focus({ preventScroll:true }); }
  return <Context.Provider value={{ selected, open, close, restoreFocus }}>{children}</Context.Provider>;
}
export const useDetailModal = () => useContext(Context);
