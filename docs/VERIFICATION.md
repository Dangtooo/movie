# Biên bản kiểm chứng

Kiểm tra trong môi trường Windows + Docker Desktop, PostgreSQL 16; trình duyệt nhúng Orca (Chromium). Đây là kết quả quan sát ở lần bàn giao, không bảo đảm nguồn bên ngoài sẽ luôn giống vậy.

## Tài liệu và hợp đồng KKPhim

- Đã đọc tài liệu tại https://www.kkphim.com/api-document. Địa chỉ không có www gặp lỗi TLS trong môi trường này; bản có www truy cập được.
- Trước khi viết schema đã gọi nguồn thật: danh sách mới, tìm `mai`, chi tiết `can-nha-khong-mai-che` (series), danh sách phim lẻ và chi tiết `7-dogs` (single).
- Phản hồi thật xác nhận movie và episodes ở cùng cấp; server_data có link_m3u8 và link_embed. Không thay response chạy thật bằng fixture.
- Khác biệt phát hiện khi thử trực tiếp: catalog hiện tại trả `data.items`, không chỉ mảng cấp cao như một số mẫu cũ. Client đã hỗ trợ **cả hai**, có regression test.
- Smoke script cuối cùng thành công với tất cả endpoint dùng trong ứng dụng:
  - Catalog: **26 thể loại, 36 quốc gia**.
  - Mới cập nhật: **24 items**, totalItems=30700, totalPages=1280 tại thời điểm gọi.
  - Tìm kiếm `mai` → đọc được chi tiết phim thật.
  - Phim lẻ `secrets`: 1 server, 1 tập.
  - Phim bộ `ke-tao-mua`: 1 server, 18 tập.
  - Hoạt hình `psyren`: 1 server, 7 tập.
  - TV Shows `tron-thoat-khoi-mat-that-mua-8`: 1 server, 12 tập.
  - Duyệt thể loại, quốc gia, năm 2024 và tìm `mai` lọc Việt Nam đều thành công. Tìm + quốc gia trả 6 phim; không lọc cục bộ từ 24 phim trang trước.

## Build, database và test tự động

| Kiểm tra | Kết quả |
| --- | --- |
| Cài Python dependencies trong venv và Docker image | Đạt |
| npm install / lockfile, npm ci trong Docker | Đạt |
| npm run build trên host và Docker | Đạt |
| npm audit | **0 vulnerabilities** |
| Backend pytest với SQLite test tách biệt | **25 passed** |
| Backend pytest với PostgreSQL thật | **25 passed**, schema test ngẫu nhiên, migration thật |
| Frontend Vitest / Testing Library | **13 passed** |
| docker compose up --build -d | Cả 3 service healthy |
| alembic current | **0001 (head)** |
| alembic check | **No new upgrade operations detected** |

Backend test bao phủ hai shape danh sách, totalPages suy ra, ảnh tương đối / tuyệt đối / lỗi, catalog hai shape, thiếu tập / metadata, mô tả an toàn, hai server có cùng slug tập, URL nguồn không an toàn, timeout / 404 / 503 / không kết quả, endpoint và tham số đúng, cache danh mục, unique constraints / foreign keys / index, yêu thích idempotent, upsert tiến độ, iframe không ghi đè thời gian đo, hoàn thành tập, dữ liệu của hai khách tách biệt và chặn write khác origin.

Frontend test bao phủ URL server+tập, tìm mục resume đúng server, tập bị xóa / đã hoàn thành / không có nguồn, đổi server giữ tập, phục hồi sau metadata, pause / lưu khoảng 15 giây, hủy HLS và listener, fallback native → hls.js / nguồn nhúng, không lưu thời gian iframe giả, bỏ qua phản hồi tìm kiếm cũ, timeout kết nối và một handshake cho các request cá nhân song song.

Có hai cảnh báo không làm fail build/test:

- Player dùng hls.js đầy đủ, lazy-load riêng (~583kB minified); Vite cảnh báo chunk >500kB. Main bundle ~288kB minified.
- Starlette TestClient có DeprecationWarning với alias BlockingPortal của phiên bản AnyIO hiện tại. Test vẫn chạy thành công.

## Luồng trình duyệt thật

1. Trang chủ → gõ **mai** ở thanh tìm kiếm → kết quả từ API → mở **Căn Nhà Không Mái Che**.
2. Bấm Yêu thích: nút đổi thành “Đã yêu thích”; thư viện backend xác nhận favorite=true.
3. Chọn **Tập 03**, server Vietsub. URL:
   `/xem/can-nha-khong-mai-che?server=31d280a329bf7f5f&tap=tap-03`.
4. Bấm phát video thật từ CDN nguồn. Quan sát currentTime tăng **0.18 → 11.436086 giây**, paused=false, readyState=4, duration=2908.58 giây. Không dùng clock / video test giả cho bước xác nhận này.
5. Tạm dừng tại **19.758386 giây**, tải lại trang: khôi phục đúng URL, tập và **19.758386 giây** sau metadata.
6. Về trang chủ: chỉ có một card phim trong “Xem tiếp”, liên kết về đúng server và tập 03. Mở card: player khôi phục **19.758386 giây**.
7. Chuyển sang Nguồn nhúng: video cũ biến mất, có iframe đúng URL nguồn, UI ghi “Chỉ lưu tập đã mở, không lưu thời gian”. Đọc DB sau đó vẫn giữ thời gian HLS đã đo, không ghi thời gian giả.
8. Restart backend: thư viện vẫn giữ favorite và tiến độ. Vào trang Yêu thích → thấy phim → bấm Bỏ yêu thích → API trả danh sách trống.
9. Mở tìm kiếm ở page=2, đổi quốc gia thành Việt Nam: URL mất page, về trang 1; API trả 6 kết quả. Truy vấn không tồn tại có trạng thái không có kết quả riêng.
10. Dừng **chỉ backend của dự án này** để kiểm tra mất kết nối: giao diện báo lỗi và có Thử lại. Khởi động lại backend, bấm Thử lại: tải lại được. Cấu hình Nginx connect timeout=3s và frontend timeout=25s, không để spinner vô hạn.
11. Viewport desktop và **390×844 mobile**: kiểm tra player đứng trước tập, các nút tập chạm được, bộ lọc chia hai cột, menu thể loại cuộn ngang. Đo scrollWidth không lớn hơn innerWidth ở trang chủ, khám phá và trang xem.

### Lỗi player phát hiện và sửa trong kiểm tra thật

Chromium báo canPlayType HLS là “maybe” nhưng đường native từ chối rendition MPEG-TS (MediaError code 4). Client ban đầu không chuyển sang hls.js. Đã bổ sung fallback **native thất bại → thử hls.js → nếu lỗi thì cho chọn iframe / server / tập**. Sau bản sửa, cùng video thật đã chạy và khôi phục tiến độ như các bước trên. Có regression test cho trường hợp trình duyệt báo khả năng hỗ trợ không chính xác.

Fatal HLS, thiếu nguồn, hai server trùng slug và cleanup được kiểm chứng bằng fixture / mock trong test tự động; không có cơ chế bảo đảm mọi CDN bên ngoài đều hoạt động.

## Giới hạn chưa xác minh

- Chưa thử Safari / iOS / Android trên thiết bị vật lý; kiểm tra mobile là responsive viewport Chromium.
- Không thể quan sát chính xác thời gian phát / lỗi bên trong iframe khác origin. Chỉ xác minh iframe được chọn đúng, video cũ được hủy và không ghi thời gian giả; không khẳng định player nhúng hỗ trợ resume.
- Không thử hết toàn bộ phim / CDN / vùng địa lý; nguồn có thể xóa tập, chặn mạng, thay đổi URL hoặc yêu cầu quyền phát.
- Chưa thực hiện load test hay triển khai public HTTPS. Rate limiting, backup và monitoring là công việc triển khai, không có trang quản trị / đăng nhập trong phạm vi này.

## Môi trường local đang chạy

- Website: http://localhost:5173
- Swagger trên máy bàn giao: http://localhost:8001/docs (cổng 8000 thuộc dự án khác, không đụng tới).
- Database dự án: 127.0.0.1:55432. Volume bền vững của riêng Compose này.
- File mẫu dùng BACKEND_PORT=8000; override 8001 chỉ nằm trong .env local, không commit bí mật.
