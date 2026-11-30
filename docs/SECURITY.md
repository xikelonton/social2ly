# Security (trạng thái M1)

## Đã triển khai
- **Auth**: mật khẩu băm Argon2id (tối thiểu 12 ký tự). Access JWT HS256 sống 15 phút, client giữ trong bộ nhớ. Refresh token ngẫu nhiên 48 byte, chỉ lưu SHA-256 trong DB, xoay vòng mỗi lần dùng. Token cũ bị dùng lại thì cả family bị thu hồi. Cookie HttpOnly/Secure/SameSite=Strict, path hẹp. Hai endpoint dùng cookie (`/auth/refresh`, `/auth/logout`) bắt buộc header `X-Requested-With`, chống CSRF. Login bị rate limit qua Redis (fallback in-memory). Lỗi login không tiết lộ email có tồn tại hay không; có dummy hash để chống đo thời gian.
- **RBAC phía server** trên mọi endpoint. Mỗi request đều đọc lại trạng thái user, nên vô hiệu hóa user có hiệu lực ngay. Không dùng admin token chung như prototype.
- **Fail closed**: staging/production từ chối khởi động nếu thiếu `SESSION_SECRET` (≥32 ký tự), dùng SQLite, hoặc `COOKIE_SECURE=false`. Production cấm mock adapter. Swagger bị tắt ở production.
- **SSRF / egress** ([app/core/netguard.py](../backend/app/core/netguard.py)): chỉ cho phép HTTPS, port 443, host trong allowlist của website. Từ chối URL chứa userinfo hoặc IP literal. Mọi IP phân giải ra phải là IP công khai. Redirect được tự xử lý và kiểm tra lại từng bước. Header xác thực chỉ gửi tới host gốc. Có giới hạn kích thước response, timeout và số lần retry; tôn trọng `Retry-After`.
- **Secrets**: DB chỉ lưu tên (`secret_ref`). Giá trị đọc từ `/run/secrets/<NAME>` (mount read-only) hoặc từ biến môi trường. Tên secret bị giới hạn ký tự để chống path traversal. API từ chối `config_json` có khóa giống secret.
- **Audit append-only**: không có code path nào sửa hoặc xóa audit. Khóa có dạng password/token/secret/key bị redact. Mỗi bản ghi lưu `request_id`.
- **Validation**: Pydantic phía server; ORM tham số hóa; schema PATCH voucher có `extra=forbid` nên client không tự gán được `status`/`verified_*`. URL voucher phải thuộc domain của website.
- **Logs**: JSON có cấu trúc kèm `request_id`. Handler lỗi validation không trả lại giá trị input.
- **Container**: chạy user không phải root, filesystem read-only, `no-new-privileges`. DB và Redis không publish port. Web chỉ bind `127.0.0.1`; TLS kết thúc ở Nginx host (HSTS, rate limit login).
- **Web**: CSP chặt (`script-src 'self'`), `X-Frame-Options: DENY`, `nosniff`. API trả `Cache-Control: no-store`.

## Rủi ro còn lại / việc tiếp theo
- DNS rebinding giữa bước kiểm tra IP và lúc kết nối: hiện chưa pin IP. Giảm thiểu bằng allowlist host cụ thể; nếu bật fetch tự động, nên thêm egress firewall ở tầng hạ tầng.
- `ENCRYPTION_KEY` sẽ dùng ở M3 để mã hóa token provider; M1 chưa lưu token provider nào.
- Chưa có CI dependency scan (đặt cho M4). Có thể chạy tay `pip-audit` và `npm audit`.
- Rate limit in-memory chỉ đúng khi chạy một process (dev). Production dùng Redis.
