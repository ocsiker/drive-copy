# Cài đặt "Chép vào Drive của tôi" (bản 0.1)

## 1. Cài extension
1. Giải nén file zip vào một thư mục cố định (đừng xóa thư mục này sau khi cài).
2. Mở `chrome://extensions` (Chrome) hoặc `vivaldi://extensions` (Vivaldi).
3. Bật **Developer mode**, bấm **Load unpacked** và chọn thư mục `extension`.
4. Kiểm tra ID của extension là `blmbpmceoblibmgigdkkednddodhibbo`.

## 2. Tạo Client ID (làm một lần, dùng cho cả hai trình duyệt)
1. Mở https://console.cloud.google.com/auth/overview/personal bằng tài khoản Google có Drive nhận bản sao.
2. Chọn loại ứng dụng **Web application**.
3. Ở phần Authorized redirect URIs, dán đúng dòng này, gồm cả dấu / ở cuối:
   `https://blmbpmceoblibmgigdkkednddodhibbo.chromiumapp.org/`
4. Tạo xong, chép **Client ID**. Extension không cần Client secret, đừng gửi secret cho ai.
5. Mở https://console.cloud.google.com/apis/library/drive.googleapis.com, chọn đúng dự án vừa tạo (tên mặc định là `personal-mode-app`) rồi bấm **Enable**.

## 3. Chép thử
1. Bấm biểu tượng extension, dán Client ID vào phần cài đặt và bấm **Lưu**.
2. Dán link một file được chia sẻ, bấm **Tạo bản sao** và đăng nhập Google.
3. Bản sao nằm ở thư mục gốc của Drive của tôi.

Extension xin quyền Drive đầy đủ, vì cần đọc được link chia sẻ bất kỳ. Nó chỉ gửi yêu cầu tới Google.

## Nếu gặp lỗi
- `redirect_uri_mismatch`: dòng URI ở bước 2.3 chưa khớp hoàn toàn.
- `client_user_mismatch`: bạn đang đăng nhập bằng tài khoản khác với tài khoản đã tạo Client ID.
- "Google Drive API chưa được bật": làm lại bước 2.5, đợi vài phút rồi thử lại.
