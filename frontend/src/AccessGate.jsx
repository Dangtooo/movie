import { Navigate, useLocation } from 'react-router-dom';
import { safeNext, useAuth } from './AuthContext';
export default function AccessGate({children}) {
  const auth=useAuth(),location=useLocation();
  const publicPage=(location.pathname==='/'&&!new URLSearchParams(location.search).has('q'))||['/dang-nhap','/dang-ky'].includes(location.pathname);
  if(!auth.user&&!publicPage){
    const next=safeNext(location.pathname==='/'?'/trang-chu'+location.search:location.pathname+location.search);
    return <Navigate to={'/dang-nhap?next='+encodeURIComponent(next)} replace/>;
  }
  return children;
}
