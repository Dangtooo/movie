import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMovie } from '../useMovie';
import { useDetailModal } from '../ModalContext';
import { State } from '../components';
export default function Detail() {
  const {slug}=useParams(),resource=useMovie(slug),modal=useDetailModal(),navigate=useNavigate();
  useEffect(()=>{if(resource.data){navigate('/trang-chu',{replace:true});modal.open(resource.data);}},[resource.data]);
  return <div className="page-content"><State {...resource}/></div>;
}
