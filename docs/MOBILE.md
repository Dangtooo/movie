# Cinevo Mobile — APK và IPA trên GitHub Actions

Hai app mở `https://cinevo.dangto1008.workers.dev/#/trang-chu` qua Android WebView và iOS WKWebView. Đây không phải bản offline: điện thoại cần Internet, web và API Cloudflare phải đang chạy. Giao diện, phim và tài khoản dùng bản web **đã deploy**, không phải frontend của nhánh đang build. Thay đổi web thường không cần build lại app. App có kho cookie riêng, cần đăng nhập lần đầu. Không đưa secret DB hoặc cookie vào app.

## Tải bản build

1. Sau khi merge workflow vào `main`, mở [Actions → Cinevo Mobile](https://github.com/Dangtooo/movie/actions/workflows/mobile.yml). Cần quyền ghi repo để bấm **Run workflow**. Nếu chưa bật Actions, vào Settings → Actions → General trước.
2. Chọn **Run workflow** → nhánh `main` → `both`, `android` hoặc `ios` → **Run workflow**. Không cần nhập secret cho bản thử. PR thay đổi `mobile/**` hoặc chính workflow cũng build bản thử tự động, không dùng khóa phát hành.
3. Mở lần chạy vừa tạo. Khi job xanh, tải `Cinevo.apk` hoặc `Cinevo-unsigned.ipa` ở **Artifacts** cuối trang Summary. Đăng nhập GitHub để tải. Nếu trình duyệt tải gói ZIP bên ngoài thì giải nén một lần, không giải nén chính APK/IPA. Artifact hết hạn sau 14 ngày; chạy lại nếu cần.
4. Không cần build lại DB, Python Worker hoặc cài Android Studio/Xcode trên PC. Đây là file để tự cài, không phải quy trình đưa lên Play Store/App Store.

## Android 8 trở lên

- Cập nhật Android System WebView/Chrome. Mở APK trên điện thoại, cấp quyền cài ứng dụng không rõ nguồn gốc cho ứng dụng mở file nếu cần, sau đó tắt lại quyền này.
- Bản mặc định được ký bằng **khóa tạm khác nhau mỗi lần**. Android không cho nâng cấp nếu chữ ký khác. Khi đó gỡ bản cũ rồi cài lại (mất dữ liệu cục bộ và phiên đăng nhập trên máy, không xóa tài khoản). Nếu muốn cài đè, thiết lập khóa cố định từ lần đầu.

### Tùy chọn: khóa cố định để cập nhật Android

Chạy PowerShell trên máy cá nhân đã cài JDK và GitHub CLI, dùng thư mục **ngoài repo**. Bỏ qua bước tạo khóa nếu đã có khóa PKCS12 với alias `cinevo` và mật khẩu khóa trùng mật khẩu kho.

```powershell
$key = Join-Path $HOME 'cinevo-release.p12'
keytool -genkeypair -keystore $key -storetype PKCS12 -alias cinevo -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=Cinevo'
[Convert]::ToBase64String([IO.File]::ReadAllBytes($key)) | gh secret set ANDROID_KEYSTORE_BASE64 --repo Dangtooo/movie
gh secret set ANDROID_KEYSTORE_PASSWORD --repo Dangtooo/movie
```

Nhập mật khẩu khi công cụ hỏi. Sao lưu kho và mật khẩu riêng, không commit, không lưu dưới Variables, không gửi qua chat. Nếu dùng fork thì đổi `Dangtooo/movie` thành repo của bạn. Chỉ lần chạy **Run workflow trên main** mới dùng hai Actions secrets này. Nếu chỉ có một secret, bước ký sẽ lỗi. Đảm bảo không thấy cảnh báo `Temporary key` trong bước Sign and verify APK. Nếu đã cài bản tạm, cần gỡ bản tạm một lần trước khi chuyển sang bản ký cố định.

## iPhone/iPad iOS 16 trở lên

IPA được build cho thiết bị thật arm64, **chưa ký**. Mở trong Files sẽ không tự cài. Không cần đưa tài khoản Apple, chứng chỉ hoặc mật khẩu lên GitHub.

- **Windows/macOS:** tải [Sideloadly](https://sideloadly.io/) từ trang chính thức và cài thành phần kết nối thiết bị theo hướng dẫn của công cụ. Cắm cáp, mở khóa iPhone và chọn Tin cậy máy tính. Chọn đúng thiết bị, kéo `Cinevo-unsigned.ipa` vào Sideloadly, dùng Apple ID của bạn để ký trên máy và bấm Start.
- **Nếu đã có AltStore Classic:** My Apps → dấu **+** → chọn IPA, để AltStore ký và cài qua AltServer.
- Nếu iOS yêu cầu, bật **Cài đặt → Quyền riêng tư & Bảo mật → Chế độ nhà phát triển** và khởi động lại. Kiểm tra **Cài đặt → Cài đặt chung → VPN & Quản lý thiết bị** để tin cậy nhà phát triển của bạn. Apple ID miễn phí thường cần ký lại mỗi 7 ngày. Không có cơ chế cài IPA vĩnh viễn không ký trong workflow này.

## Kiểm tra trên máy thật

Đăng nhập, đóng/mở app, thử Server chính và phụ, phát/tạm dừng, xoay màn hình, toàn màn hình, chuyển tập và đồng bộ hai máy. Từng nhà cung cấp có thể không cho phát trong WebView. Cửa sổ bật lên bị tắt, không có cầu nối JS tới API native. Link mời ngoài app chưa có Universal Links/App Links, có thể mở trong trình duyệt hệ thống. Nếu đổi tên miền, cập nhật cả `mobile/android/src/main/java/com/dangtooo/cinevo/MainActivity.java` và `mobile/ios/Cinevo/App.swift`, rồi build lại.
