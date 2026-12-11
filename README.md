# Cinevo

Website xem phim tiếng Việt, giao diện theo `CLAUDE_PROMPT.md` và landing đăng ký/đăng nhập theo `LANDING.md`, bằng **React, Vite, CSS và Motion**. Giữ backend **FastAPI + httpx + SQLAlchemy + Alembic + PostgreSQL** và dữ liệu phim thật từ KKPhim + NguonC. Không sử dụng tên, logo hoặc tài nguyên Netflix.

## Deploy Cloudflare + Supabase, không Docker

Xem **[docs/DEPLOY_CLOUDFLARE.md](docs/DEPLOY_CLOUDFLARE.md)**: frontend + API trên Workers, PostgreSQL trên Supabase qua Hyperdrive, giữ giao diện/API và dữ liệu tài khoản; index hai nguồn nhẹ, làm mới chi tiết khi xem. Chỉ cần điền Hyperdrive ID, kết nối DB và secret đồng bộ. Hướng dẫn thao tác dashboard Free: **[DEPLOY_CLOUDFLARE_WEB_FREE.md](docs/DEPLOY_CLOUDFLARE_WEB_FREE.md)**. Đã bỏ cấu hình CPU riêng của Paid, nhưng **chưa xác minh toàn bộ API vừa CPU Workers Free**; không hạ PBKDF2 600.000 vòng hoặc hứa chạy miễn phí ổn định.

## Chạy local bằng Docker (tùy chọn)

Cần Docker Desktop / Engine đang hoạt động và Compose v2.

```sh
cp .env.example .env
# PowerShell: Copy-Item .env.example .env
docker compose up --build -d --wait
```

- Landing: **http://localhost:5173/#/**
- Trang phim: **http://localhost:5173/#/trang-chu**
- Đăng ký / đăng nhập: **http://localhost:5173/#/dang-ky** / **http://localhost:5173/#/dang-nhap**
- FastAPI: **http://localhost:8000/docs** theo file mẫu.
- **Máy bàn giao dùng cổng API 8001** trong `.env`, nên Swagger là http://localhost:8001/docs. Không dừng ứng dụng khác đang dùng 8000.
- PostgreSQL trên host: `127.0.0.1:55432`.

Backend đợi DB healthy, chạy migration trước khi Uvicorn nhận request; frontend đợi backend healthy. Nginx proxy `/api`, trình duyệt tải ảnh/video trực tiếp từ nguồn, không truyền video qua Python.

```sh
docker compose logs -f backend
docker compose down          # giữ volume / dữ liệu
docker compose up -d --wait
```

Không dùng `down -v` trừ khi muốn xóa DB.

## Landing và tài khoản

- Trang đầu là form đăng nhập/đăng ký gọn trên nền WebGL fluid đỏ–trắng, nút bo **6px**. Đã bỏ quote/slogan, liên kết Kho phim/Vào xem phim/Khám phá trước khỏi màn hình tài khoản.
- Canvas tải riêng, dừng khi tab ẩn; có nút tạm dừng, giải phóng GPU/listener khi rời trang. Reduced motion dùng nền tĩnh; không có WebGL thì dùng CSS fallback. Mobile giảm độ phân giải mô phỏng.
- Form đăng ký có tên, email, mật khẩu tối thiểu 8 ký tự và xác nhận. Form đăng nhập, hiện/ẩn mật khẩu, trạng thái gửi/lỗi và dropdown đăng xuất hoạt động với API thật. **Bắt buộc có tài khoản và phiên đăng nhập hợp lệ** trước khi vào kho/phim/trình phát. URL trực tiếp và alias cũng qua guard; sau đăng nhập trở về đúng phim/tập đã yêu cầu.
- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`. PostgreSQL lưu tài khoản, **PBKDF2-SHA256 600.000 vòng + salt ngẫu nhiên**, và hash của token phiên; không lưu mật khẩu/token phiên trong localStorage.
- Phiên 14 ngày mặc định, cookie **HttpOnly / SameSite=Lax**, thu hồi phía server khi đăng xuất. Dữ liệu khách cũ từ các bản trước được hợp nhất vào tài khoản; UUID cookie khách cũ bị vô hiệu hóa để không thể đọc thư viện tài khoản. Local cache tách theo từng tài khoản; đổi/đăng xuất không lộ danh sách của người trước.
- Có kiểm tra Origin và giới hạn thử đăng nhập/đăng ký lưu DB (10 lần/email/10 phút, 60 lần/địa chỉ backend nhìn thấy/phút). Qua reverse proxy chưa cấu hình trusted client IP, giới hạn IP có thể dùng chung cho người dùng sau proxy; production cần cấu hình proxy/IP và giới hạn ở edge phù hợp.
- **Chưa có xác minh email hoặc quên/đặt lại mật khẩu qua email**; không hiển thị nút giả cho các chức năng này. Public bắt buộc HTTPS và `COOKIE_SECURE=true`.
- Backend bảo vệ toàn bộ API phim, ảnh, danh mục và thư viện bằng dependency kiểm tra session; thiếu/hết hạn/thu hồi phiên trả **401**, không chỉ giấu link bằng CSS. Chỉ health và API xác thực là public. Đăng xuất dừng truy cập dữ liệu, không cấp hồ sơ xem khách mới.
- CSS landing: `frontend/src/landing/landing.css`; hiệu ứng: `landing/fluid.js`; API tài khoản: `backend/app/auth.py`; migration `0005_accounts.py`.

## Giao diện và chức năng

- Wordmark **Cinevo**, nền #141414, điểm nhấn đỏ #e50914, system font; CSS token và breakpoint 6 / 5 / 3 / 2 cột.
- Navbar gradient → solid theo scroll; search tối đa 300px, nền tối/bo 6px/focus đỏ trên cả field (không viền trắng lồng bên trong), debounce 350ms, clear để về home; menu Duyệt trên mobile và dropdown tài khoản và đăng xuất.
- Hero tối đa 6 phim, crossfade 800ms, Ken Burns, chữ fade-up, timeline 8 giây. Dừng đồng hồ khi hover nội dung, tab ẩn, modal mở, hero ngoài viewport hoặc trailer đang chạy. Điều hướng bằng indicator, phím trái/phải hoặc swipe.
- Banner lấy ảnh nền ngang Full HD/4K từ `/v1/api/phim/{slug}/images` của KKPhim, ưu tiên ảnh không chữ và dùng srcset phù hợp cả chiều cao khi crop trên mobile. Không cần TMDB key cho ảnh. Trailer không tự che ảnh nền: bấm nút Xem trailer để phát qua youtube-nocookie, có mute/stop và trở về ảnh khi kết thúc/lỗi. Reduced motion bỏ auto-rotation, vẫn dùng được các nút chuyển phim.
- Carousel scroll-snap, cuộn theo trang, arrow/dash chính xác theo kích thước thực. Row reveal + card stagger; preview sau hover 400ms, scale 1.35, đẩy các card cạnh bên, thông tin và trailer sau 1,2 giây. Thiết bị touch mở modal khi tap, không hover preview.
- Modal expand từ bounding box card bằng Motion, backdrop tối/blur 2px; Escape/X/bấm ngoài đóng, focus trap, nền inert và khóa body scroll. Chi tiết và phim tương tự đều từ API.
- Danh sách và like lưu localStorage, plus/check morph; yêu thích còn được mirror sang tài khoản PostgreSQL khi mạng hoạt động.
- Player toàn cửa sổ với HLS/native/MP4, timeline/buffered/tooltip, volume, tốc độ, phụ đề khi có track, fullscreen, seek ±10s, pulse icon và auto-hide controls sau 3 giây. Có drawer chọn server/tập và tập tiếp.
- Tiến độ **đo từ video.currentTime** (playlist lọc có ánh xạ clock nguồn như bên dưới), lưu local mỗi 5 giây; mirror server khoảng 15 giây và khi pause/rời trang. Đợi metadata trước khi seek. Iframe chỉ lưu lần mở/tập, không bịa thời gian.
- Hash route landing `#/`, trang phim `#/trang-chu`, `#/watch/:slug`, `#/list`; tìm kiếm dùng `#/?q=mai`. Giữ alias cho các URL `/xem`, `/phim`, `/kham-pha`, danh sách/thể loại/quốc gia cũ. Khôi phục scroll khi quay về.

Đặc tả được tích hợp vào source React/Vite hiện có thay vì một HTML rời bỏ mất API/database. Entry là `frontend/index.html`, giao diện và animation ở các module `frontend/src/` và `styles.css`.

## Playlist lọc quảng cáo trước khi phát

- **Không còn tua tự động, nút khiên hoặc thông báo “Đã bỏ qua quảng cáo”.** `frontend/src/cleanHls.js` lọc media playlist trong `pLoader` trước khi hls.js phân tích/buffer. Segment spot đã nhận diện không được tải/append nên không lóe một khung quảng cáo rồi nhảy giờ. Đây là playlist HLS mới cho player, không phải file MP4 tái mã hóa hay proxy video.
- `ads.js` chỉ phân loại spot riêng ngắn, được ngắt hai đầu và quay về segment phim, trên các host đã kiểm tra: `kkphimplayer*.com`, `kvp*.com`, thêm **phim1280.tv**. Cũng hiểu CUE-OUT/CUE-IN; chỉ cắt khi khớp ranh giới segment, không đoán theo phút 15.
- Timeline hiển thị có duration thực sau lọc; buffer trước điểm nối. Key/MAP được giữ, AES-128 không có IV được gắn IV theo **sequence gốc**, byte-range ngầm được đổi thành offset rõ ràng. Không thay video/key trên CDN hoặc vượt bảo vệ upstream.
- Để đọc được lịch sử đã lưu trước đây và đồng bộ với nguồn gốc, vị trí resume trong DB/local cache vẫn theo **clock nguồn**. Player ánh xạ nguồn → clock sạch khi mở, và currentTime đo được → clock nguồn khi lưu. UI/timeline không nhảy khi đi qua điểm cắt.
- Đã đối chiếu 4 phim thật: Căn Nhà Không Mái Che **3004,22 → 2969,52s**, Kẻ Tạo Mưa **2535,68 → 2533,68s**, Thăng Cấp Một Mình **1460,22 → 1425,52s**, Truy Tìm Công Lý / Thám Tử Neagley **3477,06 → 3442,36s**.
- Chromium phát thật qua điểm nối của **Căn Nhà Không Mái Che** và **Thăng Cấp Một Mình**: **0 request segment spot, 0 seeking, 0 waiting** trong hai khoảng kiểm tra. Pause/reload Căn Nhà khôi phục **906,177661s** clock sạch từ bản lưu **940,877661s** clock nguồn.
- iPhone/iPad ưu tiên native HLS đã chuẩn bị playlist sạch; desktop ưu tiên hls.js/MSE, giới hạn buffer trước/sau trên Apple. Theo dõi fullscreen WebKit, giữ vị trí khi recovery và có nút làm mới nguồn. **Chưa xác minh trên iPhone thật 20–30 phút**; xem [hướng dẫn kiểm tra](docs/PLAYBACK_CATALOG_RECOMMENDATIONS.md). Multi-variant đồng nhất giữ cùng timeline; sidecar audio/subtitle, live/LL-HLS, DRM lạ hoặc ranh giới không chắc chắn được giữ nguyên và báo chưa hỗ trợ, không cắt liều gây lệch tiếng/mất cảnh.
- Segment `convertv*` chứa cảnh phim có banner tài trợ nên **không cắt**. Không xóa quảng cáo đã in/trộn vào cảnh phim, không can thiệp iframe khác origin và không hứa lọc được mọi nguồn/định dạng chưa nhận diện.

## Kho phim hợp nhất

Truy cập **http://localhost:5173/#/browse** hoặc **Kho phim** trên navbar. Giao diện chỉ ghi **Kho phim**, không có tên nhà cung cấp; ô liên kết “Toàn bộ kho phim KKPhim” đã được bỏ.

- `/api/movies` phân trang/lọc/tìm trên **một danh mục thống nhất trong PostgreSQL**, không cộng hai số tổng hoặc nối hai trang nguồn rồi bỏ trùng cục bộ.
- Đọc tất cả trang từ `/v1/api/danh-sach` của KKPhim và `/api/films/phim-moi-cap-nhat` của NguonC. Giữ phim KKPhim khi trùng; bổ sung phim còn thiếu ngay từ listing nguồn thứ hai, không chặn nhập kho để tải trước toàn bộ danh sách tập. Có URL trong metadata không có nghĩa đã kiểm chứng phát được.
- Ưu tiên mã TMDB theo **loại + ID + mùa TV**, rồi IMDb và tên/tên gốc + năm khi không có mã mâu thuẫn. Không gộp mùa 0/1/2; phần tiếp theo của phim điện ảnh được phân biệt bằng ID phim chứ không coi là mùa TV. Tên khác nhau/thiếu mã vẫn có thể mơ hồ; ưu tiên không xóa nhầm phim khác.
- Phim bổ sung được gọi bằng ID public ổn định `film-...`, ánh xạ về slug nguồn bên trong server. Chi tiết, chọn server/tập, yêu thích và tiến độ cùng dùng ID này. Alias đã lưu vẫn đọc được dù bản ghi không còn xuất hiện trong danh sách hợp nhất.
- Chuẩn hóa thể loại/quốc gia, ảnh dọc/ngang (API thứ hai đặt tên thumb/poster ngược nguồn chính), diễn viên và các nhóm tập. Không tạo điểm đánh giá từ mã IMDb/TMDB.
- Banner/hàng trang chủ dùng `/api/recommendations`: phim mới năm hiện tại/năm trước và tuyển chọn tên tuổi nổi bật từ metadata thật; không lấy phim cũ vừa sửa ngày cập nhật làm gợi ý mới. Artwork HD vẫn dùng API ảnh đã xác minh.
- Có trang đầu/cuối, trước/tiếp, nhập số trang, giữ bộ lọc khi đổi trang và các năm trước 1970. Mặc định 24 phim/trang, không đưa toàn bộ ảnh vào DOM.

### Đồng bộ và khởi động lại

Lượt đầu chạy nền sau migration, vẫn phải đọc hàng nghìn **trang listing** nên có thể mất nhiều phút; không tải hàng chục nghìn chi tiết/tập trước khi đưa phim vào kho. Trong lúc chưa có snapshot, vẫn duyệt nguồn chính bình thường; chi tiết slug thiếu ở nguồn chính có thể fallback sang nguồn thứ hai khi nhận **404**, không đổi nguồn khi chỉ bị lỗi mạng/503.

Sau khi có đủ nguồn chính, hệ thống công bố nền danh mục rồi thêm listing bổ sung từng trang. Checkpoint mới `index` độc lập: giữ nguyên checkpoint/cache cũ và alias `film-...`, không reset DB. Trang lỗi 502/429 được chờ thử lại; restart tiếp tục từ các trang đã commit. Vẫn giữ pacing, Retry-After, retry hữu hạn và advisory lock. Khi mở phim/xem, tải chi tiết mới và bổ sung phân loại còn thiếu. `metadataOnly`/`unclassified` trong trạng thái phản ánh phần metadata chưa đầy đủ; `complete` chỉ xác nhận đã quét hết listing, **không chứng nhận mọi nguồn video phát được**.

- Tự làm mới mỗi **6 giờ**, cấu hình `CATALOG_REFRESH_SECONDS`.
- Danh mục, cache trang/chi tiết và checkpoint đều được giữ trong volume DB qua restart. Lượt chưa xong được ưu tiên tiếp tục ngay, kể cả khi danh mục vừa có cập nhật mới.
- Xem trạng thái (cần cookie đăng nhập): **http://localhost:8001/api/catalog-status** trên máy bàn giao, hoặc `/api/catalog-status` cùng origin website. `ready:true` nghĩa kho đã dùng được (có thể vẫn đang bổ sung); `complete:true` mới nghĩa đã hết các trang của lượt hiện tại; `addedMovies` là số phim bổ sung đã commit thật, `pendingPages` là số trang chờ thử lại. `syncing:true` nghĩa worker đang làm việc.
- Có thể chạy chủ động sau khi build image mới:

```sh
docker compose exec backend python -m scripts.sync_catalog
```

`python -m scripts.smoke_source --full-catalog` chỉ kiểm tra nguồn chính. Không tác vụ nào tải video về server; DB lưu metadata danh mục, không phải bản sao video offline.

## Dữ liệu thật và TMDB_KEY

**Không cần TMDB key để duyệt, tìm và xem phim từ hai nguồn.** Metadata rating/trailer/genre/runtime có sẵn được adapter đọc từ nguồn.

Muốn các hàng **Đang thịnh hành, Phổ biến, Đánh giá cao theo TMDB**:

1. Tạo API key TMDB hợp lệ.
2. Đặt trong `.env` ở root:

```dotenv
TMDB_KEY=your_tmdb_api_key
```

3. Chạy lại `docker compose up -d --build --wait`.

Key chỉ dùng ở backend, không nhúng vào bundle frontend. `/api/discovery` lấy ranking TMDB rồi đối chiếu `/tmdb/{movie|tv}/{id}` của KKPhim; chỉ hiện mục thực sự tìm thấy, giữ thứ hạng nguồn khi có mục bị thiếu.

Khi **không có key**:

- Hero dùng phim mới cập nhật thật.
- Hàng đánh giá cao sắp theo điểm TMDB/IMDb thật trong các danh mục đã tải, không tuyên bố là bảng điểm toàn bộ kho.
- Không dùng lượt mở trên một trình duyệt để gọi là Top 10 toàn hệ thống. Không có TMDB key vẫn có tuyển chọn “Phim nổi bật” và “Mới ra mắt”; không tự tạo bảng xếp hạng hay điểm đánh giá.
- Không tự gắn nhãn thịnh hành/phổ biến nếu không có nguồn ranking.

Không tạo match %, age rating, runtime hay điểm đánh giá giả. Trường thiếu hoặc placeholder “Đang cập nhật” được bỏ khỏi metadata.

## VIDEO_SOURCE_RESOLVER

Sửa tại **`frontend/src/config.js`**:

```js
export const VIDEO_SOURCE_RESOLVER = (movie, episode) =>
  episode?.link_m3u8 || movie.video_url || '';
```

Có thể trả URL MP4 hoặc HLS có quyền phát, tuyệt đối hoặc tương đối, ví dụ:

```js
export const VIDEO_SOURCE_RESOLVER = movie =>
  movie.slug === 'ten-phim-cua-ban' ? 'https://your-cdn.example/movie.m3u8' : '';
```

Nếu không có video thì dùng trailer YouTube hợp lệ; nguồn nhúng từ provider của bộ phim vẫn là lựa chọn dự phòng. hls.js được bundle/lazy-load, không phụ thuộc một CDN script bên ngoài. Đổi config rồi build lại frontend.

## Lưu trữ và quyền riêng tư

- LocalStorage namespace `cinevo.*`: list, likes, progress, lượt mở trong ngày. Chỉ giữ metadata gọn, không chép hàng trăm URL tập vào mỗi bản ghi tiến độ.
- PostgreSQL: viewer_profiles, accounts, account_sessions, auth_rate_limits, movies, favorites, watch_progress, catalog_entries, catalog_state, catalog_cache. Cookie phiên/khách do backend cấp, HttpOnly / SameSite=Lax; Secure khi triển khai HTTPS.
- `event_version` tăng đơn điệu và upsert có điều kiện chặn request tiến độ cũ/lặp ghi đè. Seek lùi với sự kiện mới vẫn được lưu.
- LocalStorage khách dùng `cinevo.*`; tài khoản dùng `cinevo.user.<public-account-id>.*`. Xóa localStorage sẽ mất like và dữ liệu chỉ lưu local; yêu thích/tiến độ đã đồng bộ có thể lấy lại bằng phiên khách còn hợp lệ hoặc đăng nhập cùng tài khoản trên thiết bị khác. Like độc lập hiện vẫn là dữ liệu local theo tài khoản, không hứa đồng bộ like giữa thiết bị.

## Biến môi trường

| Biến | Mặc định |
| --- | --- |
| KKPHIM_BASE_URL | https://phimapi.com |
| NGUONC_BASE_URL | https://phim.nguonc.com |
| CATALOG_AUTOSYNC | true |
| CATALOG_REFRESH_SECONDS | 21600 (6 giờ) |
| TMDB_KEY | trống, tùy chọn |
| POSTGRES_DB / POSTGRES_USER | movie / movie |
| POSTGRES_PASSWORD | movie_local_change_me — đổi khi triển khai |
| POSTGRES_PORT | 55432 |
| DATABASE_URL | dùng khi chạy backend ngoài Docker; Compose tự dùng host db |
| COOKIE_SECURE | false local; true khi có HTTPS |
| FRONTEND_PORT / BACKEND_PORT | 5173 / 8000 |
| TEST_DATABASE_URL | tùy chọn: PostgreSQL dùng schema test ngẫu nhiên |

Mật khẩu đặc biệt cần URL-encode trong URL kết nối. Đổi biến POSTGRES_* không tự đổi tài khoản trong volume đã tồn tại.

## Kiểm thử

```sh
# PostgreSQL thật, không xóa bảng public của ứng dụng:
docker compose exec -e TEST_DATABASE_URL=postgresql+psycopg://movie:movie_local_change_me@db:5432/movie backend python -m pytest -q

# Adapter smoke dùng nguồn thật:
docker compose exec backend python -m scripts.smoke_source

cd frontend
npm ci
npm test
npm run build
npm audit
```

Nếu đổi mật khẩu DB thì sửa URL test tương ứng. Backend test không cần mạng, dùng fixture; có thể chạy SQLite **chỉ cho test** bằng `cd backend && python -m pytest -q` sau khi cài requirements.

Kết quả bản Cinevo: **[docs/UI_VERIFICATION.md](docs/UI_VERIFICATION.md)**. `docs/VERIFICATION.md` giữ biên bản backend ban đầu.

## Chạy phát triển

Cần Python 3.12, Node 22.12+. Từ repository:

```sh
docker compose up -d db
python -m venv .venv
# POSIX: source .venv/bin/activate
# PowerShell: .venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt
cd backend
alembic upgrade head
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Terminal khác: `cd frontend && npm ci && npm run dev`. Nếu `.env` dùng BACKEND_PORT=8001, chạy Uvicorn với cổng đó; Vite proxy đọc cùng biến. Dừng frontend/backend container trước nếu cổng bị trùng.

## Giới hạn

Chưa có key TMDB để kiểm tra ranking live; đã test đối chiếu bằng fixture. YouTube và CDN có thể chặn mạng, vùng hoặc embedding. Iframe khác origin không có timeline đáng tin cậy để lưu thời gian phim. Host embed.streamc đã trả Cloudflare 403 trên máy kiểm tra; API metadata/tập hoạt động nhưng không thể bảo đảm mọi host phát được tại mọi vùng/IP. Có liên kết Mở trình phát khi dùng nguồn nhúng; không proxy hoặc vượt bảo vệ của host. Chưa thử Safari/Firefox và thiết bị mobile vật lý; đã kiểm tra Chromium với các viewport yêu cầu. Khi public cần HTTPS, backup, rate limiting/monitoring và quyền sử dụng nguồn phim.
