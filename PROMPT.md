Hãy xây dựng một website xem phim tiếng Việt sử dụng dữ liệu từ KKPhim. Hãy trực tiếp tạo source code trong repository, cài dependency, chạy migration, build và kiểm thử. Mục tiêu là từ một bản clone mới, người dùng có thể khởi động dự án, tìm một phim thật, chọn tập và xem trên trình duyệt.

1. Công nghệ và kiến trúc

- Frontend dùng React, Vite, JavaScript (.js/.jsx), React Router và CSS responsive. Dùng hls.js cho trình phát HLS.

- Backend dùng Python, FastAPI, Pydantic, httpx, SQLAlchemy và Alembic.

- Database dùng PostgreSQL. Tổ chức dự án thành frontend/, backend/, compose.yaml, .env.example và [README.md](http://README.md).

- React gọi FastAPI qua prefix /api. FastAPI gọi KKPhim để lấy danh mục, tìm kiếm, chi tiết phim và danh sách tập. Trình duyệt tải ảnh và phát video trực tiếp từ URL nguồn. Backend không làm trung gian truyền video.

- Ưu tiên hoàn thiện luồng tìm phim → mở chi tiết → chọn tập → phát video → quay lại xem tiếp. Không cần trang quản trị, bình luận hay hệ thống gợi ý bằng AI.

2. Tích hợp API KKPhim

Đọc [https://kkphim.com/api-document](https://kkphim.com/api-document) trước khi viết phần tích hợp. Base URL mặc định là [https://phimapi.com](https://phimapi.com), cấu hình bằng KKPHIM_BASE_URL.

Dùng các endpoint sau theo đúng mục đích:

- GET /danh-sach/phim-moi-cap-nhat?page=1 để lấy phim mới cập nhật.

- GET /v1/api/danh-sach/{type}?page=1 để duyệt phim-le, phim-bo, hoat-hinh, tv-shows.

- GET /the-loai và GET /quoc-gia để lấy các lựa chọn cho bộ lọc.

- GET /v1/api/the-loai/{slug} và GET /v1/api/quoc-gia/{slug} để duyệt phim theo thể loại hoặc quốc gia.

- GET /v1/api/tim-kiem?keyword=...&page=1&limit=24 để tìm phim.

- GET /phim/{slug} để lấy chi tiết, máy chủ và tập phim.

Trước khi định nghĩa schema, gọi thử một danh sách, một truy vấn tìm kiếm và một phim lấy từ kết quả thật. Kiểm tra cả phim lẻ và phim bộ. Nếu môi trường chặn mạng, dùng fixture dựa trên tài liệu để phát triển và ghi rõ phần tích hợp nào chưa xác minh được.

Viết một module client KKPhim ở backend. Module này phải:

- Chuẩn hóa kết quả danh sách thành items và pagination. Đọc đúng items/pagination ở API phim mới và data.items/data.params.pagination ở API v1. Nếu thiếu totalPages, tính từ totalItems và totalItemsPerPage khi đủ dữ liệu.

- Xử lý cả URL ảnh tuyệt đối và tên file ảnh tương đối theo đường dẫn ảnh của nguồn. Có ảnh thay thế khi ảnh lỗi.

- Với chi tiết phim, đọc movie và episodes ở cùng cấp. Giữ nguyên từng nhóm server\_name cùng các tập trong server\_data. Hai server có thể cùng có tập mang slug “tap-1”.

- Chuyển phần mô tả HTML sang nội dung hiển thị an toàn. Xử lý phim thiếu poster, diễn viên, số tập hoặc nguồn phát.

- Tái sử dụng httpx.AsyncClient, đặt timeout và cache ngắn cho danh mục. Phân biệt “không tìm thấy phim”, “không có kết quả” và “nguồn tạm thời không phản hồi”. Chỉ gửi tham số lọc mà endpoint tương ứng hỗ trợ.

3. Các màn hình cần làm

Trang chủ

- Có thanh tìm kiếm, menu Phim lẻ, Phim bộ, Hoạt hình, TV Shows và các danh mục lấy từ API.

- Hiển thị mục “Xem tiếp” nếu người dùng có lịch sử, tiếp theo là “Mới cập nhật” và các nhóm phim. Card có poster, tên tiếng Việt, năm, chất lượng và tập hiện tại nếu nguồn cung cấp.

- Bấm vào card mở trang /phim/:slug. Người dùng có thể sao chép liên kết hoặc tải lại trang và vẫn thấy đúng phim.

Trang khám phá và tìm kiếm

- Có ô tìm theo tên phim, lọc theo thể loại, quốc gia, năm và phân trang. Việc tìm kiếm, lọc và chuyển trang phải lấy kết quả từ API, không lọc riêng các phim đã tải trên trang hiện tại.

- Lưu từ khóa, bộ lọc và số trang trên URL. Khi đổi bộ lọc, quay về trang 1. Khi gõ nhanh, hủy hoặc bỏ qua phản hồi cũ. Có giao diện riêng cho đang tải, không có kết quả và lỗi kết nối.

Trang chi tiết

- Hiển thị poster, tên phim, tên gốc, mô tả, năm, thể loại, quốc gia, diễn viên, đạo diễn, thời lượng, chất lượng và ngôn ngữ nếu có.

- Có nút “Xem ngay”, “Yêu thích”, chọn server và danh sách tập. “Xem ngay” mở tập đầu tiên có nguồn phát, hoặc mở lại tập đang xem dở. Phim chưa có nguồn thì hiển thị “Chưa có tập để phát”.

- Dùng nhãn tập gốc từ API để hiển thị đúng cả “Full”, tập số và tập đặc biệt.

Trang xem phim

- URL phải xác định được phim, server và tập. Tải lại hoặc mở liên kết trong tab mới phải khôi phục đúng lựa chọn.

- Ưu tiên link\_m3u8. Nếu trình duyệt hỗ trợ HLS trực tiếp thì dùng video native, nếu không thì dùng hls.js. Khi đổi tập hoặc rời trang, hủy instance cũ và gỡ event listener để tránh phát chồng âm thanh.

- Nếu HLS lỗi và tập đó có link\_embed hợp lệ, cho phép chuyển sang trình phát nhúng. Nếu cả hai nguồn đều không dùng được, thông báo rõ và cho chọn server hoặc tập khác.

- Có nút tập trước, tập sau và đánh dấu tập đang phát. Khi đổi server, giữ cùng tập nếu server mới có tập tương ứng.

- Với player do ứng dụng điều khiển, lưu tiến độ khoảng 15 giây một lần và khi tạm dừng. Khi mở lại, chờ video tải metadata rồi mới tua đến vị trí đã lưu. Nếu iframe không cung cấp sự kiện phát, chỉ lưu tập đã mở, không ghi thời gian giả.

4. PostgreSQL và dữ liệu người xem

Để bản đầu dùng được ngay, tạo hồ sơ khách bằng một cookie định danh ngẫu nhiên do FastAPI cấp, dùng HttpOnly. Dữ liệu cá nhân gắn với trình duyệt đó. Backend xác định hồ sơ từ cookie cho mọi thao tác đọc, ghi.

Thiết kế tối thiểu các bảng:

- viewer\_profiles: hồ sơ khách.

- movies: ID nội bộ, ID nguồn nếu có, slug duy nhất, tên, poster, năm và thời điểm cập nhật. Chỉ lưu metadata phim cần cho yêu thích và lịch sử.

- favorites: liên kết hồ sơ với phim, có ràng buộc duy nhất cho mỗi cặp.

- watch\_progress: hồ sơ, phim, server, slug tập, tên tập, vị trí theo giây, thời lượng, trạng thái hoàn thành và updated\_at. Dùng khóa duy nhất theo hồ sơ + phim + server + tập và upsert để lưu nhiều lần không sinh bản ghi trùng.

Tạo migration Alembic, khóa ngoại và index cho truy vấn “Xem tiếp”. Mỗi phim trong mục này chỉ xuất hiện một lần, mở đúng tập được xem gần nhất còn dang dở. Tạo trang “Yêu thích” để người dùng mở lại hoặc bỏ phim đã lưu. Dữ liệu phải còn sau khi khởi động lại ứng dụng.

5. Giao diện

Dùng dark theme, poster làm trọng tâm, chữ tiếng Việt dễ đọc. Trên điện thoại, đặt player trước danh sách tập, nút chọn tập đủ lớn để chạm. Trên desktop, tận dụng chiều ngang để người dùng vừa thấy player vừa chọn được tập. Mọi nút hiển thị phải có hành vi thật. Hỗ trợ điều khiển bằng bàn phím và có trạng thái focus rõ.

6. Bàn giao và tiêu chí hoàn thành

- Cung cấp Docker Compose chạy frontend, backend và PostgreSQL. Có volume cho database, healthcheck và cơ chế chạy migration trước khi backend nhận request.

- README ghi lệnh khởi động từ bản clone mới, địa chỉ frontend, FastAPI /docs, biến môi trường và lệnh chạy test.

- Viết test cho các lỗi dễ bỏ sót: hai định dạng danh sách, ảnh tương đối, phim không có tập, hai server trùng slug tập, thêm yêu thích hai lần, cập nhật tiến độ nhiều lần và hai hồ sơ khách không đọc được dữ liệu của nhau.

- Chạy frontend build và backend tests. Kiểm tra trên trình duyệt luồng tìm phim → chọn tập → phát → tạm dừng → tải lại → xem tiếp. Xác nhận video thực sự chạy bằng việc thời gian phát tăng. Kiểm tra thêm trường hợp nguồn lỗi và giao diện trên kích thước màn hình điện thoại.

- Chỉ dùng dữ liệu giả trong test. Khi bàn giao, nêu lệnh chạy, các kiểm tra đã thực hiện, kết quả và phần chưa xác minh được nếu môi trường có giới hạn.