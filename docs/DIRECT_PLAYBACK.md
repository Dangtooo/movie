# Cinevo: thông tin trong DB, phát trực tiếp từ trình duyệt

## Deploy Cloudflare

1. Merge PR vào `main`. Build lại **`cinevo`** với frontend mới (cấu hình Cloudflare Builds hiện tại). Nếu không tự build, vào Workers & Pages → `cinevo` → Builds → Retry build cho đúng commit mới, hoặc deploy bằng cấu hình hiện hành. `cinevo-sources` không đổi, vẫn cần binding cho các API cũ và xác thực tiến độ. Không bật Hyperdrive query cache. Không thêm secret, migration hoặc import lại 46.112 phim.
2. Sau khi deploy, tải lại các tab Cinevo. Mở phim: chỉ thấy `/api/movies/{public_slug}/info` và các API danh mục, không gọi API tập. Ảnh là URL từ DB và trình duyệt vẫn tải file ảnh trực tiếp. Popup thiếu mô tả vẫn có thể bấm Xem phim.
3. Để bổ sung sớm: GitHub → Actions → **Cinevo catalog refresh** → Run workflow → `main` → đánh dấu **Only enrich missing or changed movie information** (`metadata_only`) → `info_limit` = `25` để thử. Tùy chọn này chạy kiểm tra Alembic như trước nhưng **không quét danh mục**. Không chạy song song import. Đợt định kỳ sau bước đồng bộ thành công tự xử lý tối đa 100 phim mỗi nguồn, theo lịch 6 giờ. Mỗi lần thủ công giới hạn 1–1000 mỗi nguồn, không phải số phim chắc chắn có đủ dữ liệu. Thời gian hoàn thành phụ thuộc tốc độ và quyền truy cập của nguồn.
4. Log `limit` = đạt giới hạn đợt, `caught-up` = không có bản ghi đủ điều kiện ngay lúc đó, `capacity` = chạm ngưỡng bảo vệ, `cooldown`/`upstream-429`/`upstream-403` = dừng nguồn đó và tôn trọng thời gian chờ. Không chạy lặp nếu bị chặn. Đợt này dùng chung trạng thái nguồn với collector, không xóa hay đánh dấu hoàn tất checkpoint quét danh sách.

## Kiến trúc

- API `/info` yêu cầu đăng nhập, đọc catalog đang hoạt động kể cả alias ẩn. Trả thẻ, thông tin bổ sung nếu có và định tuyến `provider`, `sourceSlug`. Không trả kho tập, link phát, khóa Supabase hay dữ liệu tài khoản. Không lấy tên miền từ DB. Không thay đổi ID công khai NguonC.
- Dùng bảng riêng tư hiện có `catalog_cache` với namespace `movie-info-v1` và khóa `(provider, source_slug)`. Chỉ lưu mô tả, diễn viên, đạo diễn, trạng thái, tổng số tập và các trường thẻ còn thiếu; các phim hero KK có thể có 2 ảnh nền chất lượng cao. Không lấy dữ liệu người dùng gửi lên làm metadata chung. Lưu từng phim, ưu tiên hero, phim còn thiếu hoặc cập nhật; không lưu video, URL tập hoặc danh sách server. Ngưỡng 440 MiB toàn DB cho enrichment cloud chỉ là phanh phòng ngừa, không phải cam kết quota; tác vụ đồng bộ danh mục và bảng khác vẫn có thể tăng dung lượng.
- Chỉ trang Watch gọi thẳng API chi tiết HTTPS của KKPhim/NguonC, bỏ cookie và thông tin tài khoản, không gửi referrer. Nhà cung cấp có thể thấy IP của người xem và phim được yêu cầu. Cần CORS, HTTPS hoặc localhost (Web Crypto). Không dùng proxy khi bị chặn. Nếu 429 có `Retry-After` đọc được và <=60 giây thì tự thử lại tối đa một lần khi còn ở trang đó. Nếu CORS không cho đọc header, chờ 60 giây rồi cho thử thủ công. Không hứa hết lỗi 429 hay iframe luôn phát được.
- Giữ SHA-256 ID server tương thích 2 adapter Python, giữ xử lý HLS, sandbox, lịch sử, phiên và yêu thích. Lấy playlist phát không chờ Worker hỏi nguồn. Khi ghi tiến độ cho tập chưa được xác thực của tài khoản, server có thể gọi nguồn độc lập để kiểm tra server/tập và lưu metadata nếu thiếu. Nếu lỗi, giữ tiến độ ở thiết bị; lỗi lưu không chặn phát. Ghi tiếp cùng tài khoản/phim/server/tập dùng hàng đã xác thực. API chi tiết cũ vẫn tương thích.

## Kiểm tra chỉ đọc trong Supabase SQL Editor

```sql
select e.provider, count(*) as visible,
       count(*) filter(where i.payload->>'ready'='true') as enriched,
       count(*) filter(where length(i.payload->>'content')>0) as with_description
from catalog_entries e join catalog_state s on s.key='active' and s.generation=e.generation
left join catalog_cache i on i.generation='movie-info-v1'
    and i.provider=e.provider and i.cache_key=e.source_slug
where e.included group by e.provider;
select pg_size_pretty(pg_database_size(current_database()));
```

Docker: `docker compose exec backend python -u -m scripts.enrich_info --limit 25`. Compose local đặt `MOVIE_INFO_MAX_MIB=1024` mặc định cho cả CLI và lần lưu thông tin khi xem. Có thể chọn `--max-mib` phù hợp dung lượng máy; GitHub Actions và Worker vẫn giữ ngưỡng 440 MiB. Actions không ghi vào Docker. Kiểm thử Docker thực tế: mở Phi Vụ Động Trời 2 có mô tả từ DB và không gọi API nguồn, bấm Xem nhận HTTP 200 từ KK và video tiến qua giây 13; Kẻ Chủ Mưu có HTTP 200 từ NguonC và iframe, chưa xác minh phát trong iframe. Không phải kiểm thử sau deploy production.
