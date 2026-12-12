# Bù phim từ Docker vào Supabase đang dùng

Đây là thao tác **một lần từ máy có kho Docker**, không phải chạy lại Actions. GitHub chỉ cấp secret cho job; không thể đọc ngược URI bằng `gh secret list`. Không tải dump lên repo công khai và không gửi thông tin kết nối qua chat.

## Chạy trên máy Windows hiện tại

1. Giữ `movie-db-1` chạy ở `127.0.0.1:15432`. Chọn đúng dự án Supabase mà Hyperdrive đang dùng. Kiểm tra dung lượng Database và đảm bảo không có job catalog đang chạy. Cần chỗ cho cả staging, chỉ mục, catalog và các phiên bản hàng tạm khi cập nhật; không suy ra dung lượng trống chỉ từ số phim.
2. Mở `import-catalog.cmd` ở thư mục gốc dự án. File dùng `.venv` hiện có. Trong Supabase **Connect → Session pooler → URI**, dùng user `postgres.PROJECT_REF`, port `5432`, database `postgres`, mật khẩu đã URL-encode. Dán URI **vào ô nhập ẩn của chương trình**, Enter. Không nhập URI trong dòng lệnh, file `.env` hay chat. TLS được bật. Không dùng transaction pooler 6543.
3. Chương trình đọc Docker và Supabase, hiện số lượng mỗi nguồn, 5 ký tự cuối của project ref và số khóa thiếu. Nếu sai dự án, dung lượng không đủ hoặc chưa muốn ghi, nhấn Enter để thoát. Đây là số bản ghi **trước lọc trùng**, không phải số phim chắc chắn sẽ tăng.
4. Gõ `IMPORT` để sao lưu metadata đích vào `backups/supabase-catalog-*.csv.gz` (CSV chứa loại bản ghi và JSON, **không** phải file `pg_restore`), bù thiếu và xuất bản. Không đóng cửa sổ. Chỉ coi là hoàn thành khi thấy **Đã commit và đọc lại**. Đối chiếu `/api/catalog-status` sau khi đăng nhập. Mở một phim NguonC và kiểm tra tìm kiếm, yêu thích, lịch sử. Không cần deploy Worker để thấy dữ liệu.

Chỉ kiểm tra không ghi, từ PowerShell ở thư mục gốc:

```powershell
cd backend
..\.venv\Scripts\python.exe -X utf8 -m scripts.transfer_catalog --local-port 15432
```

## Đã thử trên PostgreSQL 16 riêng (không phải Supabase)

- Ngày 12/12/2026, API cloud báo 31.207 phim (30.703 KK + 504 NC); `complete=false`. Nguồn NC mới có 3.575 dòng staging, `next_page=359`. Docker có 46.112 phim hiển thị.
- Dựng DB thiếu dữ liệu từ một phần metadata Docker: 31.423 phim (30.716 KK + 707 NC). Bù 32.483 dòng NC gốc, sau lọc trùng được 46.112 phim (30.716 KK + 15.396 NC). Kiểm tra lại thiếu 0 khóa. Lọc trùng và publish thêm lần nữa vẫn 46.112. Checksum theo nguồn, slug gốc, ID công khai và trạng thái hiển thị trùng Docker trên 64.599 dòng kể cả alias.
- DB thử tăng từ 117 lên 345 MiB. Đây không phải dự báo dung lượng Supabase: còn phụ thuộc dữ liệu cũ, các generation, chỉ mục và dung lượng tạm. Chưa ghi vào DB thật trong lần thử này.

## Nếu bản cũ báo QueryCanceled trước “Backup metadata”

Bản cũ dùng một câu COPY lớn cho cả kho, nên nếu bị ngắt có thể để lại file .csv.gz không đủ dữ liệu. Không dùng file dở đó để khôi phục. Bản mới đọc từng lô 300 dòng bằng cursor, so sánh số dòng mỗi bảng và chỉ đổi tên .partial khi hoàn tất. Không tăng hay tắt statement_timeout của Supabase. Nếu bị ngắt, xem dòng tiến độ cuối, không gửi chuỗi kết nối.

Bản mới lọc trùng trong bảng tạm của kết nối Docker riêng rồi chỉ gửi phần thiếu và cập nhật phân loại thay đổi. Không thay đổi catalog thật trên Docker. Test PostgreSQL 16 đặt statement_timeout=5s với 34.278 dòng staging ban đầu, bù 13 KK và 30.308 NC: 46.112 phim hiển thị, kiểm tra lại thiếu 0, dung lượng DB thử 175 → 252 MiB. Đây là mô phỏng cùng số lượng, không phải bản sao production hay cam kết về quota. Test hủy giữa source_items xác nhận không xuất file hoàn chỉnh, không ghi phim và chạy lại thành công.

## Phạm vi và kiểm tra

- Nguồn là `source_items` đang hiện diện, gồm cả alias. Chỉ lấy các trường `MovieCard` theo `(provider, slug)` gốc. Không đọc tài khoản hay chép kho video, tập, mật khẩu, token, phiên, lịch sử, yêu thích, checkpoint hay cooldown.
- Bản ghi đã có ở đích thắng, kể cả bản ghi đã đánh dấu vắng. Tính lại trạng thái trùng theo hai nguồn tại đích, giữ generation và URL hiện hữu. Chỉ chạy với catalog `sources` đã hoạt động. Không đánh dấu hoàn thành quét nguồn. Lần thu thập tiếp tục từ checkpoint cũ.
- Ghi dưới khóa transaction chung với Actions. Nếu lỗi trước commit, PostgreSQL hủy toàn bộ giao dịch. Không giảm tổng hiển thị, không cho phép xung đột public ID. Nếu mất kết nối lúc commit, chạy lại chế độ chỉ đọc để xác định kết quả, không tự reset DB. Backup chỉ chứa bảng catalog bị ảnh hưởng, không thay thế backup đầy đủ của dự án.
- Tổng trên cloud có thể khác Docker: phim chỉ có ở cloud vẫn được giữ; dữ liệu hoặc phân loại khác nhau có thể thay đổi số bản trùng. Bù metadata không đảm bảo máy chủ phát phim hoạt động.
