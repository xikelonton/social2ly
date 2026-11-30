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

## Bổ sung M2–M4
- **Nội dung**: validator bắt buộc cho mọi provider. Kiểm tra: có disclosure, link đã xác thực là link duy nhất, có hạn dùng, không có con số ngoài dữ kiện nguồn, không có claim "chính thức" hay tạo khan hiếm giả. Template chỉ thay thế token đơn giản (không dùng `str.format`, nên không bị injection qua thuộc tính). Dữ liệu từ nguồn (AccessTrade) được coi là không tin cậy: loại bỏ HTML.
- **Phê duyệt**: content_hash gắn với approval; mọi thay đổi đều làm mất duyệt. Mặc định tách người tạo và người duyệt. Bằng chứng đăng thủ công phân biệt `self_reported` và `verified` (người xác minh phải khác người báo cáo).
- **Tracking**: không lưu IP hay user-agent đầy đủ, chỉ lưu cờ bot và loại thiết bị (không fingerprint). Click được xóa sau khi hết thời gian lưu. `/r/{slug}` kiểm tra lại đích theo allowlist ở mỗi lần truy cập (không có open redirect). Slug ngẫu nhiên 12 ký tự.
- **Xuất bản**: chỉ dùng API chính thức (Graph, Telegram Bot). Egress allowlist gồm `graph.facebook.com` và `api.telegram.org`. Không giữ transaction trong lúc gọi provider. Mặc định fail closed (`PUBLISH_MODE=off`). Token được mã hóa và chỉ ghi qua API; lỗi trả về được làm sạch (bot token nằm trong URL).
- **Affiliate**: webhook ký HMAC-SHA256 kèm timestamp (chống replay) và event_id duy nhất; không trừ hai lần hoa hồng; reversal có lịch sử append-only. Export CSV chống formula injection.

## Rủi ro còn lại / việc tiếp theo
- DNS rebinding giữa bước kiểm tra IP và lúc kết nối: hiện chưa pin IP. Giảm thiểu bằng allowlist host cụ thể; nếu bật fetch tự động, nên thêm egress firewall ở tầng hạ tầng.
- `ENCRYPTION_KEY` mất = không giải mã được token đã lưu (phải nhập lại token); xoay khóa cần nhập lại token cho từng kênh.
- CI có `pip-audit` và `npm audit` ở chế độ chỉ báo cáo (không chặn build); cần review kết quả.
- Đã nâng `react-router-dom` lên 7.18.5 (`npm audit --omit=dev`: 0 lỗ hổng tại 2026-11-30).
- Repo GitHub đang public: không commit secret, `.env` hay `secrets/`; nên chuyển repo sang private.
- Rate limit in-memory chỉ đúng khi chạy một process (dev). Production dùng Redis.
