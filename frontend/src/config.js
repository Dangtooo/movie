export const SITE_NAME = 'Cinevo';
export const HERO_INTERVAL = 8000;
export const TYPES = [['phim-le', 'Phim lẻ'], ['phim-bo', 'Phim bộ'], ['hoat-hinh', 'Hoạt hình'], ['tv-shows', 'TV Shows']];
export const TYPE_NAMES = { single: 'Phim lẻ', series: 'Phim bộ', hoathinh: 'Hoạt hình', tvshows: 'TV Shows' };
// Replace with your own licensed MP4 or HLS URL resolver. Never proxy video through FastAPI.
export const VIDEO_SOURCE_RESOLVER = (movie, episode) => episode?.link_m3u8 || movie.video_url || '';
