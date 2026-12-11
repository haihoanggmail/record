# HACHIHI Record Studio

## Mở trên Windows

Để dùng ngay, giải nén gói tải về rồi mở HACHIHI_Record.html bằng Chrome hoặc Edge. Toàn bộ giao diện và mã chạy đã nằm trong file này.

1. Chọn **Hướng dẫn** cho chữ trên màn hình, **Gửi nhanh** để ưu tiên dung lượng hoặc **Chuyển động** cho thao tác nhanh. Bật micro nếu cần thuyết minh, bật webcam nếu muốn chèn hình người nói.
2. Chọn **Bắt đầu quay**, chọn nguồn rồi xác nhận chia sẻ. Để thu tiếng tab, chọn tab có âm thanh và bật chia sẻ âm thanh trong hộp thoại trình duyệt. Nguồn âm thanh khả dụng phụ thuộc trình duyệt và hệ điều hành.
3. Bấm **Tạm dừng** khi nghỉ. Nếu đặt hẹn giờ, ứng dụng chỉ tính thời gian đang thu. **Kết thúc** sẽ mở màn hình xem lại.
4. Đặt tên, cắt đoạn nếu cần rồi lưu về máy hoặc vào thư viện. Trong thư viện có thể tìm không dấu và sắp xếp theo tên, ngày, dung lượng. Dữ liệu trong thư viện thuộc trình duyệt và địa chỉ đã dùng để mở ứng dụng. Tải video quan trọng thành file riêng.

## Triển khai

Đưa nội dung thư mục dist lên hosting tĩnh có HTTPS, giữ nguyên thư mục assets. Nếu cập nhật web cũ, dùng lại cùng địa chỉ để tiếp tục truy cập thư viện đã lưu. Bản HTML độc lập cũng có thể đưa lên hosting tĩnh.

## Chỉnh sửa mã nguồn

Chạy các lệnh sau trong thư mục chứa package.json bằng Node.js 22.12+.

    npm ci
    npm run dev

Mở http://localhost:3000. Chạy npm run lint để kiểm tra TypeScript và npm run build để tạo lại dist. Ứng dụng quay màn hình xử lý dữ liệu tại máy, không yêu cầu API key. Tệp HTML độc lập trong gói này là bản dựng sẵn.

## GitHub → Cloudflare Pages hoặc Vercel

Repo chứa package.json ở thư mục gốc. Dùng npm và Node.js 24. GitHub giữ mã nguồn, hosting phân phối giao diện qua HTTPS. Bản ghi của từng người vẫn nằm trong trình duyệt hoặc thư mục họ chọn.

- Cloudflare: Workers & Pages → Create application → Pages → Import an existing Git repository. Chọn repo record, nhánh main, preset React (Vite), build command npm run build, output dist. Để trống Root directory. Chọn Save and Deploy.
- Vercel: Add New → Project → Import repo record. Giữ root mặc định, chọn Deploy. vercel.json đã khai báo Vite, npm ci và dist.
- Không cần biến môi trường hay API key. Khi bật Git integration, các commit mới trên nhánh production sẽ kích hoạt build lại.
