# Xem chung trên Cinevo

## Triển khai Cloudflare

Build frontend rồi deploy Worker `cinevo` từ `cloudflare/` bằng quy trình hiện có (`npm run deploy` sau khi cài dependencies của frontend và Worker). Không chỉ upload thư mục `dist`. Cấu hình Wrangler thêm Durable Object `WatchRoom` với binding `ROOMS` và migration **Cloudflare** `rooms-v1` (`new_sqlite_classes`). Giữ migration này khi deploy tiếp. Nếu token build thiếu quyền tạo Durable Objects, điều chỉnh quyền deploy cho tài khoản Cloudflare sở hữu Worker. Kiểm tra WebSockets được bật nếu dùng tên miền tùy chỉnh. Không đặt rule cache hoặc redirect trên `/api/rooms`. Không cần sửa Supabase, không chạy SQL, không cần deploy lại `cinevo-sources`.

Sau deploy, kiểm tra **Workers & Pages → cinevo → Bindings → ROOMS**. Mở website HTTPS ở hai thiết bị khác mạng (ví dụ Wi-Fi và 4G), đăng nhập bằng hai tài khoản. Trên máy 1 mở phim có thanh điều khiển Cinevo → Xem chung → Tạo phòng → Sao chép liên kết mời. Trên máy 2 mở nguyên link có phần `#/watch/...`, đăng nhập nếu cần, bấm Tham gia phòng. Kiểm tra cả hai báo 2 người, phát/tạm dừng/tua/tốc độ, rồi Kết thúc phòng. Nếu trình duyệt chặn phát tự động, bấm Nhấn để phát cùng mọi người. Đừng đăng link phòng lên kênh công khai. Trong DevTools, `/api/rooms` qua WSS phải báo **101**; HTTP health 200 không chứng minh được WebSocket hoạt động. Không chia sẻ cookie hay header giao thức WebSocket.

## Phạm vi

- Mỗi phòng tối đa 12 kết nối, chỉ một phim/server/tập. Chuyển tập hoặc rời trình phát sẽ rời phòng, cần tạo link mới. Người nhận link đã đăng nhập có thể mời thêm người. Không có danh sách phòng công khai.
- Mỗi máy tự mở nguồn phát. Phòng chỉ truyền số người và trạng thái thời gian, tốc độ, phát/dừng. Không chuyển video, link media, mật khẩu hay lịch sử giữa các máy. Hỗ trợ video trực tiếp và Server chính dùng Binge (1×); iframe khác không hỗ trợ. Mạng chậm hoặc nguồn bị chặn vẫn có thể làm gián đoạn.
- Máy chủ kiểm tra phiên khi bắt tay và yêu cầu kết nối lại mỗi 120 giây; thu hồi phiên từ thiết bị khác có thể mất tối đa một chu kỳ. Đồng bộ theo sự kiện và mỗi 2 giây khi phát. Khách chọn Xem chung → Đồng bộ ngay để yêu cầu chủ phòng gửi lại trạng thái, tối đa một lần mỗi 1,5 giây. Khi quay lại tab, máy khách cũng tự yêu cầu đồng bộ; không ghi DB cho từng thao tác phòng. Tính giờ theo mốc nguồn trước lọc HLS. Đây là đồng bộ gần thời gian thực, không phải đồng bộ từng khung hình.
- Docker dùng FastAPI WebSocket với một process và Nginx proxy. Bản Internet dùng Durable Object hibernation, không phụ thuộc process Docker hay bộ nhớ riêng của từng Worker isolate. Không cần máy cá nhân chạy khi đã deploy Cloudflare. Theo dõi mức sử dụng Durable Objects, Workers và Hyperdrive trên dashboard.
