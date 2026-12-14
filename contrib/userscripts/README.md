# Download with Motrix

Userscript Tampermonkey thêm nút **Download with Motrix** trên trang video
YouTube (`watch`, `shorts`, `live`) và trang tập phim của `yanhh3d.ee`.
Nút mở form **New Task** trong Motrix với URL trang đang xem. Người dùng
kiểm tra thông tin rồi bắt đầu download trong Motrix.

Từ bản 1.1.0, nút nằm trong góc trên bên phải player, cách mỗi mép 12px.
Mặc định nút có opacity 0%; đưa chuột vào vùng quanh nút 40px thì hiện ở
opacity 90%, rời vùng thì ẩn lại. Keyboard focus cũng làm nút hiện.

Bản 1.1.1 phối gradient tím lavender sang xanh indigo, chữ trắng bạc và viền
bạc mảnh theo icon Motrix người dùng cung cấp. Hover/active dùng cùng palette.

## Cài đặt

1. Mở Tampermonkey → **Dashboard** → **Utilities**.
2. Trong **Import from file**, chọn `download-with-motrix.user.js` rồi xác nhận
   **Install**. Có thể dùng **Create a new script**, thay toàn bộ nội dung bằng
   file này và lưu bằng **Ctrl+S**.
3. Nếu Tampermonkey báo chưa được phép chạy userscript, bật **Allow User Scripts**
   hoặc **Developer mode** theo hướng dẫn của Tampermonkey trên Chrome đang dùng.
4. Reload trang video. Bấm **Download with Motrix**, chọn **Open Motrix** nếu
   Chrome hỏi, rồi kiểm tra URL trong **New Task**.

## Điều kiện và giới hạn

- Cần Motrix v2 có đăng ký protocol `motrix://`. Nếu Chrome không mở app,
  kiểm tra lại bản cài và protocol association của Motrix.
- Script chỉ chuyển URL trang, không lấy stream, cookie, token hoặc gửi request
  RPC. Không cần sửa Motrix Extension.
- YouTube chuyển video bằng SPA được cập nhật tự động; script ẩn nút ở trang
  tìm kiếm và các trang không phải video.
- Tên file không được truyền qua deep link hiện tại. Đặt tên trong Motrix.
- Muốn tải video YouTube, Motrix cần resolver yt-dlp được cấu hình phù hợp;
  nguồn audio/video tách rời còn cần FFmpeg. Với Yanhh3d, dùng plugin Streamfree
  và host tương thích theo README của workspace.
- URL trang Yanhh3d được gửi nguyên bản. Nguồn/quality đang chọn trong player
  không được chuyển sang Motrix; resolver của Motrix quyết định nguồn tải.
- Bản này được kiểm tra cho Chrome desktop; chưa nghiệm thu màn hình hẹp
  hoặc YouTube mobile.
- Việc mở form không bảo đảm video tải được: điều đó phụ thuộc resolver,
  cấu hình Motrix và trạng thái nguồn video.

## Kiểm tra

Đã kiểm tra nút và URL trên trang YouTube thật và tập 202 Yanhh3d, cùng các
chuyển route SPA mô phỏng (video khác, Shorts, Live, tìm kiếm), cập nhật URL
ngay khi click và giữ query/fragment qua một lần encode/decode. Unit tests
deep-link có sẵn của Motrix: 71/71 pass ở lượt kiểm tra bản 1.0.0.
Bản 1.1.0 đã cập nhật trong Tampermonkey và kiểm tra sau reload trên cả hai
website: vị trí cách góc player 12px, opacity 0 → 0.9 → 0 khi hover/rời chuột,
URL bàn giao đúng trang hiện tại. Vùng nhận chuột bao quanh nút 40px; phần
player ngoài vùng này vẫn nhận pointer bình thường. Chưa nghiệm thu việc
Chrome mở form trong Motrix hoặc download media trong phạm vi script này.
