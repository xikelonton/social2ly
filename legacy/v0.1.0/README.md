# 2ly Marketing Hub v0.1.0
MVP nội bộ, SQLite + FastAPI + giao diện HTML, chưa tích hợp API website hoặc Facebook. Không có dữ liệu voucher giả. Nhập voucher đã kiểm chứng, xác nhận nhóm cho phép affiliate, tạo bản nháp, duyệt và đăng thủ công. Lịch là thời điểm dự kiến, không tự gửi thông báo. UTM theo nhóm; chưa đo đơn hàng.

## Ubuntu
```bash
cp .env.example .env
# thay ADMIN_TOKEN bằng chuỗi ngẫu nhiên dài (openssl rand -hex 32)
docker compose up -d --build
```
Mở http://localhost:8088 qua SSH tunnel `ssh -L 8088:127.0.0.1:8088 user@server` nếu cài từ xa. Không mở port ra internet; nếu dùng Nginx cần HTTPS và kiểm soát truy cập. Nhập token trên giao diện. Sao lưu volume SQLite. Không đưa .env lên Git.

## Local
`pip install -r requirements.txt` rồi `ADMIN_TOKEN=your-secret uvicorn app:app --port 8088` (Linux). API docs tại /docs.

## Giới hạn
Chưa có React/MariaDB/Redis, đồng bộ API, scheduler worker, banner, AI, GA4 hay affiliate. Chưa có chức năng sửa/xóa dữ liệu, hủy lịch hoặc thu hồi xác nhận; chỉ dùng thử nội bộ. Xác minh thủ công lại voucher và nội quy trước khi đăng. Không tự động thao tác tài khoản Facebook. Không coi xác nhận đã đăng là chứng cứ từ Facebook. Ba tên miền cấu hình theo yêu cầu, chưa xác minh tên miền thứ ba hoạt động.
