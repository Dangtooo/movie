# Cinevo — kiểm chứng UI hiện tại

Thiết kế trang phim theo `CLAUDE_PROMPT.md`, thêm landing và tài khoản theo `LANDING.md`, thay cho bản scroll-ruler trước. Source UI dùng CSS và `motion/react`, chạy FastAPI/PostgreSQL với adapter hai nhà cung cấp.

## Cập nhật player, index kho và gợi ý

- **105 frontend / 110 backend / 18 Workers tests passed**, PostgreSQL tạm riêng; production build, TypeScript và dry-run hai Workers thành công.
- Đã xem trang chủ với metadata thật ở desktop 1440px và viewport 390px; phát thật `ke-tao-mua` tới 88,097977s, pause/đọc tiến độ và vào/ra fullscreen desktop. Không phải test Safari/iPhone thật.
- iOS ưu tiên native HLS sạch, theo dõi fullscreen WebKit, buffer hữu hạn và recovery giữ vị trí. Kho dùng index listing/on-demand detail; trang chủ tuyển chọn phim mới/tên tuổi thật thay cho cập nhật cũ hay Top 10 local.
- **Chưa xác minh lỗi 10 phút trên iPhone, chưa quét full catalog production hoặc triển khai cloud trong lượt này.** Chi tiết, screenshot và checklist: [PLAYBACK_CATALOG_RECOMMENDATIONS.md](PLAYBACK_CATALOG_RECOMMENDATIONS.md).

## Cloudflare + Supabase — kiểm chứng ở lượt port trước

- Không sửa file nào trong `frontend/` (kiểm tra bằng git diff). Giao diện/player/HLS/clock resume giữ nguyên source.
- Frontend **84 tests / 17 files**; backend **97 tests**, PostgreSQL 17 thật, schema tách riêng; Worker **16 tests**, database tạm riêng. Không dùng Docker ở lượt này.
- TypeScript check và hai lệnh Wrangler/Pywrangler **deploy --dry-run** thành công. API bundle khoảng **290 KiB / 66 KiB gzip**, Python source helper khoảng **10,1 MiB / 2,5 MiB gzip**.
- Hai Worker đã chạy thực trong **workerd local**, qua service binding và Hyperdrive local tới database tạm: assets Vite, 401 khi chưa đăng nhập, đăng ký/đăng nhập, metadata thật `ke-tao-mua`, yêu thích, lưu/đọc lại giá trị tiến độ thử **123,5s**, từ chối event_version cũ, logout thu hồi ngay. Đây là test API với giá trị tổng hợp, **không phải đo thời gian phát video** ở lượt này.
- Hash PBKDF2 **600.000 vòng** do Worker tạo được backend Python gốc xác minh thành công. Test có account isolation, merge guest/retire UUID, đăng ký đua, RLS/quyền browser, bộ lọc/count/sort/search và ID server nguồn bổ sung.
- `npm audit` cho package Cloudflare: **0 vulnerabilities**. Không log mật khẩu, session token hoặc SQL parameters. Guard deploy chặn Hyperdrive ID mẫu và query cache chưa tắt.
- **Chưa deploy cloud, chưa kết nối Supabase của người dùng**, chưa xác minh TLS/Hyperdrive origin hay hạn mức tài khoản thực tế. Lượt kiểm tra runtime trước dùng override CPU 5.000 ms. Theo yêu cầu Free mới, đã bỏ override này ở cả hai Worker; **chưa xác minh CPU thực tế trên Free**, không đại diện đã chạy Free thành công.
- Importer gốc không đổi; CLI/lịch GitHub Actions thay vòng lặp nền, có heartbeat hết hiệu lực sau 90 giây. Chưa kích hoạt workflow hay nhập dữ liệu lên Supabase.
- Hướng dẫn và vị trí cần điền: [DEPLOY_CLOUDFLARE.md](DEPLOY_CLOUDFLARE.md).

## Kết quả tự động ở lượt UI trước (local Compose)

- Frontend: **84 tests / 17 files passed**.
- Backend: **82 passed**, chạy trong Compose với PostgreSQL thật qua `TEST_DATABASE_URL`; schema test được tách khỏi dữ liệu ứng dụng.
- `npm run build`: thành công; Vite có cảnh báo Player chunk khoảng **599 kB / 188 kB gzip**, chủ yếu hls.js, chỉ tải khi vào trang xem.
- `npm audit`: **0 vulnerabilities**.
- `alembic check`: `No new upgrade operations detected.`
- Compose: database, backend, frontend đều **healthy**. Website `http://localhost:5173/`, Swagger `http://localhost:8001/docs` theo `.env` của máy này.

Test gồm normalization/metadata nguồn, discovery không key và đối chiếu ranking thật; favorite/guest isolation; tiến độ stale/duplicate/backward-seek; search debounce/clear; timeline hero/pause; HLS lifecycle; chọn tập/khôi phục và lưu thời gian thực; local list/like tách biệt, daily opens và metadata gọn.

## Ô tìm kiếm — bản cập nhật

- Navbar và Kho phim dùng cùng field nền tối, viền mảnh, bo 6px; focus đỏ nhẹ ở container, input bên trong border 0 / outline-style none. Focus bàn phím vẫn nhìn thấy; forced-colors có outline hệ thống, không tắt focus toàn ứng dụng.
- Kho phim có nút xóa từ khóa riêng, trả focus về input, hủy debounce cũ và giữ country/year/sort; nút tìm và dropdown/reset cùng phong cách. Sửa xung đột `.filter-note` của player làm ghi chú tìm kiếm bị position:absolute; ghi chú kho nay nằm đúng flow.
- Chromium desktop 1440px tìm “kẻ tạo mưa” trả 2 card thật. Kiểm tra 1024/768/390px không overflow; 1024px field không đè desktop nav, mobile che logo/menu khi mở search để không còn chữ lộ phía sau, font input 16px tránh auto-zoom.
- Clear trên URL có keyword/country/year/sort/page: bỏ riêng keyword và page, giữ các bộ lọc khác; focus vẫn trên ô kho. Có 3 regression tests mới cho aria/keyboard order, clear/debounce/filter preservation và submit.
- Ảnh: [desktop](screenshots/search-desktop.png), [mobile](screenshots/search-mobile.png).

## Bản hiện tại — playlist sạch, không seek qua quảng cáo

- Đã thay auto-seek bằng `cleanHls.js` / `pLoader`: lọc trước khi hls.js parse/buffer, không tải segment spot. Bỏ nút khiên và toast skip; timeline/duration phản ánh media playlist sau cắt. Quyền truy cập bắt buộc đăng nhập giữ nguyên.
- Mở rộng classifier cho host **s4.phim1280.tv**, được đối chiếu từ playlist thật; không mở rộng bằng phỏng đoán đường dẫn `convertv*` vì đó có thể là cảnh phim.
- Audit metadata 4 phim: **Căn Nhà Không Mái Che 3004,22 → 2969,52s**, **Kẻ Tạo Mưa 2535,68 → 2533,68s**, **Thăng Cấp Một Mình 1460,22 → 1425,52s**, **Truy Tìm Công Lý / Thám Tử Neagley 3477,06 → 3442,36s**. Cả 4 chỉ loại spot được nhận diện, không tải/tái mã hóa cả phim.
- GUI Chromium / tài khoản profile riêng: Căn Nhà chạy **898 → 906,177661s**, qua điểm nối **901,48s** mà không seek/wait; **0 request `/vN/<hash>/segment_*`**. Source không còn khung quảng cáo để append. Timeline hiển thị **49:29**, không còn **50:04**.
- Mẫu Căn Nhà: pause ở clock sạch **906,177661s**, DB lưu clock nguồn **940,877661s / 3004,22s**. Reload khôi phục chính xác **906,177661s**; không làm mất lịch sử theo clock nguồn của bản trước.
- Mẫu host mới Thăng Cấp Một Mình: chạy **895 → 903,189565s**, qua điểm nối **898,20s**: **0 seeking, 0 waiting, 0 request segment quảng cáo**. Duration thật của video **1425,52s**, không có cảnh spot chen vào trước khi nhảy.
- Các quan sát này kiểm tra network/event playback, không tuyên bố mọi thiết bị hay mọi frame đều không dropped. Browser background có thể throttle callback; Safari/iOS thật chưa kiểm tra.
- Test bổ sung: lọc trước callback parser; timeline nhiều đoạn và resume cũ; IV AES theo sequence gốc; key/MAP; byte-range; bỏ external interstitial; không cắt cue lẻ trong segment/live/DRM; native multi-variant, URL tuyệt đối, revoke/abort; từ chối chỉnh riêng video có sidecar track để tránh lệch A/V.
- [Ảnh player với timeline sạch](screenshots/player-clean-stream.png). Các clip chưa có marker/chữ ký an toàn, quảng cáo in sẵn trong cảnh hoặc iframe khác origin vẫn là giới hạn; không hứa mọi nguồn đều sạch.

## Lịch sử bản bắt buộc đăng nhập và auto-seek trước khi thay bằng playlist sạch

- Màn hình đầu chỉ còn logo, form đăng nhập/đăng ký và nút điều khiển hiệu ứng. Không có Kho phim/Vào xem phim/Khám phá trước, badge, quote, slogan hoặc cột nội dung quảng bá. Giữ card, fluid đỏ–trắng và bo góc 6px.
- Guard chạy trước khi mount movie/provider: truy cập trực tiếp browse/watch/search/alias chuyển về đăng nhập và giữ `next` đúng phim/tập. Mọi API phim, ảnh, danh mục, thư viện cũng kiểm tra session; 14 tổ hợp đường dẫn/phương thức được kiểm tra trả **401** khi không có phiên, kể cả giả mạo cookie viewer. Health và auth/me vẫn public.
- GUI profile riêng: mở watch chưa đăng nhập → form; đăng ký → đúng URL watch; đăng xuất → form; dán lại watch vẫn bị chặn. DOM đăng nhập không có video hoặc link catalog. Không tác động cookie/dữ liệu trình duyệt mặc định.
- Kiểm tra trực tiếp HLS của **Kẻ Tạo Mưa** và **Căn Nhà Không Mái Che** thấy spot riêng ở gần 901s. Chỉ nhận diện nhóm `/vN/<hash>/segment_*.ts` ngắn, được ngắt hai đầu trên host KK đã kiểm tra; hoặc CUE-OUT/CUE-IN rõ ràng. Không đoán theo mốc 15 phút hay mọi discontinuity.
- Video thật **Căn Nhà Không Mái Che / Tập 01**: tắt tính năng và seek 905s xác nhận đó là spot quảng cáo riêng. Bật lại, phát từ 900s thì player tự nhảy qua **901,48–936,18s**, tiếp tục phát ở **936,778322s**, hiện “Đã bỏ qua quảng cáo”. Duration giữ **3004,22s**; pause lưu DB **938,403063s** đúng currentTime thật.
- Xem thực tế tại **184s** xác nhận các segment `convertv*` chứa **cảnh phim với banner tài trợ**, không phải quảng cáo riêng. Đã loại khỏi nhận diện; bản chốt seek 184s vẫn giữ **184s**, chỉ nhận diện 1 spot, không mất cảnh. Có regression test bảo vệ trường hợp này.
- Nút khiên bật/tắt tự bỏ qua; playlist/key/timestamp không bị sửa hay proxy. Không xóa banner in sẵn, không đọc/sửa iframe khác origin, không hứa mọi nguồn đều nhận diện được. Native HLS dùng request metadata trực tiếp, lỗi CORS không chặn phát.
- Kiểm tra mobile player 390px: scrollWidth **390**, hàng điều khiển **362px**, nút fullscreen kết thúc ở **376px**, không overflow khi thêm nút khiên.
- Ảnh tài khoản mới ghi đè các file landing/auth bên dưới; thêm [player tự bỏ qua spot](screenshots/player-ad-skip.png). Tài khoản kiểm thử riêng được dọn sau kiểm tra.

## Lịch sử bản landing/tài khoản trước yêu cầu bắt buộc đăng nhập

- Giữ nền charcoal/đỏ/trắng và wordmark của trang phim. Landing có WebGL fluid thật: vorticity/pressure/advection, mực đỏ và hơi trắng, theo chuột + con trỏ tự chạy; không chỉ gradient giả. Có word reveal, glass email bar, nút bo 6px và nút dừng/chạy hiệu ứng. Bỏ hoàn toàn How it works/Pricing/Products/Blog, không có waitlist/social proof bịa.
- Chromium 1440×900 xác nhận `data-engine=webgl`, chiều cao trang đúng 900px, không overflow ngang. Form email mang email đã nhập sang đăng ký bằng router state, không nhét email/mật khẩu vào URL.
- Thử trên browser profile riêng, không động vào dữ liệu/cookie khách mặc định: đăng ký thật → API 201 → tên tài khoản trên trang phim; reload vẫn đăng nhập; đăng xuất → hồ sơ khách; mật khẩu sai hiện lỗi thật; mật khẩu đúng → trang phim, không lỗi console. Đã đăng ký thêm tài khoản mới sau sửa để xác minh toàn bộ redirect.
- Phát hiện và sửa `ResizeObserver.observe(null)` trong chuyển trang sau xác thực. Có regression test cho trường hợp chưa có main trong frame redirect.
- `document.cookie` không đọc được session; không có password/token/session key trong localStorage. PostgreSQL giữ hash mật khẩu + hash token, phiên thu hồi được. UUID khách cũ không thể đọc thư viện tài khoản.
- Backend test bao gồm đăng ký/đăng nhập/đăng xuất, cookie Secure, hết hạn/thu hồi, giới hạn thử lưu DB, lỗi đăng nhập không tiết lộ email, không phản chiếu mật khẩu khi validation, hợp nhất dữ liệu khách và cô lập tài khoản/browser.
- Frontend test thêm tách cache theo tài khoản, bỏ response phiên cũ, chặn video cleanup ghi nhầm người dùng, serialize add/remove favorite, form validation/thông báo lỗi, hiện/ẩn mật khẩu, routing và giải phóng toàn bộ GPU resource sau resize/unmount.
- Trang phim giữ tại `#/trang-chu`, kho `#/browse`; xem khách vẫn hoạt động. Like vẫn local theo tài khoản, chưa đồng bộ đa thiết bị. Chưa có email verification/password reset; không hiển thị nút giả.
- Ảnh mới: [landing desktop](screenshots/landing-desktop.png), [landing mobile](screenshots/landing-mobile.png), [đăng nhập desktop](screenshots/auth-login-desktop.png), [đăng ký mobile](screenshots/auth-register-mobile.png).

## Bản ghép nguồn và bỏ nhãn nhà cung cấp

- Đã đọc tài liệu `https://phim.nguonc.com/api-document`, kiểm tra JSON danh sách/chi tiết thực. Đã thêm normalizer cho phân trang, mã TMDB/IMDb, thể loại/quốc gia, diễn viên và server/tập; không coi mã phim là rating.
- Nguồn mới đặt tên ảnh ngược nguồn chính: mẫu thật có thumb **336×504** và poster **1280×720**. Đã đổi về cùng quy ước portrait/backdrop trong API nội bộ.
- Migration **0003** thêm catalog_entries/catalog_state; snapshot toàn kho giữ nguyên khi lỗi, chỉ publish trong transaction. Test đã kiểm tra rollback, lọc/phân trang chính xác, bảo toàn season 0/1/2, movie sequel, mã public ổn định, chọn đúng provider, yêu thích/tiến độ và guest isolation.
- Kiểm tra khóa trên PostgreSQL đang chạy: lệnh `python -m scripts.sync_catalog` trả **A refresh is already running**, không mở lượt quét trùng. Nhịp gọi được giới hạn, có retry hữu hạn và tôn trọng Retry-After.
- Browser sau reload: trang chủ **không có `.catalog-entry`**, không có chữ KKPhim/NguonC trong text; navbar và heading trang browse đều ghi **Kho phim**.
- Mẫu **Tín Hiệu (Phần 2)**: endpoint phim nguồn chính trả **404**, API nội bộ trả **200** từ nguồn bổ sung. Có 2 server × 3 tập. Browser mở đúng embed Vietsub rồi đổi sang server Thuyết minh, cập nhật URL/server/embed và đóng drawer đúng. localStorage chỉ ghi tập đã mở, không có position/duration giả.
- **Giới hạn quan trọng:** hai host embed.streamc được thử trả HTTP **403 / Cloudflare** trên máy này, kể cả truy cập trực tiếp; chưa xác nhận được phát video thật của mẫu này. Không proxy/bypass bảo vệ của host. Player có liên kết **Mở trình phát** để người dùng mở trực tiếp bằng thao tác của mình.
- **Bản sửa import có checkpoint đã đưa phim thật vào kho:** lúc đối chiếu trực tiếp DB có **30.697 phim nguồn chính + 732 phim bổ sung = 31.429 phim**, kiểm tra toàn bộ 732 mục bổ sung bằng bộ đối chiếu nguồn chính cho **0 trùng**. Đây là số đã commit, không phải số ứng viên; tiếp tục tăng khi worker chạy.
- Kiểm tra restart thật: trước restart có **203 phim thêm / cursor 143**; sau restart có **220 phim thêm / cursor 149**, cùng generation, không mất phim, không quay về trang 1.
- Nguồn có lỗi ở trang **245, 279, 290**: chúng được giữ trong danh sách chờ, worker vẫn sang trang **389** và số phim đã thêm tiếp tục tăng. Không còn hủy toàn lượt vì một trang 502.
- Browser mở Kho phim thấy **31.074 phim** tại thời điểm chụp, các card đầu gồm Nàng Tựa Vu Sơn, Một Mình Tu Tiên Giữa Tận Thế, Đi Tìm Wanda (Phần 2). Tìm **Nàng Tựa Vu Sơn** trả card đúng, bấm mở modal có nội dung thật; các API chi tiết của 3 mẫu đều trả 200 và có server/tập. UI vẫn không có tên nhà cung cấp.
- Migration **0004** thêm cache trang/chi tiết; test PostgreSQL xác minh lỗi trang 2 vẫn giữ phim từ trang 1/3, service mới sau restart chỉ lấy lại trang 2, và resume an toàn nếu crash giữa publish baseline và lưu phase.
- `ready:true, complete:false, syncing:true`: kho hợp nhất đã phục vụ, lượt import đầy đủ vẫn tiếp tục. API `/api/catalog-status` là số liệu hiện tại; không coi 732 là số cuối cùng của nguồn. Lượt hoàn tất mới chuyển complete=true và lên lịch làm mới sau 6 giờ.

## Lịch sử kiểm tra banner và nguồn chính trước khi ghép

- Đọc toàn bộ endpoint danh mục tổng KKPhim với thứ tự `_id` tăng dần: **1.280/1.280 trang**, **30.698 bản ghi**, **30.698 ID duy nhất**, **0 trang lỗi**, số nguồn ổn định 30.698 trong lần quét cuối.
- Phân loại: **17.300 single, 9.373 series, 3.641 hoathinh, 384 tvshows**.
- Lần quét ban đầu gặp nguồn đổi tổng từ 30.700 xuống 30.698 trong khi chạy, không dùng lần đó làm bằng chứng snapshot đầy đủ; đã quét lại và đối chiếu thành công. Không gắn cứng số phim vào UI.
- Browser tại 1920px xác nhận ảnh banner có bitmap thật **3840×2160**, URL `/original/8ZJYKoCmRCdaMDArewEwg3Uy8Bg.jpg`. Không chỉ phóng to thumbnail. Khi kiểm tra ảnh không có iframe trailer tự phát che bên trên.
- Ảnh lấy từ image index của KKPhim, không cần `TMDB_KEY`; có srcset và size tính cả crop chiều dọc. Metadata ảnh được cache 1 giờ. CDN ảnh vẫn tải trực tiếp trong browser, không proxy binary qua Python.
- Browser bấm Kho phim → Trang cuối đi tới `#/browse?page=1280`; hiển thị **30.697–30.698 / 30.698 phim**, 2 card, nút Tiếp bị vô hiệu hóa đúng.
- Viewport 390px tại trang cuối: scrollWidth **390**, pagination width **358**, không overflow ngang.
- Browser nhập 640 vào form nhảy trang → `#/browse?page=640`, đúng **15.337–15.360 / 30.698 phim**, 24 card. Ảnh banner trên viewport 390px được decode từ bản **1280×720**, không overflow; trên desktop dùng bitmap 4K. Có trang đầu/cuối, giữ bộ lọc/sắp xếp, chọn được các năm trước 1970. Bản lúc đó có liên kết toàn kho, hàng mới cập nhật và TV Shows; bản hiện tại đã bỏ ô liên kết theo yêu cầu mới.
- Chỉ ảnh banner ưu tiên HD/4K; card nhỏ vẫn dùng thumbnail để tiết kiệm băng thông. Nguồn không có ảnh HD thì dùng ảnh gốc KKPhim dự phòng, không tạo ảnh/độ phân giải giả.

## Chromium qua Orca

### Responsive

Đã kiểm tra các viewport 1920, 1280, 768 và 390px: token số cột **6 / 5 / 3 / 2**. Có kiểm tra thêm 1440 và 1024px. Mobile dùng menu Duyệt, search và avatar gọn; không hover-preview khi pointer coarse.

- Search `mai` trả **24 phim thật**, bỏ hero và hiển thị grid; tại 1920px là sáu cột.
- Hover card search đo được transform **scale(1.35)**, origin bên trái cho card đầu hàng; xuất hiện play/list/like/more và metadata từ API.
- Thêm **Căn Nhà Không Mái Che** vào list và like bằng hai nút riêng: localStorage có slug trong `cinevo.list`, đồng thời `cinevo.likes[slug] === true`.
- Modal có metadata, diễn viên/đạo diễn và phim tương tự; mobile width **366px** tại viewport 390. Body `overflow:hidden`, nền `inert:true`; đóng trả focus và mở khóa scroll.
- URL cũ `http://localhost:5173/phim/ke-tao-mua` được chuyển về hash route và mở modal **Kẻ Tạo Mưa** trên tab mới.

### Video thật

Đã phát HLS **Kẻ Tạo Mưa**, duration quan sát khoảng **2535 giây**, currentTime tăng khi phát, đổi tốc độ và seek bằng phím. Đã kiểm tra localStorage có thời gian đo được và reload/resume từ bản lưu. Lần kiểm tra cuối bản deploy: duration **2535.68s**, pause bằng phím K tại **160.737519s**; bản lưu không chứa danh sách URL tập. Drawer mở trên mobile rộng **352px**, focus vào nút đóng; chọn Tập 01 đóng drawer, giữ đúng thời gian và không thêm history entry. Nút Quay lại trả về home. Bản player dùng timeline native thực, không có bộ đếm giả.

Iframe/YouTube fallback không cho ứng dụng đọc thời gian phim đáng tin cậy: chỉ lưu tập/lần mở, không tự tăng tiến độ. Phụ đề và next-episode chỉ hiện khi nguồn thực có dữ liệu tương ứng.

### Ảnh bàn giao

- [Desktop](screenshots/ui-desktop.png)
- [Mobile](screenshots/ui-mobile.png)

Ảnh phản ánh phim và dữ liệu local tại thời điểm kiểm tra; catalog thay đổi theo nguồn, không phải dữ liệu mẫu gắn cứng.

## Giới hạn được giữ rõ ràng

- Không có `TMDB_KEY` trên máy kiểm tra. Không xác nhận ranking TMDB live; đường đối chiếu đã test bằng fixture. Có thể bật theo README.
- Top 10 không key dùng lượt mở thực trên **trình duyệt này**, có tooltip giải thích; không bịa bảng top toàn cầu. Điểm đánh giá cao lấy từ metadata API của danh mục đã tải.
- Chưa kiểm tra Safari/Firefox, mobile vật lý, track phụ đề thật hoặc fullscreen native của hệ điều hành. YouTube được mở bằng thao tác người dùng, đã nối sự kiện kết thúc/lỗi; độ sẵn có phụ thuộc nguồn/embedding.
- Starlette TestClient có một deprecation warning AnyIO, không làm fail test.
- Không tạo `.tmp` để triển khai; đã xóa các file tạm/log thừa, thư mục font và scroll-ruler cũ không còn được dùng.
