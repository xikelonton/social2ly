# Changelog

Định dạng theo [Keep a Changelog](https://keepachangelog.com/vi/1.1.0/), phiên bản theo SemVer.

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
