# Deploy Cinevo bằng web Cloudflare Workers Free

Không cần Docker, không chạy Wrangler deploy trên máy. **Cloudflare sẽ chạy build/deploy từ GitHub**; hai Worker và Supabase vẫn là kiến trúc hiện tại.

> **Đây là quy trình thử trên Free, không phải chứng nhận app đã chạy vừa Free.** Đã bỏ `cpu_ms: 5000` ở cả hai config. Free vẫn giới hạn **10 ms CPU/request**, 100.000 request/ngày/account; Hyperdrive Free có 100.000 SQL statement/ngày. Login PBKDF2 600.000 vòng/normalization Python có thể chạm CPU. Nếu gặp **1102 / Exceeded CPU Time Limits**, bản này chưa đáp ứng tải đó trên Free. Không tự nâng gói, không hạ mật khẩu; cần tối ưu hoặc thống nhất phương án khác trước khi sử dụng thực tế.

## 1. Đưa source mới lên GitHub

Dùng Git/GitHub Desktop để push **toàn bộ thay đổi source mới** lên repository của bạn. Cloudflare không đọc folder ở máy.

- Phải có `cloudflare/`, `backend/`, `frontend/`, `.github/workflows/catalog-sync.yml` và các lockfile.
- **Không** upload `.env`, password, dump, `node_modules`, `.venv*`, `.worker-pg`, `python_modules` hay các thư mục build/cache. Không kéo nguyên folder máy lên GitHub web vì thao tác đó không tự bảo đảm tuân thủ .gitignore.
- Không tạo Worker Hello World rồi chỉ dán mỗi `index.ts`: backend còn dependencies và service Python riêng.

## 2. Tạo bảng Supabase bằng GitHub web

Không cần terminal local:

1. Supabase → **Connect → Session pooler**, chọn PostgreSQL, port **5432**.
2. Lấy connection string, thay password đã URL-encode. Có TLS (`?sslmode=require` nếu chưa có query; dùng CA + verify-full khi cấu hình được).
3. GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**.
4. Tên **CINEVO_DATABASE_URL**, giá trị connection string ở trên. Không đưa secret vào file GitHub.
5. Tab **Actions → Cinevo catalog refresh → Run workflow**, chọn default branch.
6. Đợi bước **python -m alembic upgrade head** xanh. Bảng được tạo tới **0006**, RLS được bật.
7. Job tiếp theo nhập kho, có thể chạy lâu và có thể retry do upstream. Có thể tiếp tục cấu hình Cloudflare sau khi migration xanh; không xóa checkpoint nếu phần import lỗi.

Supabase phải là project dành riêng cho Cinevo; tài khoản DB là owner bảng (thường kết nối user postgres.PROJECT_REF). Không dùng Supabase Auth hay anon key thay URL DB.

GitHub Actions là tác vụ bảo trì ngoài Workers, không phải server API. Nó có quota riêng; nguồn phim lỗi hoặc hết quota không có nghĩa bước migration đã bị rollback.

## 3. Tạo Hyperdrive bằng Cloudflare web

1. Đăng nhập **dash.cloudflare.com**, chọn account đang ở **Workers Free**.
2. Tìm **Hyperdrive** trong sidebar/dashboard search → tạo configuration, kết nối **database hiện có**. Không chọn tạo database trả phí mới.
3. Tên: **cinevo-db**. Database type: **PostgreSQL**.
4. Nhập thông tin **Session pooler** từ Supabase:
   - Host: `aws-...pooler.supabase.com` đúng theo Connect.
   - Port: **5432**.
   - Database: **postgres**.
   - Username: **postgres.PROJECT_REF** theo Connect.
   - Password: mật khẩu DB.
5. Bật TLS; cấu hình kiểm tra CA/hostname (verify-full) khi có tùy chọn. Nếu lỗi CA, xử lý theo Supabase/Hyperdrive, không tắt TLS.
6. **Tắt Query caching**. Không đặt cache 60 giây: có thể làm logout/xóa yêu thích không có hiệu lực ngay.
7. Lưu, lấy **Hyperdrive ID**.
8. Trên GitHub, sửa `cloudflare/wrangler.jsonc`: thay `hyperdrive[0].id` đang là 32 số 0 bằng ID thật rồi commit.

Không đưa password DB vào wrangler.jsonc. Hyperdrive ID không phải password. Nếu dashboard không có màn hình tạo configuration trong account của bạn, dừng tại bước này và gửi ảnh màn hình đã che secrets; không bỏ binding DB hay thay bằng anon key.

## 4. Worker Python nội bộ — tạo trước

Cloudflare → **Workers & Pages → Create application → Import/Connect Git repository**, chọn **Workers**, không chọn Pages, kết nối repository trên.

Điền:

| Ô | Giá trị |
|---|---|
| Worker name | `cinevo-sources` |
| Production branch | default branch của repo, thường `main` |
| Root directory | `cloudflare/sources` |
| Build command | `npm --prefix .. ci --include=dev && node ../scripts/build-sources.mjs` |
| Deploy command | `uv run pywrangler deploy` |

Trong **Build variables**:
- `NODE_VERSION` = `24`
- `PYTHON_VERSION` = `3.13`
- `SKIP_DEPENDENCY_INSTALL` = `1` (đã cài dependency tường minh trong build/deploy).

Build image Cloudflare hiện có uv. Pywrangler sẽ cài package Python/wasm theo lockfile. Không cần Uvicorn hay server Python riêng.

Bấm **Deploy**, chờ success. Worker này cố ý không có workers.dev/preview URL công khai; nó chỉ dùng service binding. **Không bật public URL để chữa lỗi không mở được trang**.

Chỉ bật build production branch; có thể tắt preview/non-production builds cho lần thiết lập đầu.

## 5. Worker website + API

Tạo application Workers thứ hai, **cùng repository**:

| Ô | Giá trị |
|---|---|
| Worker name | `cinevo` |
| Production branch | cùng default branch |
| Root directory | `cloudflare` |
| Build command | `npm ci --include=dev && npm --prefix ../frontend ci --include=dev && npm run build` |
| Deploy command | `node scripts/check-deploy.mjs && npx wrangler deploy` |

**Build variables:**
- `NODE_VERSION` = `24`
- `SKIP_DEPENDENCY_INSTALL` = `1`

Guard cần đọc cấu hình Hyperdrive để xác nhận cache tắt. Nếu token build tự tạo thiếu quyền và báo `Cannot verify Hyperdrive`, vào cấu hình API token dùng cho Build, thêm **Account → Hyperdrive → Read**, giữ các quyền Workers deploy cần có và giới hạn đúng account. Không paste token vào chat/repository và không xóa guard để bỏ qua kiểm tra.

Bấm **Deploy**. Khi thành công, mở URL **https://cinevo.<account>.workers.dev**. Đây là cả frontend + API cùng origin.

Không cần biến VITE_SUPABASE_KEY, không đưa service_role/password vào frontend. Binding DB và SOURCES được khai báo trong config; sửa dashboard binding thủ công có thể bị deploy sau ghi đè.

## 6. Test ngay để biết Free có đáp ứng không

1. `https://YOUR_SITE/api/health` → `{"status":"ok"}`.
2. Chưa login, mở `/api/movies` → **401**.
3. Đăng ký, đăng xuất, đăng nhập lại. Kiểm tra yêu thích, danh mục, phim/tập/server, reload.
4. Worker **cinevo** và **cinevo-sources** → **Observability/Logs**, xem CPU time và lỗi.
5. Nếu **1102 / exceededCpu**: lấy endpoint, CPU time và thông báo lỗi (che cookie/password), không giảm PBKDF2 hay chỉ tăng 10 thành 5000 — Free không cấp CPU đó.
6. Đăng xuất rồi mở API thư viện phải trả **401**.

Có thể build thành công, health thành công nhưng đăng ký/login vẫn vượt CPU. Chưa test đủ các bước thì **không kết luận cả app chạy ổn trên Free**. Hết request/query quota hoặc Supabase/Actions hết tài nguyên cũng có thể gây lỗi.

TMDB không bắt buộc. Nếu cần: Worker **cinevo-sources → Settings → Variables and Secrets**, thêm secret runtime **TMDB_KEY**. Không chỉ thêm build variable.

Sau thiết lập, push source lên GitHub sẽ kích hoạt build tương ứng. Xem build watch paths nếu muốn tránh build cả hai Worker khi chỉ đổi một phần.

## Tài liệu chính thức đã đối chiếu

- https://developers.cloudflare.com/workers/ci-cd/builds/configuration/
- https://developers.cloudflare.com/workers/ci-cd/builds/build-image/
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/hyperdrive/platform/pricing/
