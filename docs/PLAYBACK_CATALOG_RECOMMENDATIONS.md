# Player iOS, index hai nguồn và gợi ý trang chủ

## Thay đổi

### Player

- iPhone/iPad (kể cả iPad chế độ desktop) ưu tiên native HLS **đã lọc playlist**, thay vì mặc định ManagedMediaSource. Desktop vẫn dùng hls.js. Giới hạn buffer trước/sau và dung lượng buffer MSE.
- Theo dõi `webkitbeginfullscreen`, `webkitendfullscreen`, presentation mode và fullscreen chuẩn; không hủy/rebuild video mỗi lần ra/vào fullscreen. Gọi native fullscreen trực tiếp trong thao tác người dùng.
- Sự kiện metadata lặp lại không tự tua về resume ban đầu. Recovery hữu hạn giữ vị trí theo clock nguồn, trạng thái phát, âm lượng và tốc độ; không restart định kỳ theo phút.
- “Làm mới nguồn” tải lại chi tiết/tập với `refresh=1`, lấy URL mới thay vì dùng mãi metadata cũ. Giữ nguyên server/tập khi ID vẫn có trong phản hồi.
- Sau lỗi có lựa chọn **chủ động** dùng HLS gốc trên Apple, kèm cảnh báo không lọc quảng cáo. Không tự âm thầm tắt bộ lọc. Không proxy video/vượt chặn CDN.
- Chẩn đoán tại `window.__cinevoPlayerDiagnostics()` khi player được gắn: tối đa 60 sự kiện, trạng thái/clock/error code, không URL, token, cookie hay tài khoản. Không gửi telemetry ra ngoài.

**Chưa chứng minh đã hết lỗi đen fullscreen sau 10 phút trên iPhone thật.** Các thay đổi giảm rủi ro ở đường native/fullscreen/buffer và hỗ trợ phục hồi; cần kiểm tra thiết bị thực bên dưới.

### Kho phim

- Index tất cả trang listing của KKPhim và NguonC; không tải trước chi tiết/tập của mọi phim để quyết định được vào kho hay không.
- Ưu tiên KKPhim khi xác định trùng. Giữ matcher thận trọng theo TMDB/IMDb/loại/năm/mùa; không gộp các phần chỉ vì tên giống nhau.
- Checkpoint `index` riêng, retry trang lỗi và khóa PG cũ. Giữ checkpoint `sync`/cache cũ, alias `film-...`, tài khoản, yêu thích, lịch sử. Không migration phá dữ liệu/reset DB.
- Công bố baseline nguồn chính sau khi quét xong nguồn chính, rồi commit bổ sung theo trang. Generation cũ vẫn dùng được nếu bước quét nguồn chính mới thất bại.
- Sau lượt quét **hoàn tất**, listing bổ sung không còn tồn tại được ẩn khỏi kho; alias cũ vẫn lưu để không xóa URL/lịch sử. Slug đổi nhưng nhận diện cùng phim không tạo hai thẻ đang hiển thị.
- Chi tiết chỉ tải khi mở; cập nhật phân loại còn thiếu, không lưu danh sách URL tập vào thẻ index. Một số listing thiếu thể loại/quốc gia/loại nên bộ lọc chưa thể bao phủ chúng cho tới khi được bổ sung.
- `/api/catalog-status`: `metadataOnly`, `unclassified` phản ánh thiếu metadata; `ready` khác `complete`. Hoàn tất index **không chứng nhận mọi video phát được**.
- Chuẩn hóa link protocol-relative/nhóm tập lỗi của NguonC; ưu tiên embed phim thật thay vì trailer nếu không có stream trực tiếp. 403/Cloudflare/CORS/nguồn chết vẫn có thể ngăn phát và được báo đúng, không bypass.

### Trang chủ

- Snapshot PostgreSQL `catalog_state.home`, `/api/recommendations` yêu cầu đăng nhập trên cả FastAPI và Workers. Tạo snapshot ở job đồng bộ, không fan-out hàng chục upstream request trong mỗi lần tải trang.
- “Mới ra mắt” dùng năm hiện tại/năm trước, không chỉ ngày cập nhật của phim cũ. Loại trailer-only, năm tương lai và phim vi mô quá ngắn khi có đủ metadata.
- “Phim nổi bật” là tuyển chọn biên tập từ bản ghi thật, có kiểm tra tên/TMDB để tránh reality show, LEGO/spin-off trùng tên. Không gọi đây là bảng xếp hạng popularity chính thức.
- Có nguồn thật cho One Piece live-action phần 2, Wednesday phần 2, Squid Game phần 3, Demon Slayer: Infinity Castle, Zootopia 2 và Avatar: Fire and Ash khi kiểm tra. Danh sách thực tế thay đổi theo upstream.
- Không có snapshot thì frontend dùng fallback năm gần đây; vẫn không lấy lịch sử mở local làm “Top 10 toàn hệ thống”. TMDB trending chính thức chỉ hiện khi có key/dữ liệu thật.
- Giữ layout Cinevo, modal, artwork HD và các điều khiển hiện có. [Desktop](screenshots/recommendations-desktop.png), [mobile viewport](screenshots/recommendations-mobile.png).

## Triển khai

1. Merge PR; deploy **cả `cinevo-sources` trước, rồi `cinevo`** vì helper và API có thay đổi. Không đổi DB/Hyperdrive hoặc bỏ guard query caching.
2. GitHub → Actions → **Catalog sync** → Run workflow trên `main` để cập nhật index và snapshot gợi ý ngay; lịch 6 giờ vẫn tiếp tục sau đó. Giữ secret `CINEVO_DATABASE_URL` và quyền DB hiện tại.
3. Chờ/check `/api/catalog-status` sau đăng nhập. Không xóa checkpoint để thúc import, không reset Supabase. Lượt quét full production chưa được chạy/xác minh trong lần sửa này.
4. Không có migration mới trong PR này. Free CPU/request/storage/Actions quota vẫn cần giám sát thực tế; không hạ PBKDF2 600.000 vòng.

## Bằng chứng và giới hạn kiểm thử

- Frontend: **105 tests**; backend: **110 tests**; Cloudflare: **18 tests**, sử dụng PostgreSQL tạm riêng. Build frontend, TypeScript và deploy dry-run của cả hai Workers thành công. Không deploy production từ máy bàn giao.
- Chromium desktop 1440px và viewport mobile 390px: trang chủ dùng metadata upstream thật; không tràn ngang trong phép đo desktop. Mobile emulation không phải Safari/iOS.
- Phát thật `ke-tao-mua`: clock tăng từ đầu tới **88,097977s**, pause và API đọc lại vị trí tương ứng; video duration sạch **2533,68s**, duration nguồn lưu **2535,68s**, không media error ở khoảng kiểm tra. Desktop vào/ra fullscreen hoạt động. Đây không phải bài thử liên tục 20–30 phút hay cam kết mọi nguồn.
- Unit test mô phỏng WebKit/metadata/recovery không thay được kiểm tra phần cứng. NguonC có link/metadata hợp lệ vẫn có thể bị host chặn.

## Checklist iPhone cần thực hiện

Ghi model máy, phiên bản iOS, Safari/Chrome, phim/server/tập và đường native/MSE từ diagnostics. **Không chia sẻ cookie, URL ký token hoặc DB secret.**

1. Phát cùng tập ít nhất **20–30 phút** ở fullscreen, đi qua khoảng từng bị đen (~10 phút).
2. Ra/vào fullscreen ít nhất 5 lần bằng thao tác tay; xoay màn hình; kiểm tra tiếng/hình, thời gian và việc bấm fullscreen lại.
3. Thử pause/resume, seek, next episode, chuyển server; kiểm tra không tự quay về điểm resume ban đầu.
4. Kiểm tra mốc nối quảng cáo sạch và resume sau reload; DB phải giữ clock nguồn.
5. Khi lỗi, lưu diagnostics đã giới hạn; thử “Làm mới nguồn”. Chỉ dùng “HLS gốc” khi tự chấp nhận không lọc quảng cáo. iOS có thể cần thao tác bấm lại để phát/fullscreen.
6. Thử vài phim NguonC cụ thể; tách lỗi route/thiếu tập/URL hết hạn/403. Không kết luận toàn nguồn đã phát được chỉ từ một mẫu.
