import { useSearchParams } from 'react-router-dom';
import { useFavorites } from '../FavoritesContext';
import { MovieGrid, State } from '../components';
export default function Favorites() {
  const collection=useFavorites(),[params]=useSearchParams(),liked=params.has('liked');
  const items=liked?[...new Map([...collection.items,...Object.values(collection.likedItems)].map(m=>[m.slug,m])).values()].filter(m=>collection.likes[m.slug]):collection.items;
  return <div className="page-content list-page"><h1>{liked?'Phim đã thích':'Danh sách của tôi'}</h1>{items.length?<MovieGrid items={items}/>:<State empty={liked?'Chưa có phim đã thích trong danh sách':'Danh sách của bạn đang trống'}/>}</div>;
}
