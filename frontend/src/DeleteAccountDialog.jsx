import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {useAuth} from './AuthContext';

export default function DeleteAccountDialog({onClose}){
  const auth=useAuth(),dialog=useRef(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>{
    const node=dialog.current;
    node.showModal();
    return ()=>node.close();
  },[]);
  async function remove(event){
    event.preventDefault();
    const {password,confirmDelete}=event.currentTarget.elements;
    if(busy||!confirmDelete.checked||!password.value)return;
    setBusy(true);setError('');
    try{await auth.deleteAccount(password.value);}
    catch(e){password.value='';setError(e.message);setBusy(false);}
  }
  return createPortal(<dialog ref={dialog} className="account-removal" aria-labelledby="remove-title" aria-describedby="remove-warning" onCancel={e=>{e.preventDefault();if(!busy)onClose();}}>
    <form onSubmit={remove}>
      <h2 id="remove-title">Xóa tài khoản?</h2>
      <p id="remove-warning">Tài khoản <strong>{auth.user.email}</strong>, lịch sử xem, danh sách đã lưu và phim đã thích sẽ bị xóa vĩnh viễn. Bạn sẽ bị đăng xuất trên mọi thiết bị.</p>
      <label>Mật khẩu hiện tại<input type="password" name="password" required maxLength={128} autoComplete="current-password" disabled={busy}/></label>
      <label className="remove-confirm"><input type="checkbox" name="confirmDelete" required disabled={busy}/>Tôi hiểu rằng không thể hoàn tác.</label>
      {error&&<p role="alert">{error}</p>}
      <footer><button type="button" className="button secondary" disabled={busy} onClick={onClose}>Hủy</button><button className="button primary" disabled={busy}>{busy?'Đang xóa…':'Xóa vĩnh viễn'}</button></footer>
    </form>
  </dialog>,document.body);
}
