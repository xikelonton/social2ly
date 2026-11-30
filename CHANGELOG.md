# Changelog

Định dạng theo [Keep a Changelog](https://keepachangelog.com/vi/1.1.0/), phiên bản theo SemVer.

## [1.0.1] - 2026-11-30 — Hardening: hiệu năng & bảo mật phụ thuộc

### Added
- `backend/scripts/perf_check.py`: kiểm tra tải ở quy mô pilot (spec §13). Seed 3 website, 50 kênh, 1.000 voucher, 10.000 bài, 50.000 click, 2.000 đơn vào DB **test**; chạy uvicorn thật với 10 client đồng thời. Script từ chối chạy nếu DB không phải DB test.
- Cache analytics qua Redis (`ANALYTICS_CACHE_SECONDS`, mặc định 60s); màn hình có ghi chú về độ trễ số liệu.
- Migration 0005: index `posts(scheduled_at)` phục vụ calendar.

### Changed
- `GET /posts` chỉ tính guard cho từng bài khi gọi với `with_guard=true` (các trang Approval, Posts, Campaign có truyền tham số này). Global pause chỉ đọc một lần mỗi request. `GET /calendar` trả về model gọn `CalendarItem` (không có nội dung bài).
- Analytics: chỉ join bảng khi filter cần đến; breakdown xếp hạng trước rồi chỉ tính KPI cho top N (`limit`, mặc định 200).
- API chạy 3 worker uvicorn (`API_WORKERS`).
- Nâng `react-router-dom` 6.30.6 → 7.18.5: vá 2 cảnh báo moderate; `npm audit --omit=dev` báo 0 lỗ hổng.

### Performance (MariaDB, Docker Desktop laptop, 10 client đồng thời)
- p95 tổng giảm từ 8.624 ms xuống **228 ms** (mục tiêu < 500 ms). `/calendar` (1.000 bài/tuần, 180 KB) mất 50–70 ms khi gọi tuần tự nhưng khoảng 1 s khi chạy song song trên laptop. Cần đo lại trên staging.

## [1.0.0] - 2026-11-30 — Milestones 2–4 (cần PO nghiệm thu)

### Added — M2 (nội dung & quy trình)
- Migration 0002: destinations, templates, campaigns, media, posts, approvals, tracking_links, click_events; thêm `vouchers.affiliate_url` và `source_provider`.
- Groups/Channels: nhập tay URL nhóm, Page hoặc Telegram. Kênh mới ở trạng thái `unverified` và bị khóa cho tới khi được xác minh kèm nội quy và bằng chứng. Thu hồi quyền sẽ hủy các bài đang chờ.
- Campaign có phân bổ theo website và generate draft: mỗi ưu đãi (offer_key) chỉ có một bài trên mỗi nhóm, dù có ở nhiều domain. Chọn website theo trọng số; 2 site Highlands chỉ nhận brand Highlands. Lịch đề xuất theo slot giờ VN.
- Content engine chỉ dùng template (miễn phí) cùng validator dữ kiện: bắt buộc disclosure, đúng link, đúng hạn dùng, không có con số ngoài dữ kiện, không có claim chính thức hay khan hiếm giả.
- Banner Pillow 1080×1080 và 1080×1350, font DejaVu (hỗ trợ tiếng Việt), lưu trên volume media.
- State machine bài đăng từ DRAFT đến MANUAL_REPORTED. Guard được chạy lại ở mọi bước. Sửa nội dung làm mất duyệt. Mặc định không được tự duyệt bài mình tạo. Voucher thay đổi thì bài liên quan quay về DRAFT.
- Group Assistant thủ công (copy, tải banner, mở nhóm, nhập permalink đúng nhóm), phân biệt bằng chứng `self_reported` và `verified`. Calendar API.
- Tracking: UTM theo từng bài; redirect `/r/{slug}` (tùy chọn) có kiểm tra lại allowlist và lọc bot.
- Adapter AccessTrade `offers_informations`.
- Frontend: Groups/Channels, Campaigns + wizard generate, Posts, Approval, Calendar, Publish Queue.

### Added — M3 (xuất bản)
- publish_attempts, notifications, token kênh được mã hóa và chỉ ghi qua API.
- Provider Telegram Bot API và Facebook Page (Graph API), cùng provider mock. `PUBLISH_MODE` off|mock|live; mặc định off (fail closed), mock bị cấm ở production.
- Publisher chạy qua outbox: claim một lần, chạy lại guard ngay trước khi gọi provider, không giữ transaction trong lúc gọi bên ngoài. Retry có giới hạn và tôn trọng Retry-After chỉ khi chắc chắn bài chưa đăng. Timeout hoặc 5xx → UNKNOWN và cần đối soát. 401/403 → tạm dừng kênh và gửi cảnh báo.
- API retry, reconcile, pause/resume, kiểm tra token; thông báo về voucher và token sắp hết hạn, bài chờ đăng thủ công, lỗi đăng.

### Added — M4 (affiliate & analytics)
- affiliate_orders kèm lịch sử append-only: upsert idempotent, bỏ qua cập nhật đến muộn, approved→rejected = reversed.
- Polling `order-list` AccessTrade, import CSV, webhook chung ký HMAC (chống replay).
- Analytics: summary, chi tiết theo bài, website và kênh (click đã lọc bot, chỉ tính doanh thu từ đơn approved, EPC, ROI, CTR = N/A). Gợi ý phân bổ chỉ khi đủ mẫu. Export CSV chống formula injection. Tự xóa click cũ theo thời hạn lưu.
- GitHub Actions CI: lint, test trên SQLite và MariaDB, frontend, audit (chỉ báo cáo), build image.
- Tài liệu: MARKETING_PLAN (kế hoạch kênh và lịch đăng), API, OPERATIONS, SECURITY, DECISIONS (D14–D28).

### Fixed
- PATCH roles của user vi phạm unique constraint (do INSERT trước DELETE).
- nginx container web chưa proxy `/r/` (link tracking rơi vào SPA).
- Header CSP bị mất ở các location có `add_header` riêng.

### Not implemented (đã ghi trong PROGRESS)
- Video (M16), SEO/GSC (M17), GA4 Data API, provider OpenAI/Ollama, A/B biến thể nội dung.

## [0.2.0] - 2026-11-30 — Milestone 1
Viết lại toàn bộ prototype v0.1.0 theo kiến trúc trong spec §3. Chưa có chức năng đăng bài nào.

### Added
- Backend FastAPI + SQLAlchemy 2 + Alembic, migration `0001` (users, user_roles, refresh_tokens, websites, brands, vouchers, voucher_revisions, audit_logs, jobs, outbox, idempotency_keys, system_settings). Timestamp UTC lưu dạng `DATETIME(6)`, toàn bộ utf8mb4.
- Auth: Argon2id, access JWT ngắn hạn + refresh token rotation (cookie HttpOnly/SameSite=Strict, phát hiện token bị dùng lại), rate limit login, RBAC 5 vai trò, một user có thể kiêm nhiều vai trò, quản lý user.
- Websites: CRUD có optimistic lock, domain allowlist, timezone, weight, adapter, alias/canonical. Website bị tắt sẽ không nhận job mới.
- Brands CRUD.
- Vouchers: nhập tay, CSV (preview/commit, báo lỗi theo dòng, all-or-nothing), sync qua API nguồn. Có dedup theo `(website_id, external_id)` và `offer_key` xuyên domain. Có revision kèm hash, verify (bắt buộc evidence), revoke, tự đánh dấu `expired`, stale TTL, và danh sách `eligibility` cho biết lý do chưa đủ điều kiện xuất bản.
- Source adapters: interface `fetch`/`normalize`/`validate`; adapter `json_api` (secret_ref, phân trang theo cursor) và `mock` (cấm dùng ở production). SSRF guard cho mọi request ra ngoài.
- Jobs + transactional outbox, Celery worker và một beat duy nhất (dispatch outbox mỗi 15 giây, đánh dấu voucher hết hạn mỗi 5 phút). Job được claim nguyên tử nên chỉ một worker chạy mỗi job.
- Audit append-only có redact secret và `request_id`. Có global emergency stop. Error envelope chuẩn. Health live/ready.
- CLI: `create-admin`, `load-websites`, `seed-demo` (bị chặn ở staging/production), `expire-vouchers`.
- Frontend React + TypeScript + Vite cho phạm vi M1.
- Docker Compose (mariadb, redis, migrate, api, worker, beat, web), `compose.test.yaml` để chạy test trên MariaDB thật, mẫu vhost Nginx HTTPS, các script backup/restore/smoke-test, `.env.example`.
- Tài liệu: API, OpenAPI, OPERATIONS, SECURITY, DECISIONS, PROGRESS.

### Changed
- Bỏ admin token chung của prototype; bỏ SQLite trong staging/production.

### Security
- Staging/production fail closed khi thiếu secret, dùng SQLite, hoặc cookie không Secure. Secret không bao giờ được lưu trong DB, audit hay log.

## [0.1.0] - 2026-11-30
- Prototype (FastAPI + SQLite một file). Chỉ dùng tham khảo, không triển khai. Lưu tại `legacy/v0.1.0/`.
