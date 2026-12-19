# Cinevo TV — Samsung BU8000 (2022, Tizen 6.5)

Bản thử trên TV cá nhân, không phải bản phát hành Samsung Apps. Gồm hai phần:

* `frontend/tv.html` và `frontend/src/tv/`: giao diện TV riêng, dùng chung phiên HttpOnly, dữ liệu và player với Cinevo trên cùng tên miền. Đăng nhập lần đầu trên TV. Không cần SQL hoặc thêm API key.
* `tv/widget/`: gói WGT khởi động, chuyển trang chính đến **https://cinevo.dangto1008.workers.dev/tv.html**. Không chứa mật khẩu, chứng chỉ riêng, phim hay bản giao diện offline. Cần Internet. Đổi domain thì sửa cả `config.xml`, `start.js`, build và ký lại. Nếu chỉ thay giao diện TV trên web, chỉ cần deploy lại `cinevo`.

## 1. Build giao diện và deploy

Merge PR TV vào `main` và chờ **Worker cinevo** build/deploy thành công theo cấu hình sẵn có. Thử URL trên bằng trình duyệt PC trước khi cài: phải xuất hiện giao diện Cinevo TV, không phải web thông thường. Cloudflare có thể chuyển `/tv.html` thành `/tv`. Không cần deploy riêng `cinevo-sources` cho thay đổi này. Nếu muốn xem thử trên Docker, sau khi build frontend mở http://localhost:5173/tv.html. File WGT không trỏ về localhost.

## 2. Tạo file trên Windows

Dùng terminal PowerShell trong thư mục gốc repo, với **Tizen Extension cho VS Code** đã cài và profile Samsung TV đang active trong Certificate Manager (distributor certificate có DUID của TV):

```powershell
.\tv\build.cmd
```

Script gọi `tz.exe pack` của extension và kiểm tra các thành phần, bao gồm `author-signature.xml` và `signature1.xml`. Kết quả `tv\build\Cinevo.wgt` chỉ dùng trên thiết bị được cấp phép. Không gửi file khóa, mật khẩu, profiles.xml hoặc WGT đã ký lên GitHub. Không dùng file ký bằng profile khác để cập nhật ứng dụng cũ.

## 3. Cài qua mạng nội bộ

Bật Developer Mode, nhập IP của PC vào TV, cùng mạng LAN. Mở Tizen Device Manager → kết nối IP TV cổng 26101 → **Permit to install applications**. Chỉ để một TV kết nối. Chạy:

```powershell
.\tv\build.cmd -Install
```

Lệnh này build lại rồi cài trực tiếp qua SDK. Trên TV vào Apps → mở Cinevo. Nếu cần phân biệt nhiều TV, thêm `-Serial` theo mã thiết bị từ `sdb devices`. Nếu không tìm thấy thiết bị, kiểm tra lại trạng thái Connected, IP của hai bên và kết nối lại sau khi TV ngủ. Nếu lỗi ký, kiểm tra profile Samsung, DUID và quyền cài ứng dụng. Không cần gỡ app khác hoặc reset TV.

## Remote

- ↑ ↓ ← → chuyển focus, OK chọn. Từ nút Xem ngay, nhấn ← vào menu. Chọn phim để xem chi tiết và tập; hàng Tiếp tục xem mở thẳng player.
- Ở nút phát: OK phát/dừng, ← → tua 10 giây, ↑ tới Server và tập, ↓ từ thanh trên quay lại nút phát. Return đóng bảng hoặc trở lại trang trước. Các nút Media riêng tùy firmware.
- Bản WGT 1.0.1 khai báo quyền truy cập bổ sung cho Binge và StreamC. Chạy lại `.\tv\build.cmd -Install` để cập nhật. Không mở điều hướng trang chính sang tên miền khác.
- Trên TV, khi Binge báo lỗi lúc bắt đầu hoặc không có tiến độ sau 15 giây, Cinevo thử nguồn phụ một lần nếu có. Không tự chuyển khi đã chọn lại server thủ công, khi đang ở phòng xem chung hoặc đang mở bảng chọn tập. Phim NguonC chỉ có iframe sẽ thử một lượt đối chiếu nguồn trực tiếp KKPhim bằng TMDB, loại phim, mùa/tập và bản tiếng tương ứng. Không có bản phù hợp thì dùng iframe cũ. Quá trình này không thay đổi ID lịch sử và không cần khóa TMDB.
- Nếu Server chính trống, chọn Server phụ. Không phải iframe bên thứ ba nào cũng hỗ trợ điều khiển bằng remote. Firmware có thể hạn chế việc điều hướng ra trang HTTPS hoặc bắt phím Return của ứng dụng hosted. Nếu WGT không mở được, thử URL TV trong Samsung Internet để phân biệt lỗi launcher và lỗi web.

Kiểm tra thực tế trên BU8000 vẫn cần: cài đặt, đăng nhập bằng bàn phím ảo, phát video, tua, chuyển tập, tắt/mở lại. Bản này không cam kết được duyệt lên Samsung Apps. Tham khảo [TV Device](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/tv-device.html), [Samsung certificates](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/creating-certificates.html), [Hosted apps](https://developer.samsung.com/smarttv/develop/faq/hosted-applications.html).
