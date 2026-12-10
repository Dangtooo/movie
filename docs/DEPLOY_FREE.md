# Deploy toàn bộ Cinevo miễn phí — VM + Docker + HTTPS

## Chọn đúng phương án

Dự án có React/Vite, FastAPI, PostgreSQL và worker đồng bộ kho phim. Phương án ít sửa và phù hợp dữ liệu lâu dài nhất là **một VM Oracle Cloud Always Free**, chạy `compose.production.yaml`. Domain miễn phí có thể dùng DuckDNS; Caddy tự cấp/gia hạn HTTPS. Không bắt buộc mua domain hoặc dùng TMDB key.

**Điều kiện và giới hạn:** Oracle yêu cầu thẻ được chấp nhận để xác minh (có thể tạm giữ một khoản xác minh); không bảo đảm đăng ký được hoặc luôn có VM trống. Chỉ chọn tài nguyên được Console xác nhận Always Free, đúng home region và trong hạn mức. Không chọn tài nguyên trả phí khi gặp hết capacity. Không có lời hứa free vĩnh viễn/uptime production: VM idle có thể bị thu hồi, chính sách có thể thay đổi. Budget alert chỉ cảnh báo, không tự chặn chi phí.

Tài liệu Oracle được kiểm tra ngày 10/12/2026 ghi A1 miễn phí **1.500 OCPU-hour + 9.000 GB-hour/tháng**, tương đương **2 OCPU / 12 GB RAM**; block volume tổng **200 GB**. Đừng làm theo tutorial cũ mặc định 4 OCPU/24 GB nếu Console không xác nhận miễn phí. Một VM Ubuntu ARM 2 OCPU/12 GB, boot volume 50 GB là đủ cho bản này, nếu còn hạn mức và được Console xác nhận eligible.

DB local lúc kiểm tra khoảng **305 MB**, chưa gồm tăng trưởng tương lai. Video không lưu trên VM; browser tải trực tiếp từ CDN. Render Free có sleep sau 15 phút không traffic, Postgres Free của Render hết hạn sau 30 ngày. Render + Neon vẫn là lựa chọn demo không thẻ trong hạn mức, nhưng cần cấu hình lại cùng-origin và cân đối worker/storage; không phải chỉ upload frontend rồi coi là deploy cả dự án.

## 1. Đưa code lên GitHub

Thao tác ở máy Windows, trong thư mục dự án:

```sh
git status --short
git check-ignore .env .env.production
# Xem kỹ danh sách staged, không đưa mật khẩu/dump/private key lên repo.
git add .
git diff --cached --stat
git commit -m "Prepare Cinevo deployment"
# Tạo repo GitHub trống rồi thêm URL thật của bạn:
git remote add origin https://github.com/YOUR_USER/YOUR_REPO.git
git push -u origin HEAD
```

Nếu đã có origin thì không chạy lại `remote add`; kiểm tra `git remote -v`. Nếu Git chưa có tên/email, cấu hình Git trước khi commit. Hiện phần lớn project còn untracked, nên phải đưa đầy đủ `backend/`, `frontend/`, file Compose và `deploy/` lên repo, không chỉ README.

`.env` và `.env.production` đã được ignore. Đừng commit file chứa secret bằng `git add -f`. Repo private thì trên VM dùng SSH deploy key/read-only GitHub access; không đặt access token trong URL clone hoặc file cấu hình.

## 2. Tạo VM và mở mạng

Trong Oracle Cloud Console:

1. Chọn đúng home region, tạo Compute Instance Ubuntu 24.04 ARM trên A1 Flex eligible trong hạn mức miễn phí đang hiển thị.
2. Lưu private SSH key trên máy cá nhân; không gửi/commit key. Gán public IPv4, public subnet có route ra Internet Gateway.
3. Trong NSG/Security List, cho phép TCP **22** từ IP của bạn, TCP **80/443** từ Internet. Không mở 5432, 55432, 8000, 8001, 5173 hoặc Caddy admin 2019.
4. Kiểm tra firewall trong Ubuntu cũng cho phép SSH/80/443. Nếu bật UFW mới, phải allow SSH trước để tránh tự khóa kết nối; không xóa/flush toàn bộ iptables của image Oracle.

SSH từ PowerShell hoặc terminal cá nhân:

```sh
ssh -i "C:\path\to\your-key.key" ubuntu@PUBLIC_IP
```

**Các lệnh bên dưới chạy trong SSH Ubuntu, không phải trên Windows.**

## 3. Cài Docker và Compose

Theo repository Docker chính thức cho Ubuntu:

```sh
sudo apt-get update
sudo apt-get install -y ca-certificates curl git nano
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo docker compose version
```

Các image Postgres/Python/Node/Nginx/Caddy dùng ở đây hỗ trợ ARM64. Chưa trực tiếp provision/test một VM OCI ARM trong phiên bàn giao; nếu build gặp lỗi, xem log thay vì tự đổi sang shape trả phí.

## 4. Tạo tên miền miễn phí

Vào https://www.duckdns.org/, đăng nhập và tạo một subdomain **của bạn**, ví dụ một tên chưa ai dùng. Trỏ IPv4 về public IP VM rồi lưu.

- Không dùng nguyên domain ví dụ của người khác.
- Kiểm tra DNS đã trả đúng IP. Nếu chưa cấu hình IPv6, đừng để bản ghi AAAA sai.
- Nếu public IP VM đổi sau này, cập nhật DuckDNS. Không cần DuckDNS API token trên server nếu cập nhật IP thủ công.
- Chờ DNS trước khi khởi động Caddy, tránh lặp xin certificate khi domain chưa đúng.

## 5. Clone và cấu hình production

```sh
git clone https://github.com/YOUR_USER/YOUR_REPO.git cinevo
cd cinevo
cp .env.production.example .env.production
chmod 600 .env.production
openssl rand -hex 32
nano .env.production
```

Trong nano thay:

```dotenv
SITE_ADDRESS=SUBDOMAIN_CUA_BAN.duckdns.org
POSTGRES_PASSWORD=CHUOI_HEX_NGAU_NHIEN_VUA_TAO
CATALOG_AUTOSYNC=true
CATALOG_REFRESH_SECONDS=21600
TMDB_KEY=
```

`SITE_ADDRESS` không chứa `https://`, port hoặc dấu `/`. Dùng password hex được tạo ở trên, không dùng literal trong ví dụ. Giá trị hex tránh vấn đề ký tự đặc biệt trong URL kết nối DB. `COOKIE_SECURE=true` đã cố định trong Compose production; không dùng file Compose local cho website public.

## 6. Khởi chạy

```sh
sudo docker compose --env-file .env.production -f compose.production.yaml config -q
sudo docker compose --env-file .env.production -f compose.production.yaml up -d --build --wait
sudo docker compose --env-file .env.production -f compose.production.yaml ps
```

Sau đó mở:

```text
https://SUBDOMAIN_CUA_BAN.duckdns.org/
```

Luồng production:

```text
Internet :443 → Caddy HTTPS → Nginx frontend → /api → FastAPI → PostgreSQL
```

Chỉ gateway xuất cổng 80/443. Frontend/backend/DB chỉ ở mạng Docker nội bộ. Cùng một origin giúp cookie HttpOnly/SameSite và kiểm tra Origin hiện có hoạt động, không cần đổi CORS hay nhúng URL backend vào bundle. PostgreSQL và certificate của Caddy nằm trong volume bền vững.

Backend tự chạy Alembic trước khi nhận request. VM mới khởi tạo DB rỗng: **tài khoản, favorite, lịch sử ở localhost không tự chuyển lên**. Bạn có thể đăng ký lại. Kho phim được worker tạo lại; lượt import toàn nguồn mất thời gian, có checkpoint và phục hồi khi restart. Đừng restart liên tục hoặc xóa volume vì thấy danh mục đang tăng.

Nếu muốn chuyển cả DB local, cần backup/restore có kế hoạch riêng vì dump chứa tài khoản và dữ liệu cá nhân; không upload dump lên GitHub. Không hướng dẫn restore đè dữ liệu production ở đây.

## 7. Kiểm tra sau deploy

```sh
curl -I https://SUBDOMAIN_CUA_BAN.duckdns.org/
curl https://SUBDOMAIN_CUA_BAN.duckdns.org/api/health
# Chưa đăng nhập phải trả 401:
curl -o /dev/null -w '%{http_code}\n' https://SUBDOMAIN_CUA_BAN.duckdns.org/api/movies
```

Trên browser: đăng ký → kho phim → tìm phim → phát; reload vẫn giữ phiên; logout chặn lại watch URL. Kiểm tra qua HTTPS, không qua HTTP/IP vì cookie Secure. `/docs` không được xuất ra Internet theo cấu hình này; cần quản trị thì dùng SSH tunnel, không mở backend public tùy tiện.

Log khi lỗi:

```sh
sudo docker compose --env-file .env.production -f compose.production.yaml logs --tail=80 gateway backend frontend
```

- Không vào được website: kiểm tra IP/DNS, subnet/Internet Gateway, cả NSG và firewall máy.
- HTTPS chưa lên: xem gateway log; domain phải đúng và ACME truy cập được cổng 80/443.
- 502: backend có healthy không, migration/DB có lỗi không?
- 403 khi đăng nhập: giữ nguyên domain ở browser và Host qua proxy, không tách API sang một origin khác rồi bỏ kiểm tra Origin.
- CDN/embed không phát: nguồn có thể chặn IP/vùng/domain/CORS; deploy thành công không bảo đảm mọi nguồn upstream hoạt động. Không proxy video hoặc vượt Cloudflare để khắc phục.

## 8. Cập nhật và sao lưu

```sh
# Chạy trong repo trên VM:
git pull
sudo docker compose --env-file .env.production -f compose.production.yaml up -d --build --wait
```

Sao lưu DB trên SSH Ubuntu, rồi tải bản dump về máy cá nhân ở nơi riêng tư:

```sh
sudo docker compose --env-file .env.production -f compose.production.yaml exec -T db pg_dump -U movie -d movie -Fc > ~/cinevo-backup.dump
chmod 600 ~/cinevo-backup.dump
```

Từ máy cá nhân có thể dùng `scp -i ... ubuntu@PUBLIC_IP:cinevo-backup.dump ...`. Backup trước khi cập nhật có migration và lưu một bản ngoài VM: Always Free có thể thu hồi máy idle. **Không dùng `docker compose down -v`**, không xóa volumes khi sửa lỗi. Đổi password trong env sau khi DB đã tồn tại không tự đổi password bên trong PostgreSQL.

Website public cần quyền sử dụng/phân phối nguồn phim, tuân thủ điều khoản nhà cung cấp hosting/CDN. Bản tài khoản hiện chưa có xác minh email/password reset qua email; không nên coi gói free là dịch vụ production có SLA.

## Nguồn chính thức

- Oracle Always Free: https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm
- Oracle signup/card FAQ: https://www.oracle.com/cloud/free/faq/
- Docker Ubuntu: https://docs.docker.com/engine/install/ubuntu/
- DuckDNS: https://www.duckdns.org/
- Render Free/sleep/Postgres expiry: https://render.com/docs/free
- Neon pricing: https://neon.com/pricing

Giới hạn free có thể thay đổi; ưu tiên Console và bảng giá tại lúc bạn tạo dịch vụ.
