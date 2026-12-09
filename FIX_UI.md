Hãy xây dựng một website xem phim tiếng Việt hoàn chỉnh sử dụng API KKPhim, với giao diện nền đen tối giản, typography hiện đại và hiệu ứng cuộn có thước chia vạch dọc.

Hãy trực tiếp triển khai trong repository hiện tại, chạy ứng dụng và kiểm tra trên trình duyệt. Nếu repository đã có code, hãy đọc cấu trúc và giữ lại những phần phù hợp trước khi thay đổi.

Các quyết định thiết kế và hành vi dưới đây là yêu cầu chính của dự án.

1. MỤC TIÊU VÀ TÀI LIỆU THAM KHẢO

Website cho phép người dùng:

- Duyệt danh sách phim.

- Tìm kiếm và lọc phim.

- Xem thông tin phim.

- Chọn server và tập phim.

- Xem video.

- Lưu phim yêu thích và tiếp tục xem tập đang dở.

Tham khảo cảm giác thiết kế và chuyển động tại:

[https://getartcraft.com/apps/filmcraft](https://getartcraft.com/apps/filmcraft)

Repository do người dùng cung cấp để tham khảo:

[https://github.com/storytold/filmcraft.git](https://github.com/storytold/filmcraft.git)

Tài liệu nguồn dữ liệu phim:

[https://kkphim.com/api-document](https://kkphim.com/api-document)

Trước khi triển khai giao diện:

- Mở trang tham khảo trên trình duyệt nếu có công cụ.

- Quan sát trạng thái đầu trang, giữa trang và cuối trang.

- Thử cuộn xuống, cuộn lên và bấm các liên kết chuyển mục.

- Kiểm tra cách thanh điều hướng, tiêu đề mục và thước cuộn phối hợp với nhau.

- Kiểm tra repository có thực sự chứa source của landing page hay chỉ chứa ứng dụng FilmCraft. Chỉ kết luận về công nghệ hoặc file triển khai khi đã đọc được bằng chứng.

- Nếu không truy cập được source của landing page, triển khai theo đặc tả hành vi bên dưới và ghi rõ giới hạn xác minh trong phần bàn giao.

Thiết kế một giao diện riêng cho việc xem phim. Tham khảo nền tối, đường phân cách mảnh, khoảng cách, phân cấp chữ và cơ chế thước cuộn của trang mẫu. Bố cục thực tế phải phục vụ danh mục phim, tìm kiếm, chọn tập và xem video.

2. STACK CÔNG NGHỆ

Frontend:

- React + Vite.

- JavaScript với file .js và .jsx.

- React Router.

- CSS với design token và component class rõ ràng.

- hls.js để phát HLS trên trình duyệt cần hỗ trợ.

- Có thể dùng thư viện icon nhỏ như Lucide cho các hành động cần icon.

Backend:

- Python + FastAPI.

- Pydantic.

- httpx.AsyncClient để gọi KKPhim.

- SQLAlchemy.

- Alembic.

Database:

- PostgreSQL.

- Có migration và volume lưu dữ liệu.

Kiến trúc:

- Frontend gọi backend qua /api.

- Backend chịu trách nhiệm lấy và chuẩn hóa dữ liệu KKPhim.

- Trình duyệt tải ảnh và video từ URL nguồn.

- PostgreSQL lưu hồ sơ khách, metadata cần thiết, phim yêu thích và tiến độ xem.

- Cung cấp Docker Compose để khởi động toàn bộ dự án.

Ưu tiên dùng native browser scrolling kết hợp CSS, IntersectionObserver và requestAnimationFrame cho chuyển động. Chỉ thêm thư viện animation khi có nhu cầu cụ thể và giải thích được.

3. NGÔN NGỮ THIẾT KẾ

Nền và màu:

- Nền chính gần đen, ví dụ #080808.

- Bề mặt phụ #111111.

- Bề mặt tương tác #181818.

- Đường viền thường #242424.

- Đường viền rõ hơn #3A3A3A.

- Chữ chính #F2F2F2.

- Chữ phụ #A3A3A3.

- Chữ ít quan trọng #7A7A7A.

- Nút hành động chính có thể dùng nền trắng ngà, chữ đen.

- Poster và ảnh phim cung cấp phần lớn màu sắc của trang.

Dùng CSS variables để quản lý các giá trị này. Kiểm tra độ tương phản của chữ thực tế trên nền.

Hình khối:

- Ưu tiên cạnh thẳng và góc bo nhẹ khoảng 2–6px.

- Card phim gọn, ảnh lớn, thông tin nằm dưới ảnh.

- Đường phân cách 1px dùng để chia các khu vực nội dung.

- Hạn chế bóng đổ. Chỉ dùng khi cần thể hiện menu nổi.

- Giữ các nút và bộ lọc đơn giản, nhất quán.

Bố cục:

- Container chính tối đa khoảng 1320px.

- Desktop có padding ngang khoảng 40–56px.

- Tablet khoảng 24–32px.

- Mobile khoảng 16–20px.

- Dành riêng khoảng trống bên phải trên desktop cho thước cuộn để thước không đè lên card, nút hoặc chữ.

- Có thể dùng hai đường biên dọc rất mảnh bao quanh vùng nội dung chính.

- Khoảng cách giữa các nhóm phim khoảng 48–72px trên desktop và 32–40px trên mobile.

- Mật độ nội dung đủ để người dùng tìm và chọn phim nhanh.

4. TYPOGRAPHY

Dùng hai font:

- Source Sans 3 cho tiêu đề, nội dung, menu, tên phim và nút.

- IBM Plex Mono cho năm, thời lượng, chất lượng, số tập, phần trăm cuộn và metadata ngắn.

Đảm bảo tải đủ subset hỗ trợ tiếng Việt. Kiểm tra trực tiếp chuỗi có dấu như:

“Phim mới cập nhật”, “Quốc gia”, “Đang xem”, “Thể loại”, “Tập tiếp theo”.

Quy mô chữ gợi ý:

- Tên phim trong vùng đầu trang khoảng 44–64px trên desktop, 30–38px trên mobile.

- Tiêu đề nhóm phim khoảng 24–30px trên desktop, 22–24px trên mobile.

- Tên phim trên card khoảng 16–18px.

- Nội dung khoảng 16px với line-height 1.5–1.65.

- Metadata khoảng 12–13px.

- Dùng font weight 400, 500 và 600 theo phân cấp.

Tên phim dài phải tự xuống dòng hợp lý. Dành đủ chiều cao cho dấu tiếng Việt. Chỉ dùng chữ hoa cho một số nhãn ngắn khi cần.

5. QUY TẮC NỘI DUNG GIAO DIỆN

Mỗi đoạn chữ phải phục vụ ít nhất một mục đích:

- Cung cấp thông tin phim.

- Giúp điều hướng.

- Giúp thực hiện hành động.

- Giải thích trạng thái hoặc lỗi.

Dùng các nhãn ngắn như:

- Mới cập nhật.

- Phim lẻ.

- Phim bộ.

- Hoạt hình.

- TV Shows.

- Xem tiếp.

- Yêu thích.

- Tìm kiếm phim.

- Xem ngay.

- Thông tin phim.

- Chọn tập.

- Tập trước.

- Tập tiếp.

- Đổi server.

- Thử lại.

Loại bỏ các câu quảng cáo, quote và lời dẫn chung chung, bao gồm:

- “CÂU CHUYỆN TIẾP THEO CỦA BẠN”.

- “Chọn một tâm trạng, tìm một câu chuyện”.

- “Khám phá thế giới điện ảnh”.

- “Đắm chìm trong những trải nghiệm tuyệt vời”.

- “Nơi mọi câu chuyện bắt đầu”.

- Các câu tương tự được tạo ra chỉ để lấp khoảng trống.

Các số đếm, chất lượng, năm, đánh giá và số tập phải đến từ dữ liệu thật hoặc được tính đúng từ dữ liệu ứng dụng. Mỗi badge phải cung cấp một thông tin cần thiết.

6. HIỆU ỨNG CUỘN CHÍNH

Đây là yêu cầu quan trọng của giao diện.

Xây dựng một thước chia vạch dọc ở mép phải trên desktop. Nó vừa thể hiện tiến độ cuộn vừa giúp chuyển nhanh giữa các nhóm nội dung.

6.1. Hình thức

- Thước có vị trí fixed, bắt đầu dưới thanh điều hướng.

- Chiều rộng khoảng 44–56px.

- Vạch nhỏ nằm sát bên phải, dài khoảng 6–8px.

- Vạch lớn dài khoảng 14–18px.

- Có nhãn số nhỏ cho một số vạch lớn.

- Chỉ báo vị trí hiện tại rõ hơn các vạch còn lại.

- Hiển thị phần trăm cuộn bằng IBM Plex Mono, ví dụ 024%.

- Nền thước hòa với nền trang.

- Chỉ dùng lớp nền mờ hoặc blur cục bộ nhẹ nếu cần để đọc rõ trên ảnh.

- Thước phải giữ được độ tương phản khi đi qua vùng poster.

6.2. Chuyển động của thước

Tạo cảm giác thước dài di chuyển qua một chỉ báo vị trí, tương tự một thước đo hoặc timeline dọc.

Một phương án triển khai cụ thể:

- Tính tiến độ p = scrollY / (scrollHeight - viewportHeight).

- Clamp p trong khoảng 0 đến 1.

- Với trang ngắn hơn viewport, đặt p = 0 và ẩn phần điều hướng bằng thước.

- Dùng khoảng 101 vạch tương ứng 0–100%.

- Chọn một vị trí chỉ báo nằm trong phần trên của rail, ví dụ 28–32% chiều cao khả dụng.

- Tính vị trí từng vạch từ phần trăm của vạch và tiến độ hiện tại.

- Dùng transform translateY cho lớp chứa vạch để tạo chuyển động.

- Điều chỉnh khoảng cách vạch theo chiều dài trang để người dùng thấy rõ từng vạch.

- Có thể làm vạch gần chỉ báo dài và sáng hơn một chút, chuyển đổi liên tục theo khoảng cách.

- Chỉ hiển thị các vạch nằm trong vùng rail bằng overflow hidden.

Giữ quan hệ giữa tiến độ và vị trí vạch chính xác. Nếu thêm easing, độ trễ phải ngắn và không khiến chỉ báo sai rõ rệt khi người dùng cuộn nhanh.

6.3. Tương tác

- Bấm một vị trí trên thước để chuyển đến vị trí tương ứng trong tài liệu.

- Kéo chỉ báo để cuộn đến vị trí mong muốn.

- Khi kéo, dùng pointer capture và xử lý cả pointerup, pointercancel.

- Cuộn chuột trên vùng rail vẫn phải cuộn trang bình thường.

- Có thể đặt tên nhóm nội dung cạnh rail khi hover hoặc focus để giữ giao diện ban đầu gọn.

- Bấm tên nhóm sẽ cuộn tới nhóm đó.

- Nhóm đang đọc được thể hiện bằng chữ sáng hơn hoặc một marker.

- Tính trạng thái active theo vị trí thực tế của section trong viewport.

- Danh sách section phải được tạo từ những section thực sự đang hiển thị.

Ví dụ:

- Khi chưa có lịch sử, mục “Xem tiếp” được bỏ khỏi trang và khỏi điều hướng rail.

- Khi phim yêu thích chưa có dữ liệu, trang hiển thị trạng thái trống và rail thích ứng với chiều cao thực tế.

6.4. Hành vi cuộn

Giữ cuộn dọc tự nhiên của trình duyệt.

- Wheel, trackpad, cảm ứng, Page Up, Page Down, Home và End hoạt động đúng.

- Khi bấm liên kết tới section, cuộn mượt đến section và chừa khoảng cách cho header.

- Sử dụng scroll-margin-top hoặc tính offset phù hợp.

- Người dùng có thể dừng hoặc đảo chiều cuộn ngay.

- Giữ vị trí cuộn khi quay lại trang danh sách từ trang chi tiết.

- Khi mở route phim khác, đưa về vị trí phù hợp ở đầu trang.

- Khi mở URL có hash, chờ layout sẵn sàng rồi cuộn đến section đúng.

- Khi dữ liệu tải thêm, ảnh tải xong hoặc viewport thay đổi, tính lại kích thước rail và section.

6.5. Tiêu đề nhóm bám khi cuộn

Trên trang chủ:

- Header chính cao khoảng 64px trên desktop.

- Mỗi nhóm phim có một thanh tiêu đề thấp khoảng 40–44px.

- Thanh tiêu đề nhóm có thể sticky ngay dưới header khi nhóm đó đang đi qua viewport.

- Khi nhóm tiếp theo đi lên, thanh tiêu đề tiếp theo thay thế thanh trước theo phạm vi section.

- Thanh tiêu đề có tên nhóm bên trái và “Xem tất cả” bên phải nếu có trang đích.

- Dùng nền tối đủ đục và border mảnh để nội dung phía sau không gây nhiễu.

6.6. Mobile và reduced motion

- Trên màn hình nhỏ, thu gọn thước thành thanh tiến độ mảnh hoặc ẩn rail và giữ cuộn native.

- Nội dung luôn có đủ chiều ngang cho hai cột poster.

- Với prefers-reduced-motion, tắt parallax, stagger và easing kéo dài. Tiến độ cuộn và điều hướng vẫn chính xác.

- Trong fullscreen video, ẩn rail.

- Trên trang xem phim, giữ giao diện tập trung vào player và danh sách tập.

7. CÁC CHUYỂN ĐỘNG PHỤ

Chuyển động phải nhẹ và có giới hạn:

- Nhóm phim xuất hiện bằng opacity và translateY khoảng 12–18px.

- Thời gian khoảng 250–400ms.

- Nếu stagger card, khoảng cách mỗi card chỉ 25–40ms và giới hạn tổng thời gian của cả nhóm.

- Nội dung đã xuất hiện thì giữ nguyên khi cuộn qua lại.

- Hover poster có thể scale ảnh tối đa khoảng 1.02 trong vùng overflow hidden.

- Đổi màu nút và đường viền trong khoảng 150–200ms.

- Loading skeleton dùng chuyển động nhẹ, tuân thủ reduced motion.

Vùng đang hiển thị ở lần tải đầu phải đọc và thao tác được ngay. Chỉ kích hoạt trạng thái ẩn phục vụ reveal sau khi hệ thống animation khởi tạo thành công. Focus bằng bàn phím phải làm nội dung tương ứng hiện rõ.

8. THANH ĐIỀU HƯỚNG

Thiết kế header gọn:

- Wordmark dạng chữ ở bên trái. Nếu dự án chưa có tên, dùng tên tạm “Phim” và đặt trong cấu hình dễ đổi.

- Menu desktop gồm Phim lẻ, Phim bộ, Hoạt hình và TV Shows.

- Có tìm kiếm và đường dẫn tới Yêu thích.

- Nền gần đen, border-bottom 1px.

- Header sticky, z-index rõ ràng với rail và thanh tiêu đề section.

Trên mobile:

- Wordmark, nút tìm kiếm và nút mở menu.

- Menu chứa các đường dẫn cần thiết.

- Đóng menu bằng Escape, bấm ra ngoài hoặc chọn liên kết.

- Quản lý focus và trạng thái aria-expanded.

9. TRANG CHỦ

Thứ tự nội dung:

A. Vùng phim đầu trang

- Dùng một phim thật từ API.

- Hiển thị tên phim, tên gốc nếu có, năm, loại phim, chất lượng, ngôn ngữ và mô tả ngắn khoảng hai dòng.

- Có nút “Xem ngay” và “Thông tin phim”.

- Trên desktop, có thể đặt thông tin bên trái và ảnh bên phải.

- Dùng gradient tối nhẹ phía sau chữ nếu ảnh nằm cùng nền.

- Giữ chiều cao vùng này khoảng 420–560px tùy viewport.

- Trên mobile, ưu tiên tên phim, thông tin ngắn và nút hành động.

- Giữ một phim cố định cho vùng này trong mỗi lượt tải trang.

B. Xem tiếp

- Chỉ hiển thị khi có lịch sử.

- Mỗi phim xuất hiện một lần.

- Card có tên phim, tập gần nhất và thanh tiến độ khi có dữ liệu thời gian thật.

- Bấm vào card mở lại đúng server, tập và vị trí đã lưu.

C. Mới cập nhật.

D. Phim lẻ.

E. Phim bộ.

F. Hoạt hình.

Mỗi nhóm có số phim vừa phải, ví dụ 8–12 phim ở trang chủ, và “Xem tất cả” dẫn tới danh sách tương ứng.

Ưu tiên grid:

- Desktop lớn khoảng 5–6 cột.

- Tablet khoảng 3–4 cột.

- Mobile 2 cột.

- Tùy chỉnh breakpoint theo chiều rộng card thực tế.

Card phim:

- Poster tỷ lệ gần 2:3, kích thước được dành sẵn để tránh layout shift.

- Tên phim tối đa hai dòng.

- Metadata ngắn như năm và chất lượng.

- Tập hiện tại hiển thị khi API cung cấp.

- Toàn bộ card có vùng bấm rõ ràng.

- Nút yêu thích là control riêng, có accessible name và không đặt button bên trong link.

- Ảnh lỗi dùng placeholder gọn có tên phim.

10. TRANG DANH SÁCH VÀ TÌM KIẾM

Các route gợi ý:

- /danh-sach/:type

- /the-loai/:slug

- /quoc-gia/:slug

- /tim-kiem

- /yeu-thich

Trang danh sách có:

- Tiêu đề danh mục.

- Bộ lọc thể loại, quốc gia, năm và sắp xếp.

- Grid phim.

- Phân trang.

- Thông tin số kết quả nếu nguồn cung cấp chính xác.

Bộ lọc:

- Lưu trạng thái vào URL query string.

- Đổi bộ lọc thì trở về trang 1.

- Refresh và Back/Forward phải khôi phục đúng trạng thái.

- Truy vấn backend để lấy kết quả tương ứng.

- Hủy hoặc bỏ qua phản hồi cũ khi người dùng thay đổi nhanh.

- Giữ các control lọc dễ dùng trên màn hình nhỏ.

Tìm kiếm:

- Nhãn hoặc placeholder “Tìm kiếm phim”.

- Submit bằng Enter và nút tìm kiếm.

- Nếu có gợi ý khi gõ, debounce khoảng 300ms.

- Query có thể chia sẻ bằng URL.

- Trạng thái trống ghi ngắn gọn, ví dụ “Không tìm thấy phim”.

- Lỗi kết nối có nút “Thử lại”.

- Loading giữ hình dạng grid để tránh trang giật.

11. TRANG CHI TIẾT PHIM

Route /phim/:slug.

Hiển thị:

- Poster.

- Tên tiếng Việt và tên gốc.

- Năm, thời lượng, chất lượng, ngôn ngữ.

- Thể loại và quốc gia có thể bấm.

- Diễn viên, đạo diễn nếu có.

- Mô tả phim.

- Trạng thái và số tập theo dữ liệu thực tế.

- Nút “Xem ngay” hoặc “Xem tiếp”.

- Nút thêm hoặc bỏ yêu thích.

- Server và danh sách tập.

Bố cục desktop:

- Poster bên trái.

- Thông tin và hành động bên phải.

- Danh sách tập bên dưới.

Bố cục mobile:

- Poster nhỏ hơn hoặc nằm trong phần đầu trang gọn.

- Tên, metadata và hành động dễ nhìn.

- Danh sách tập dễ chạm và đọc.

Chỉ lấy những trường dữ liệu có giá trị. Xử lý mô tả HTML bằng cách loại bỏ HTML hoặc sanitize trước khi render.

Khi phim chưa có tập phát được, hiển thị “Chưa có tập để phát”.

12. TRANG XEM PHIM

Route phải thể hiện được phim, server và tập, ví dụ:

/xem/:movieSlug?server=...&episode=...

Server key phải được tạo ổn định từ dữ liệu nguồn. Hai server có thể cùng chứa tập có slug giống nhau.

Thứ tự giao diện:

- Điều hướng quay lại thông tin phim.

- Player.

- Tên phim và tập đang xem.

- Nút tập trước, tập tiếp, chọn server.

- Danh sách tập.

Yêu cầu player:

- Ưu tiên link\_m3u8.

- Dùng native HLS nếu trình duyệt hỗ trợ, nếu cần thì dùng hls.js.

- Nếu HLS lỗi và có link\_embed hợp lệ, cho phép người dùng chuyển sang trình phát nhúng.

- Có trạng thái đang tải, lỗi nguồn và thử lại.

- Người dùng chủ động bấm phát.

- Khi đổi tập hoặc rời trang, hủy instance HLS và gỡ listener cũ.

- Tập đang xem được đánh dấu rõ.

- Danh sách tập giữ nguyên thứ tự nguồn.

- Tập “Full” và các tập đặc biệt phải hiển thị đúng.

- Đổi server cố gắng giữ tập tương ứng khi có.

- Khi tập kết thúc và có tập tiếp theo, hiển thị hành động chuyển tập rõ ràng.

Lưu tiến độ:

- Với player video do ứng dụng điều khiển, lưu khoảng 15 giây một lần và khi pause.

- Khi mở lại, chờ metadata rồi mới tua đến thời gian đã lưu.

- Kiểm tra thời gian lưu có còn nằm trong duration hợp lệ.

- Với iframe thiếu API sự kiện, chỉ lưu tập đã mở và thời điểm truy cập.

- Chỉ cập nhật tiến độ bằng thời gian phát quan sát được.

13. TÍCH HỢP KKPHIM

Base URL mặc định:

[https://phimapi.com](https://phimapi.com)

Các endpoint cần kiểm tra theo tài liệu:

- GET /danh-sach/phim-moi-cap-nhat?page=1

- GET /v1/api/danh-sach/{type}?page=1

- GET /the-loai

- GET /quoc-gia

- GET /v1/api/the-loai/{slug}

- GET /v1/api/quoc-gia/{slug}

- GET /v1/api/tim-kiem?keyword=...&page=1&limit=24

- GET /phim/{slug}

Các type danh sách cần dùng:

- phim-le

- phim-bo

- hoat-hinh

- tv-shows

Trước khi định nghĩa schema:

- Gọi thử API danh sách.

- Lấy một slug thực tế từ kết quả.

- Gọi chi tiết phim.

- Kiểm tra một phim lẻ và một phim bộ.

- Kiểm tra trường ảnh, pagination, danh sách server và tập.

- Kiểm tra tham số bộ lọc thực sự được endpoint hỗ trợ.

Backend cần một lớp adapter KKPhim để:

- Chuẩn hóa API có items/pagination ở root và API có data.items/data.params.pagination.

- Tính totalPages khi đủ totalItems và totalItemsPerPage.

- Chuẩn hóa ảnh tuyệt đối hoặc đường dẫn tương đối theo dữ liệu nguồn.

- Đọc movie và episodes cùng cấp ở endpoint chi tiết.

- Đọc các tập từ episodes\[\].server\_data\[\].

- Giữ server\_name, tên tập, slug tập, link\_m3u8 và link\_embed.

- Xử lý trường thiếu, null và response báo lỗi.

- Phân biệt phim không tồn tại, danh sách rỗng và lỗi nguồn.

- Đặt timeout và retry giới hạn cho lỗi tạm thời.

- Cache ngắn các truy vấn danh sách và danh mục.

- Tái sử dụng httpx.AsyncClient trong vòng đời ứng dụng.

Trang chủ chỉ lấy detail cho phim cần dùng thông tin bổ sung. Các card danh sách nên dùng dữ liệu trả về từ list API để giảm số request.

14. API NỘI BỘ FASTAPI

Thiết kế response ổn định cho frontend.

Các nhóm endpoint gợi ý:

- GET /api/home

- GET /api/movies

- GET /api/movies/{slug}

- GET /api/search

- GET /api/categories

- GET /api/countries

- GET /api/me/favorites

- PUT /api/me/favorites/{movie\_slug}

- DELETE /api/me/favorites/{movie\_slug}

- GET /api/me/continue-watching

- PUT /api/me/progress

Định nghĩa contract rõ cho:

- MovieSummary.

- MovieDetail.

- EpisodeServer.

- Episode.

- Pagination.

- Favorite.

- WatchProgress.

Frontend nhận cùng một cấu trúc pagination dù upstream khác nhau. Validate đầu vào như page, limit, slug, từ khóa và các giá trị sắp xếp.

15. POSTGRESQL VÀ HỒ SƠ KHÁCH

Cho phép xem phim ngay từ lần mở đầu tiên.

Tạo hồ sơ khách bằng cookie định danh ngẫu nhiên do backend cấp. Cookie dùng HttpOnly, SameSite phù hợp và Secure khi chạy HTTPS. Frontend và API nên được phục vụ cùng origin qua proxy.

Các bảng tối thiểu:

- viewer\_profiles.

- movies.

- favorites.

- watch\_progress.

movies:

- ID nội bộ.

- ID nguồn nếu có.

- Slug duy nhất.

- Tên phim.

- Poster.

- Năm.

- Metadata cần cho yêu thích và xem tiếp.

- Thời điểm cập nhật.

favorites:

- viewer\_id.

- movie\_id.

- created\_at.

- Unique constraint cho viewer\_id + movie\_id.

watch_progress:

- viewer\_id.

- movie\_id.

- server\_key.

- episode\_slug.

- episode\_name.

- position\_seconds.

- duration\_seconds nếu biết.

- completed.

- updated\_at.

- Unique constraint theo hồ sơ + phim + server + tập.

Dùng upsert để việc gửi tiến độ nhiều lần giữ dữ liệu nhất quán. Quy định rõ cách xử lý cập nhật đến trễ để request cũ không ghi đè một trạng thái mới hơn.

Mọi truy vấn dữ liệu cá nhân phải lấy hồ sơ từ cookie. Tạo index cho truy vấn lịch sử gần nhất. Dữ liệu còn sau khi restart ứng dụng.

16. TỔ CHỨC FRONTEND

Chia component theo chức năng, ví dụ:

- AppShell.

- Header.

- MovieSection.

- MovieCard.

- MovieGrid.

- FilterBar.

- Pagination.

- ScrollRuler.

- SectionNavigation.

- EpisodeSelector.

- VideoPlayer.

- EmptyState.

- ErrorState.

Đặt logic xử lý scroll, active section và animation vào component hoặc hook có phạm vi rõ.

Các yêu cầu kỹ thuật cho scroll:

- Chỉ dùng một nguồn xác định tiến độ trang.

- Scroll listener dùng passive.

- Gộp cập nhật hình ảnh bằng requestAnimationFrame.

- Tránh render lại toàn bộ grid mỗi lần scroll.

- Có thể cập nhật transform hoặc CSS variable trên rail bằng ref.

- Dùng ResizeObserver cho thay đổi chiều cao nội dung.

- Dọn event listener, observer, timer và animation frame khi unmount.

- Kiểm tra React StrictMode để tránh nhân đôi listener.

- Tạo thước độc lập với dữ liệu phim để dễ kiểm thử.

17. ACCESSIBILITY VÀ RESPONSIVE

- Semantic HTML với main, nav, section và heading có cấp hợp lý.

- Mọi icon button có accessible name.

- Focus-visible rõ trên nền đen.

- Kích thước vùng chạm khoảng 44px cho control chính.

- Có thể dùng toàn bộ website bằng bàn phím.

- Nếu rail có role scrollbar, triển khai đủ keyboard control và aria-valuenow/min/max/orientation. Có thể dùng các button hoặc anchor semantic nếu phù hợp hơn.

- Khi focus vào một control, phần đó phải hiện và nằm trong vùng nhìn được.

- Kiểm tra zoom trình duyệt 200%.

- Kiểm tra ở các chiều rộng khoảng 390px, 768px, 1440px và 1920px.

- Giữ trang không bị tràn ngang.

- Poster, title và các nút vẫn đọc được khi tên phim dài.

18. HIỆU NĂNG

- Dành sẵn kích thước ảnh để giảm layout shift.

- Lazy-load poster bên dưới màn hình.

- Ảnh đầu trang có mức ưu tiên phù hợp.

- Tránh tải detail của tất cả phim trong grid.

- Dùng cache và giới hạn số request đồng thời.

- Giữ rail với số lượng node nhỏ.

- Trong animation ưu tiên transform và opacity.

- Giới hạn phạm vi blur vào phần thực sự cần.

- Kiểm tra cuộn nhanh trên trang có nhiều poster.

- Nếu người dùng bật reduced motion, nội dung và điều hướng vẫn dùng được đầy đủ.

19. KIỂM THỬ VÀ ĐIỀU KIỆN HOÀN THÀNH

Chạy frontend build và backend tests.

Kiểm tra các trường hợp có thể gây lỗi:

- Hai định dạng response danh sách của KKPhim.

- Ảnh tuyệt đối và ảnh tương đối.

- Phim thiếu mô tả hoặc thiếu poster.

- Phim chưa có tập.

- Hai server có cùng episode slug.

- Lưu yêu thích nhiều lần.

- Gửi tiến độ lặp hoặc đến trễ.

- Hai hồ sơ khách có dữ liệu riêng.

Kiểm tra bằng trình duyệt:

- Trang chủ dùng dữ liệu phim thật.

- Search trả về kết quả thật.

- Bộ lọc và pagination phản ánh trên URL.

- Mở detail rồi Back về danh sách giữ vị trí hợp lý.

- Refresh URL xem phim mở đúng server và tập.

- Video phát thật, xác nhận bằng currentTime tăng.

- Pause rồi mở lại khôi phục tiến độ.

- Thước cuộn cập nhật đúng ở đầu, giữa và cuối trang.

- Bấm và kéo rail hoạt động.

- Điều hướng section không bị header che.

- Nội dung tải thêm không làm rail sai.

- Reduced motion hoạt động.

- Fullscreen player và mobile không bị rail che.

- Không có câu quảng cáo hoặc quote thừa trong giao diện.

20. BÀN GIAO

Cung cấp:

- Source code frontend và backend.

- Migration PostgreSQL.

- Docker Compose có healthcheck và volume.

- File .env.example.

- README với lệnh khởi động, địa chỉ frontend, địa chỉ FastAPI /docs và lệnh kiểm tra.

Khi làm việc:

- Hoàn thiện phần khung giao diện và thước cuộn bằng dữ liệu phim thật trước.

- Sau đó hoàn thiện duyệt phim, tìm kiếm, detail, player, yêu thích và tiến độ xem.

- Tự kiểm tra các luồng qua giao diện bình thường.

- Sửa lỗi đã phát hiện trước khi bàn giao.

Khi báo cáo kết quả, nêu ngắn gọn:

- Những chức năng đã chạy.

- Cách khởi động.

- Các kiểm tra đã thực hiện.

- Những điểm chưa xác minh được do giới hạn môi trường, nếu có.

Thành phẩm cần là một web xem phim nền đen, chữ rõ, đường nét gọn, thông tin vừa đủ. Thước cuộn dọc và tiêu đề nhóm bám khi cuộn là điểm chuyển động chính. Mọi quyết định về bố cục và animation phải giúp người dùng duyệt phim, chọn tập và xem thuận tiện.