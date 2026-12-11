# Cinevo → Cloudflare Workers + Supabase (không Docker)

**Muốn deploy bằng web dashboard, không chạy lệnh deploy trên máy:** xem [DEPLOY_CLOUDFLARE_WEB_FREE.md](DEPLOY_CLOUDFLARE_WEB_FREE.md). Cấu hình hiện tại đã bỏ CPU override chỉ dành cho Paid; khả năng chạy đủ chức năng trong CPU Free chưa được xác minh.

## Giữ gì, đổi gì?

- **Không sửa frontend, CSS, route, player, lọc HLS hay clock resume.** Dùng đúng `frontend/dist` do Vite build.
- Worker **cinevo** phục vụ assets và `/api/*` cùng domain. Giữ JSON API, cookie `cinevo_session`, PBKDF2-SHA256 600.000 vòng, thư viện riêng từng tài khoản, event_version và ID phim/server/tập.
- Worker Python **cinevo-sources** là service **nội bộ**, không có workers.dev/preview URL. Nó dùng nguyên các adapter/normalizer KKPhim, NguonC, TMDB và validator Python cũ. Script prepare chỉ copy các module cần thiết, không bundle psycopg/SQLAlchemy/Uvicorn.
- **Supabase chỉ là PostgreSQL**; không dùng Supabase Auth, anon key hay service_role key trong frontend. Hyperdrive giữ thông tin kết nối DB.
- Import hàng nghìn trang không chạy vòng lặp vô hạn trong request Workers. CLI/GitHub Actions chạy **index listing hai nguồn** và làm mới gợi ý; giữ khóa PG/ưu tiên KKPhim/nhận diện mùa, checkpoint `index` riêng và bảo toàn checkpoint/alias cũ. Heartbeat DB cập nhật trạng thái và hết hiệu lực sau 90 giây nếu job chết.
- Backend Python/local Docker cũ vẫn dùng được. Những file Compose/Caddy không liên quan cách deploy này.

> **Không hứa toàn bộ miễn phí:** cấu hình hiện tại không yêu cầu CPU override Paid, nhưng Free chỉ có **10 ms CPU/request**. Giữ mật khẩu 600.000 vòng có thể vượt hạn mức; chưa có đo đạc Free production. Deploy thành công không chứng minh API chạy ổn. Không có thao tác tự mua/nâng gói trong source. Supabase Free có hạn dung lượng; catalog/cache lớn có thể vượt hạn mức. GitHub Actions cũng có quota tùy tài khoản/repository.

## Bạn cần thêm đúng các chỗ này

| Chỗ | Giá trị |
|---|---|
| Supabase → **Connect → Session pooler** | Connection string PostgreSQL, port **5432**, user thường là `postgres.PROJECT_REF` |
| `cloudflare/wrangler.jsonc` → `hyperdrive[0].id` | ID Hyperdrive do Cloudflare tạo, thay 32 số 0 |
| GitHub → repository secret `CINEVO_DATABASE_URL` | Cùng URL Session pooler ở trên, để tự đồng bộ kho |
| Tùy chọn: secret `TMDB_KEY` của **cinevo-sources** | API key TMDB nếu dùng ranking |

**Không gửi mật khẩu/URL DB có mật khẩu vào chat, không commit chúng.** Hyperdrive ID không phải mật khẩu. Giữ query cache của Hyperdrive **disabled**; cache phiên hoặc thư viện có thể khiến đăng xuất/xóa dữ liệu không có hiệu lực ngay.

Dùng một Supabase project riêng cho Cinevo. Các tên bảng `accounts`, `movies`, ... không được trùng bảng của app khác. Tài khoản DB phải là owner của các bảng (mặc định `postgres`); role anon/authenticated không phải kết nối server.

## 1. Cài CLI

Cần Node **22.12+** hoặc bản LTS mới tương thích Vite, Python 3.12+ và uv. Trong PowerShell:

```powershell
python -m pip install uv
cd C:\Users\admin\Desktop\movie
npm --prefix frontend ci
cd cloudflare
npm ci
npx wrangler login
cd ..
```

Nếu không tìm thấy `uv`, mở lại terminal hoặc cài theo https://docs.astral.sh/uv/getting-started/installation/.

Cloudflare account dùng khi login phải chính là account tạo Hyperdrive và hai Worker. Tên `cinevo`/`cinevo-sources` là tên trong account đó: kiểm tra trước để không ghi đè Worker khác. Nếu đổi tên sources, đổi cả `services[0].service` trong config API.

## 2. Lấy URL Supabase, tạo bảng

Supabase Dashboard → **Connect** → **Session pooler**, database `postgres`, port **5432**. Không dùng URL dashboard, Project URL HTTPS, anon key hoặc Transaction pooler port 6543.

- Điền mật khẩu vào connection string của Supabase. Ký tự đặc biệt trong password phải được URL-encode theo hướng dẫn Connect.
- Bật TLS: thêm `?sslmode=require` nếu URL chưa có query (hoặc `&sslmode=require` nếu đã có query, không đặt trùng). Có CA phù hợp thì dùng `verify-full` + `sslrootcert` để xác minh chứng chỉ/hostname. Không dùng `sslmode=disable` cho Supabase.
- Giữ URL bằng prompt để không lưu password vào lịch sử lệnh:

```powershell
$secret = Read-Host "Paste Supabase Session pooler PostgreSQL URL" -AsSecureString
$env:DATABASE_URL = [System.Net.NetworkCredential]::new("", $secret).Password
```

Cài công cụ native và migrate (từ root repository):

```powershell
if ([string]::IsNullOrWhiteSpace($env:DATABASE_URL)) { throw "Set DATABASE_URL to Supabase first" }
python -m venv .venv-cloud
.\.venv-cloud\Scripts\python -m pip install -r backend\requirements.txt
cd backend
..\.venv-cloud\Scripts\python -m alembic upgrade head
..\.venv-cloud\Scripts\python -m alembic current
cd ..
```

Head hiện tại **0006**. URL `postgres://`/`postgresql://` được tự đổi sang driver psycopg cho CLI; không phải tự sửa scheme.

Migration bật **RLS** và thu hồi quyền browser/PUBLIC trên các bảng Cinevo. Không tạo policy cho anon/authenticated. Server kết nối bằng owner nên vẫn đọc/ghi bình thường. Đừng tắt RLS hoặc thêm policy `USING (true)` để chữa lỗi API.

Nếu libpq yêu cầu CA certificate khi dùng `verify-full`, lấy CA từ Supabase và cấu hình `sslrootcert` theo tài liệu của họ. Không chữa lỗi chứng chỉ bằng cách tắt TLS. Supabase network restrictions phải cho phép runner và Hyperdrive kết nối.

## 3. Tạo Hyperdrive → Supabase

Trong cùng PowerShell (vẫn còn biến DATABASE_URL):

```powershell
cd cloudflare
npx wrangler hyperdrive create cinevo-db --connection-string "$env:DATABASE_URL" --caching-disabled --sslmode verify-full --origin-connection-limit 5
```

Nếu CA riêng của Supabase yêu cầu cấu hình thêm, dùng mục SSL của Hyperdrive/theo tài liệu liên kết cuối bài; không tắt xác minh chỉ để đi tiếp.

Lấy `id` từ kết quả, mở **cloudflare/wrangler.jsonc**, thay:

```json
"id": "00000000000000000000000000000000"
```

bằng ID thật. Không điền password vào file này. Xác nhận:

```powershell
npx wrangler hyperdrive get YOUR_HYPERDRIVE_ID
```

Kết quả phải có `"caching": { "disabled": true }`. Nếu sai:

```powershell
npx wrangler hyperdrive update YOUR_HYPERDRIVE_ID --caching-disabled
```

## 4. Deploy hai Worker và frontend

Từ thư mục **cloudflare**:

```powershell
npm run deploy:sources
npm run check
npm run deploy
```

- Sources deploy bằng `uv run pywrangler deploy`; lần đầu tải Python/Pyodide và package cần thiết. Không cần tự cài Python wasm, không chạy Uvicorn trên Workers.
- Lệnh deploy chính tự build lại **frontend hiện có**, kiểm tra Hyperdrive ID/cache rồi deploy API + assets.
- Không còn override CPU 5.000 ms. Free vẫn giới hạn 10 ms; nếu request báo 1102/Exceeded CPU thì bản hiện tại chưa chạy vừa Free. Không giảm vòng băm hoặc coi build thành công là bằng chứng đã hỗ trợ Free.
- CLI in URL `https://cinevo.<account-subdomain>.workers.dev`. Đó là website đầy đủ, không phải frontend trỏ về localhost.
- Source worker nội bộ không cần mở URL trực tiếp; không bật workers.dev cho nó.

Tùy chọn TMDB, từ **cloudflare/sources**:

```powershell
uv run pywrangler secret put TMDB_KEY
```

Không có key vẫn duyệt/xem phim bình thường, không tạo ranking giả.

## 5. Khởi tạo kho và tự đồng bộ

### Chạy lần đầu hoặc tiếp tục phần đang dở

Từ root, vẫn có DATABASE_URL của Supabase:

```powershell
cd backend
..\.venv-cloud\Scripts\python -m scripts.sync_edge
cd ..
```

Có thể mất lâu do hàng nghìn trang và giới hạn upstream. Lệnh có retry hữu hạn; nếu dừng/lỗi, chạy lại **cùng lệnh**, không xóa bảng/cache/checkpoint. Kho chính vẫn duyệt qua nguồn gốc trong lúc chưa có snapshot; các bổ sung xuất hiện dần như bản cũ.

Không tự import/chuyển tài khoản, lịch sử, catalog ở máy local sang Supabase. Muốn giữ dữ liệu local phải backup/restore có kiểm soát trước; **không restore đè project đã có dữ liệu**. Sau restore từ bản cũ phải chạy migration tới 0006 để áp dụng RLS.

### Giữ tự làm mới mỗi 6 giờ

1. Push source lên repository GitHub của bạn (không push secret/dump/.env).
2. Settings → Secrets and variables → Actions → New repository secret.
3. Tên **CINEVO_DATABASE_URL**, giá trị URL Session pooler PostgreSQL có TLS.
4. Actions → **Cinevo catalog refresh** → Run workflow để khởi tạo/tiếp tục.
5. Workflow chạy trên default branch, lịch `17 */6 * * *` UTC; không nhận secret từ pull request. GitHub có thể chạy trễ lịch/giới hạn quota, không bảo đảm đúng từng phút.

Workflow tiếp tục index listing từ checkpoint `index`, với cùng advisory lock; đồng thời lưu snapshot trang chủ. Không tải trước toàn bộ tập của mọi phim. Job khác đang import thì không tạo lượt trùng. Timeout 330 phút dừng tiến trình nhưng các batch đã commit vẫn còn; lượt sau tiếp tục. Nếu private repo hết Actions minutes, cần điều chỉnh lịch/quota hoặc tự chạy CLI theo lịch; không có daemon bí mật chạy trong Workers.

Sau khi xong terminal:

```powershell
Remove-Item Env:DATABASE_URL
Remove-Variable secret
```

## 6. Kiểm tra sau deploy

- `https://YOUR_SITE/api/health` → `{"status":"ok"}`.
- `/api/auth/me` khi chưa đăng nhập → `{"user":null}`.
- `/api/movies` khi chưa đăng nhập → **401**, không phải trang HTML.
- Mở website, đăng ký, vào kho; kiểm tra chi tiết/tập/server, lưu yêu thích, reload và đăng nhập lại để kiểm tra resume.
- Đăng xuất rồi thử URL phim trực tiếp/API: phải yêu cầu đăng nhập.
- Trong browser đã đăng nhập, `/api/catalog-status` xem số thực; `ready` khác `complete`. `syncing` dựa trên heartbeat còn mới, không đoán từ checkpoint.
- Mở Supabase Data API bằng anon key không được đọc `accounts`, `account_sessions`, lịch sử hay catalog. Website không dùng các quyền đó.
- Source CDN ảnh/video vẫn tải trực tiếp ở browser. Cloudflare hosting không tự chữa CDN/iframe 403/CORS hay bảo đảm bỏ mọi quảng cáo.

Log (từ cloudflare):

```powershell
npx wrangler tail
cd sources
uv run pywrangler tail
```

Đừng paste log có cookie/URL chứa password. Source không log mật khẩu, token hay SQL parameters.

## 7. Cập nhật, dung lượng và backup

- API/frontend: `npm run deploy:sources` rồi `npm run deploy` từ cloudflare. Chạy migration native **trước** nếu có migration mới.
- Không dùng `Base.metadata.create_all` thay Alembic. Không xóa/reset project hoặc schema để chữa lỗi.
- Theo dõi Database size trên Supabase. Catalog giữ thế hệ cũ và checkpoint/cache để khôi phục; toàn bộ kho có thể vượt dung lượng gói Free. **Không tự xóa cache đang nhập hay dữ liệu tài khoản để ép vừa quota.**
- Backup bằng pg_dump/Supabase công cụ backup phù hợp gói của bạn, giữ bản offline an toàn. Không commit dump; mật khẩu không truyền vào dòng lệnh công khai.
- Hyperdrive pooling 5 kết nối ban đầu để không chiếm hết tài nguyên Supabase; xem hạn mức thực tế trước khi tăng.

## Kiểm tra source, không deploy

```powershell
cd frontend
npm test
npm run build
cd ..\cloudflare
npm run check
npm test
npm run check:sources
npm run deploy:check
```

Test API PostgreSQL cần `TEST_DATABASE_URL` tới **database kiểm thử**, quyền CREATE DATABASE và interpreter backend qua `CINEVO_TEST_PYTHON` nếu không dùng root .venv. Suite tạo/drop DB `test_cf_<uuid>` riêng; không viết lên bảng public của database đầu vào. Không trỏ vào DB production. Không có TEST_DATABASE_URL thì suite DB bị skip, không coi như đã test DB.

## Tài liệu chính thức

- https://developers.cloudflare.com/workers/languages/python/packages/fastapi/
- https://developers.cloudflare.com/workers/static-assets/
- https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-drivers-and-libraries/node-postgres/
- https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/supabase/
- https://developers.cloudflare.com/workers/platform/limits/
- https://supabase.com/docs/guides/database/connecting-to-postgres
- https://supabase.com/docs/guides/database/postgres/row-level-security
