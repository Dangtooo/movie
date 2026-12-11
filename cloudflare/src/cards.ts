import type { Row } from './types';
const defaults: Row = {
  source_id:null,slug:'',name:'',origin_name:'',poster_url:'',thumb_url:'',year:null,quality:'',
  episode_current:'',lang:'',type:'',category:[],country:[],time:'',trailer_url:'',rating:null,
  rating_source:'',age_rating:'',tmdb_id:'',tmdb_type:'',tmdb_season:null,imdb_id:'',modified_at:'',rank:null,
};
export const card = (payload: Row) => Object.fromEntries(Object.entries(defaults).map(([k,v]) => [k,payload[k] ?? v]));
export const compactCard = (payload: Row) => Object.fromEntries(Object.entries(card(payload))
  .filter(([,v]) => v!==null && v!=='' && (!Array.isArray(v)||v.length)));
