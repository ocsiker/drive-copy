# Cài đặt "Chép vào Drive của tôi" (bản 0.3)

## 1. Cài extension
1. Giải nén file zip vào một thư mục cố định (đừng xóa thư mục này sau khi cài).
2. Mở `chrome://extensions` (Chrome) hoặc `vivaldi://extensions` (Vivaldi).
3. Bật **Developer mode**, bấm **Load unpacked** và chọn thư mục `extension`.
4. Kiểm tra ID của extension là `blmbpmceoblibmgigdkkednddodhibbo`.

## 2. Tạo Client ID (làm một lần, dùng cho cả hai trình duyệt)
1. Mở [trang Personal của Google Cloud](https://console.cloud.google.com/auth/overview/personal) bằng tài khoản Google có Drive nhận bản sao.
2. Chọn loại ứng dụng **Web application**.
3. Ở phần Authorized redirect URIs, dán đúng dòng này, gồm cả dấu / ở cuối:
   `https://blmbpmceoblibmgigdkkednddodhibbo.chromiumapp.org/`
4. Tạo xong, chép **Client ID**. Extension không cần Client secret, đừng gửi secret cho ai.
5. Mở [trang Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com) và chọn đúng dự án vừa tạo (tên mặc định là `personal-mode-app`) rồi bấm **Enable**.

## 3. Chép thử
1. Mở một trang web bất kỳ, bấm biểu tượng extension để hiện hộp thoại, dán Client ID vào phần cài đặt và bấm **Lưu**.
2. Dán link file hoặc thư mục được chia sẻ, chọn nơi lưu bằng nút **Đổi**, bấm **Tạo bản sao** và đăng nhập Google.
3. Khi chép xong, bấm **Mở trong Drive** để xem bản sao.

Lượt chép chạy nền, nên bạn có thể đóng hộp thoại hoặc chuyển trang. Đừng đóng trình duyệt.

## Các tính năng
- **Nhiều link:** dán mỗi dòng một link. Nhấn Enter để chép, Shift+Enter để xuống dòng.
- **Tự điền link:** nếu bạn mở hộp thoại khi đang ở trang của một file hoặc thư mục trên Drive, link được điền sẵn.
- **Xem trước và chọn file:** xem số file, dung lượng, chỗ trống còn lại và bỏ chọn file không cần. Nếu Drive không đủ chỗ, bước này tự hiện ra.
- **Chép tiếp:** chạy lại cùng link với cùng nơi lưu, extension chỉ chép phần còn thiếu. File chép bằng bản trước 0.3 không được nhận ra. File nguồn đã sửa sau khi chép cũng không được chép lại. Muốn có bản sao mới hoàn toàn, bỏ chọn **Bỏ qua file đã chép trước đó**.

## Phím tắt
Extension không đặt sẵn phím nào. Mở hộp thoại, vào mục **Phím tắt**, bấm vào ô rồi nhấn tổ hợp phím bạn muốn. Nhấn Backspace để xóa. Phím `Esc` luôn đóng hộp thoại, lượt chép vẫn chạy.

Nếu nhấn mà ô không đổi, tổ hợp đó đang bị trình duyệt hoặc ứng dụng khác chiếm, hãy chọn tổ hợp khác.

Phím tắt chỉ chạy khi bạn đang ở một trang web, không chạy ở trang nội bộ của trình duyệt như `chrome://extensions`.

Extension xin quyền Drive đầy đủ, vì cần đọc được link chia sẻ bất kỳ. Nó chỉ gửi yêu cầu tới Google.

## Nếu gặp lỗi
- `redirect_uri_mismatch`: dòng URI ở bước 2.3 chưa khớp hoàn toàn.
- `client_user_mismatch`: bạn đang đăng nhập bằng tài khoản khác với tài khoản đã tạo Client ID.
- "Google Drive API chưa được bật": làm lại bước 2.5, đợi vài phút rồi thử lại.

## Cập nhật lên bản mới
Giải nén bản mới, chép đè lên thư mục `extension` cũ, rồi bấm nút tải lại (Reload) ở thẻ của extension trong trang quản lý extension. Client ID đã lưu vẫn còn. Các tab đang mở cần tải lại (F5) thì phím tắt mới chạy.
