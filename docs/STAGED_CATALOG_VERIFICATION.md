# Kiểm chứng staged ingest

## Luồng hiện tại: chỉ metadata provider

Theo yêu cầu mới, TMDB canonical/enrichment/discovery đã rút khỏi đường chạy mặc định. Hai collector chạy song song, sau đó SQL dedup (KK ưu tiên NC, có chống trùng NC-only) và publish metadata provider; phim thiếu TMDB ID vẫn được giữ. Ảnh/mô tả không lấy từ cache TMDB. Migrations/cache cũ không bị xóa để bảo toàn DB; bootstrap TMDB đã dừng và bị vô hiệu hóa.

Các mục TMDB phía dưới là **biên bản lịch sử**, không mô tả logic hiện tại. README là hướng dẫn operator hiện hành.

Kiểm chứng provider-only: **147 passed, 1 skipped** trên SQLite và PostgreSQL 16; **20 Workers**, **105 frontend** passed, TypeScript và hai deploy dry-run passed. Stress riêng: **46.000 staging rows → 23.000 provider cards**, container 512MiB, peak Python **113.940 KiB (~111MiB)**. Test mới chứng minh collect song song, không gọi TMDB dù còn key, không loại phim thiếu ID, không overlay cache TMDB và NC-only dedup ổn định.

Đã backup local trước khi đổi read model vào `backups/cinevo-before-provider-20261212-060304.dump`. Local mode `sources` hiển thị **46.080 phim (30.697 KK + 15.383 NC)** từ dữ liệu đã lưu; collector hai nguồn đang backfill/làm mới, không đại diện đã đọc xong mọi trang live. Web/API/DB đều healthy sau restart frontend để refresh upstream DNS. Không thay đổi Supabase hay dữ liệu người dùng.

Branch: `feat/staged-ingest-dedup`. Lượt kiểm thử ban đầu không sửa frontend/main, không deploy cloud hoặc migrate DB local chính/Supabase. Xem phần chạy local tiếp theo ở cuối.

## Kết quả

- Backend **141 passed, 1 skipped** trên SQLite trong container 512MiB.
- Backend **141 passed, 1 skipped** trên PostgreSQL **16**, schema test riêng trong PostgreSQL test chuyên dụng.
- Stress opt-in chạy riêng: **1 passed**, **46.000 source rows → 23.000 canonical cards**; container Python giới hạn **512MiB**, peak RSS **114.116 KiB (~111MiB)**. Số này không tính RAM PostgreSQL và không phải đo toàn bộ dữ liệu thật của người dùng.
- Frontend **105 tests passed** và production build passed. Không thay file frontend so với commit trước tính năng.
- Cloudflare **20 tests passed** với database tạm riêng: gồm canonical metadata overlay giữ nguyên server/tập/ID, status staging và không gọi SOURCES trong cooldown. TypeScript check passed.
- Hai Worker deploy dry-run passed; **không phải triển khai cloud / xác minh CPU Free thực tế**.
- Fixture 100 trang: backfill **100 + 1 request vá đầu**, delta không đổi **1 request**. Runtime kiểm tra modified giảm dần, cursor/page atomic, cooldown bền sau restart. Không suy ra mọi lượt live chỉ 1–3 request.
- Migration test upgrade/downgrade 0006 ↔ 0008 giữ accounts/favorites; RLS của staging được kiểm tra trên PostgreSQL. Các test library/progress/session cũ vẫn xanh.

## Quyết định

- 0006 RLS cũ không sửa; 0007 thêm staging, 0008 thêm cache/tham chiếu TMDB. Không lưu episode inventory/URL phát phim vào staging/index.
- Offline dedup là SQL, theo type/ID/season và compatible(); title aliases dùng bảng phụ có index. Phim điện ảnh Part I/II không trở thành mùa TV.
- Phạm vi canonical là phim đã thu thập từ hai nguồn, không phải toàn bộ TMDB. Một movie / một mùa TV; KK ưu tiên NC, alias/public ID cũ giữ nguyên.
- Không chuyển kho legacy sang 500 kết quả đầu tiên. Phải hết pending, có đủ staging/seed snapshot, rồi operator xác nhận `publish --activate-tmdb`; preview có tổng cũ/dự kiến. Ca chưa chắc chắn giữ riêng, không đoán ID.
- Sau activation, delta upsert trong active generation, không quét lại hàng nghìn trang mỗi 6 giờ. Full hiếm mặc định 30 ngày; lỗi/order không chắc/drift tổng nguồn không được dùng để ẩn phim.
- Backup/dung lượng vẫn cần kiểm tra trước khi chạy trên DB thật; staging + cache + index/WAL có thể vượt Supabase Free. Không giảm PBKDF2 hoặc bỏ query-cache guard để ép miễn phí.

## Chưa xác minh / blocker

- Live TMDB metadata smoke trả **401** với key local lúc kiểm tra. Không ghi key vào log/chat. Kiểm tra lại API key v3 bằng `python -m scripts.check_tmdb`; chưa đối chiếu thật toàn kho hoặc kích hoạt read model TMDB trên DB thật.
- Chưa xác minh trọn contract sort live KKPhim/NguonC; fixtures kiểm tra tham số adapter, và ingest tự kiểm tra timestamps trong/trên ranh giới trang. Timestamp không timezone được hiểu UTC; cần đối chiếu nếu upstream dùng quy ước khác. API phân trang không phải snapshot bất biến; giữ dữ liệu/alias khi không chắc.
- Không gọi thử quét thật NguonC đang bị chặn. 403/429 là cooldown, không bypass bằng IP/proxy/cookie.
- Metadata có nguồn không chứng minh video phát được. Stream/server vẫn do upstream cung cấp khi mở, không proxy/tải video.
- Cần attribution/tuân thủ điều khoản TMDB khi public. Không tuyên bố TMDB chứng thực sản phẩm.

## Chạy local tiếp theo

- Xác định credential local là Read Access Token. Đã thêm `Authorization: Bearer` cho token, giữ query auth cho API key v3; `/configuration` xác thực **thành công**. Token không được gửi sang KKPhim/NguonC hoặc ghi vào log.
- 32 test targeted cho TMDB/discovery/source adapters passed, gồm test Bearer header không có token trong query URL và không truyền header sang provider.
- Đã backup DB local vào `backups/cinevo-before-staged-20261211-194442.dump`, nâng local lên 0008 và chạy website ở `http://localhost:5173`, API 8001, DB host 15432. Không đụng Supabase.
- Container `movie-tmdb-bootstrap` dùng metadata catalog local có sẵn để seed staging rồi resolve TMDB, giới hạn 512MiB. Không quét lại provider đang bị chặn; chưa tự activate catalog mới khi còn pending/chưa review.

Lệnh operator, biến môi trường và cách chạy test Docker riêng nằm trong README, mục **Ingest / dedup / danh mục TMDB mới**.
