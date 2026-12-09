import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { useAuth } from '../AuthContext';
export default function AuthForm({mode,next}) {
  const auth=useAuth(),location=useLocation(),signup=mode==='register',alive=useRef(true),busy=useRef(false),confirmation=useRef(null);
  const [name,setName]=useState(''),[email,setEmail]=useState(location.state?.email||''),[password,setPassword]=useState(''),[confirm,setConfirm]=useState('');
  const [visible,setVisible]=useState(false),[pending,setPending]=useState(false),[error,setError]=useState('');
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  async function submit(event){
    event.preventDefault();if(busy.current||!event.currentTarget.reportValidity())return;
    if(signup&&password!==confirm){setError('Mật khẩu xác nhận chưa khớp.');confirmation.current?.focus();return;}
    busy.current=true;setPending(true);setError('');
    try{await auth[mode]({...signup&&{name:name.trim()},email:email.trim(),password});}
    catch(e){if(alive.current)setError(e.message);}
    finally{busy.current=false;if(alive.current)setPending(false);}
  }
  const suffix=next==='/trang-chu'?'':'?next='+encodeURIComponent(next);
  return <section className="landing-auth-card" aria-labelledby="auth-title">
    <div className="landing-auth-tabs" aria-label="Tài khoản"><Link to={'/dang-nhap'+suffix} state={{email}} aria-current={!signup?'page':undefined}>Đăng nhập</Link><Link to={'/dang-ky'+suffix} aria-current={signup?'page':undefined} state={{email}}>Tạo tài khoản</Link></div>
    <div className="landing-form-heading"><h2 id="auth-title">{signup?'Tạo tài khoản Cinevo':'Đăng nhập Cinevo'}</h2></div>
    <form onSubmit={submit} aria-describedby={error?'auth-error':undefined}>
      {signup&&<label className="landing-field">Tên hiển thị<input name="name" autoComplete="name" value={name} onChange={event=>setName(event.target.value)} placeholder="Tên hiển thị" minLength={2} maxLength={60} required disabled={pending}/></label>}
      <label className="landing-field">Email<input name="email" type="email" autoComplete="email" value={email} onChange={event=>setEmail(event.target.value)} placeholder="ban@example.com" maxLength={254} required disabled={pending}/></label>
      <label className="landing-field"><span id="auth-password-label">Mật khẩu</span><span className="landing-password"><input aria-labelledby="auth-password-label" name="password" type={visible?'text':'password'} autoComplete={signup?'new-password':'current-password'} value={password} onChange={event=>setPassword(event.target.value)} placeholder={signup?'Ít nhất 8 ký tự':'Nhập mật khẩu của bạn'} minLength={signup?8:1} maxLength={128} required disabled={pending}/><button type="button" aria-label={visible?'Ẩn mật khẩu':'Hiện mật khẩu'} aria-pressed={visible} onClick={()=>setVisible(value=>!value)} disabled={pending}>{visible?<EyeOff size={18}/>:<Eye size={18}/>}</button></span></label>
      {signup&&<label className="landing-field">Xác nhận mật khẩu<input ref={confirmation} name="confirmPassword" type={visible?'text':'password'} autoComplete="new-password" value={confirm} onChange={event=>setConfirm(event.target.value)} placeholder="Nhập lại mật khẩu" minLength={8} maxLength={128} required disabled={pending}/></label>}
      {error&&<p className="landing-form-error" id="auth-error" role="alert">{error}</p>}
      <button className="landing-button landing-primary landing-submit" type="submit" disabled={pending}>{pending?<><LoaderCircle size={19} className="landing-spinner"/>Đang xử lý…</>:<>{signup?'Tạo tài khoản':'Đăng nhập'}<ArrowRight size={19}/></>}</button>
    </form>
  </section>;
}
