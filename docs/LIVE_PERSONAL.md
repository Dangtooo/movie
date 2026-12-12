# Cinevo Live — cơ sở dữ liệu cá nhân riêng

Bản này thay thế quy trình catalog và DIRECT_PLAYBACK.md khi `PERSONAL_ONLY=true`. Không chạy Alembic, transfer_catalog, sync_edge hay enrich_info trên DB mới. Không dùng chung DB với bản cũ.

## Docker

`docker compose up -d --build --wait` tạo project `cinevo-lite` và volume `personal_data` riêng. Nếu project cũ chiếm cổng, dừng đúng project cũ trước; không xóa volume. Kiểm tra `docker compose ls`, `docker volume ls`. Không trỏ `DATABASE_URL` sang production. Khi chạy Python ngoài Compose, đặt `PERSONAL_ONLY=true`, chọn PostgreSQL mới và chạy `python -m scripts.init_personal` từ backend trước khi chạy uvicorn.

## Chuyển cloud có kiểm soát

1. Giữ nguyên Supabase cũ, Hyperdrive cũ và phiên bản Worker cũ. Không merge nếu chưa quyết định dùng tài khoản mới hay chuyển dữ liệu cá nhân cũ. Bản này chưa sao chép người dùng. Workflow catalog bị gỡ khi merge vào nhánh mặc định; job cũ đang chạy không tự dừng. Không chuyển secret workflow cũ sang DB mới.
2. Tạo project Supabase riêng. Chạy toàn bộ `backend/personal.sql` trong SQL Editor trên **project mới** với vai trò chủ bảng. Không cấp khóa hay quyền SQL cho trình duyệt. Kiểm tra `select relname, relrowsecurity from pg_class where relnamespace='public'::regnamespace and relkind='r';` — năm bảng ứng dụng, RLS bật. Bảng `cinevo_personal` lưu snapshot ngắn do người dùng cung cấp, chỉ cho chính hồ sơ đó. Không coi đây là metadata chính thức. Mỗi hồ sơ: tối đa 150 đã lưu, 150 thích, 40 phim xem gần nhất (mỗi phim một tập gần nhất). Loại settings dự phòng, chưa đồng bộ tùy chọn player.
3. Tạo Hyperdrive mới tới Supabase mới, tắt query caching. Thay ID placeholder toàn số 0 của binding `DB` trong `cloudflare/wrangler.jsonc` bằng ID mới. Không điền URI/mật khẩu vào repo. Guard triển khai chặn placeholder và cache bật.
4. Build và triển khai `cinevo-sources` **trước** để hỗ trợ `personal_input`. Binding riêng này xác thực tài khoản và snapshot, không gọi nguồn phim cho các thao tác đó. Sau đó rebuild frontend và triển khai `cinevo` theo lệnh build trong `docs/DEPLOY_CLOUDFLARE.md`, bỏ qua toàn bộ hướng dẫn migration/catalog cũ. Kiểm tra đăng ký, đăng nhập, thêm/xóa yêu thích, tiếp tục xem trên hai tài khoản và đăng xuất. Nếu phải quay lại, khôi phục phiên bản Worker + frontend + binding DB cũ; không restore đè DB.

## Đánh đổi

Trình duyệt tải từng trang từ KKPhim và NguonC, gộp ưu tiên KK, không có tổng số phim duy nhất toàn kho. Kết quả có thể lặp giữa các trang. Bộ lọc kết hợp chỉ gửi tới KK; thứ tự năm của danh sách gộp áp dụng trên trang. Dữ liệu trang được cache trong RAM tối đa 80 phản hồi/5 phút. Chi tiết và tập dùng chung một lần tải khi mở thông tin hoặc xem, cache RAM riêng theo phiên. Không lưu link phát vào DB. Nhà cung cấp nhìn thấy IP người xem; lỗi CORS, chặn iframe, giới hạn yêu cầu vẫn có thể xảy ra. Link NC mới có `?nc=slug-nguon` vì ID hash không thể giải ngược; link cũ chỉ có hash có thể cần tìm lại phim. Không còn phục vụ API catalog cũ trong chế độ cá nhân.
