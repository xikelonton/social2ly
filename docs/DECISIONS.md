# Decisions, plan & blockers

## Implementation plan
**M1 (ngày 1–7)** — Gate: 3 domain cấu hình; demo không publish; test source + expiry.
1. Skeleton repo theo spec §14; `git init`.
2. Backend: FastAPI + Pydantic v2 + SQLAlchemy 2 + Alembic; config qua env; middleware request_id; lỗi chuẩn `{code,message,request_id,details}`; phân trang page/page_size ≤ 100.
3. Migration 0001 (chỉ bảng M1): users, user_roles, refresh_tokens, websites, brands, vouchers, voucher_revisions, audit_logs, jobs, outbox, idempotency_keys, system_settings.
4. Auth: Argon2id; access JWT 15 phút (header Bearer) + refresh token rotation trong cookie HttpOnly/Secure/SameSite=Strict, lưu hash, phát hiện tái sử dụng theo family; rate limit login (Redis, fallback in-memory khi test). `/auth/login|logout|refresh`, `/me`.
5. RBAC server-side: admin, editor, reviewer, operator, analyst; nhiều role/user.
6. Websites CRUD (PATCH có `version` optimistic lock), allowlist domain, timezone, enabled, weight, canonical_website_id, adapter_type; tắt site → `/sync` 409 và voucher không đủ điều kiện.
7. Brands CRUD.
8. Vouchers: tạo tay, list/filter, detail + revisions, PATCH (cấm set verified/published), CSV import preview/commit lỗi theo dòng, `/verify` (evidence_ref bắt buộc, verified_by từ session, kiểm tra host nguồn + thời gian), `/revoke`. Thiếu expiry/nguồn → pending_review. Idempotency-Key cho create/import.
9. Source adapters (fetch/normalize/validate): manual, csv, json_api (HTTPS + host allowlist + chặn private IP/SSRF + kiểm redirect + timeout + retry bounded), mock (test/demo). `/websites/{id}/sync` → 202 + job id qua outbox → Celery worker.
10. Hàm eligibility `voucher_publishable()` (verified, site enabled, starts_at ≤ now < expires_at, không stale theo TTL 24h, không demo khi production).
11. Audit append-only, redact secret.
12. Celery worker + beat (một scheduler), outbox dispatcher.
13. Frontend React+TS+Vite: login, layout sidebar (mục M2+ disabled), Websites, Brands, Vouchers (list/detail/revision/verify/revoke/import CSV), Audit.
14. Tests: pytest (unit: normalize, validator, eligibility, SSRF guard, CSV; integration: API + RBAC trên SQLite; migrations + MariaDB qua Docker). Vitest cho frontend tối thiểu.
15. Docker Compose: api, frontend(nginx), worker, beat, mariadb, redis, migrate (one-shot); DB/Redis không expose; `deploy/nginx/` mẫu HTTPS; `.env.example` không secret; scripts backup/restore/smoke-test.
16. README, CHANGELOG, docs/PROGRESS.md (kết quả test thực tế).

**M2** group rules/destinations, campaign, template/banner (Pillow 1080x1080/1350), approval (content_hash), calendar, tracking/UTM, dedup offer_key xuyên domain.
**M3** worker/outbox publish, Fanpage + Telegram adapter (mock, fail-closed), Group Assistant thủ công, UNKNOWN/429/pause.
**M4** analytics, affiliate import/webhook, GA4 tùy chọn, hardening, backup/restore, staging readiness, E2E.

## Decisions
- D1 ID: BIGINT autoincrement mọi bảng.
- D2 Nhiều role/user: bảng `user_roles(user_id, role)` thay vì cột `users.role` đơn (spec §4 cho phép kiêm nhiều vai trò).
- D3 Auth: access JWT ngắn hạn + refresh rotation (spec §13 cho phép phương án này), tránh cần CSRF cho API.
- D4 Mọi thay đổi trường quan trọng (sync, CSV, sửa tay) → tạo revision, hủy xác minh, về `unverified` (hoặc `pending_review` nếu thiếu expiry/nguồn/landing/điều kiện). Hook `on_material_change` sẽ thu hồi approval post ở M2. Sync không bao giờ tự verify — xác minh luôn do người có evidence_ref.
- D5 Test chạy SQLite cho tốc độ; migrations kiểm tra thêm trên MariaDB trong Docker.
- D6 Prototype giữ ở `legacy/v0.1.0` để tham chiếu, viết lại hoàn toàn. Các hành vi đã test ở prototype (auth, trùng lặp, hết hạn) được giữ và mở rộng; UTM/chuyển trạng thái post thuộc M2.
- D7 `stale` chỉ áp dụng voucher có nguồn sync (adapter json_api/mock): quá TTL (mặc định 24h, override `config_json.stale_ttl_hours`) kể từ lần nguồn xác nhận cuối. Voucher nhập tay/CSV dựa vào verified_at + recheck lúc lên lịch/xuất bản (M2/M3).
- D8 Timestamp lưu UTC naive trong `DATETIME(6)` trên MariaDB (giữ micro-giây; nếu không, phát hiện thay đổi khi sync sai → revision giả). API nhận datetime phải có offset, trả UTC.
- D9 Website alias (`canonical_website_id`) không nhận voucher và không sync; không cho chuỗi alias. Domain thứ ba mặc định là site riêng `manual` cho đến khi PO xác nhận.
- D10 Voucher demo (`is_demo`) không bao giờ đủ điều kiện xuất bản (trừ APP_ENV=test cho test tự động); seed-demo bị từ chối ở staging/production.
- D11 CSV commit là all-or-nothing; dòng trùng external_id = cập nhật (tạo revision).
- D12 Không có adapter WordPress trong M1: spec yêu cầu chỉ dùng khi schema có đủ thông tin ưu đãi — chưa có dữ liệu xác nhận. Nguồn hiện tại: nhập tay/CSV; json_api sẵn sàng khi chủ site cấp API.
- D13 Compose: service `web` (nginx-unprivileged) phục vụ SPA + proxy `/api` cùng origin; Nginx host chỉ làm TLS. Không cần CORS.

## Quyết định PO 2026-11-30
- P1 `voucherhighlands.com.vn` là site riêng (không alias, không canonical).
- P2 Nguồn voucher: AccessTrade (API chính thức, adapter `accesstrade`) + internet (nhập tay/CSV với evidence URL chính thức). Không crawler web tổng quát (spec §8).
- P3 Nhóm/Page: không crawl Facebook (spec §8, §10.1). Danh sách ứng viên + quy trình xác minh thủ công trong docs/MARKETING_PLAN.md; đề xuất tạo Fanpage/Telegram riêng.

## Decisions M2
- D14 AccessTrade: `Authorization: Token <key>` từ secret_ref; `offers_informations?status=1`, phân trang page/limit (dừng khi trang rỗng hoặc < limit); `start_time/end_time` dạng ngày → hiểu theo Asia/Ho_Chi_Minh (00:00 / 23:59:59). Map `merchant` → brand qua `config_json.merchant_map`. `source_url` = offer.link (host thuộc `source_hosts`), `affiliate_url` = aff_link (host thuộc `affiliate_hosts`), `landing_url` = trang trên website mình theo `landing_url_template`.
- D15 Voucher có thêm `affiliate_url`, `source_provider`. `source_url` kiểm theo website hosts + `source_hosts`; `landing_url` luôn thuộc website (traffic về site mình — spec §11).
- D16 Chống trùng: khóa hàng destination (SELECT … FOR UPDATE) khi tạo/lên lịch post rồi kiểm tra post cùng `offer_key` trên destination trong `dedup_window_days` — chặn trùng xuyên 3 domain.
- D17 Phân bổ khi cùng offer_key có ở nhiều website: chọn website theo `allocation_json` (weighted, deterministic theo destination). Website có `allowed_brand_slugs` chỉ nhận brand đó (2 site Highlands chỉ Highlands).
- D18 Tách người duyệt: không tự duyệt bài mình tạo trừ khi `ALLOW_SELF_APPROVAL=true` (team 1 người).
- D19 Link trong bài: mặc định URL trực tiếp website + UTM (spec §11); redirect `/r/{slug}` tùy chọn theo destination (`use_redirect`), luôn validate lại đích theo allowlist (chống open redirect).
- D20 AI provider: interface + template provider mặc định (miễn phí). OpenAI/Ollama để sau (tùy chọn); validator facts áp dụng cho mọi provider.
- D21 Banner: Pillow, font DejaVu Sans (hỗ trợ tiếng Việt), không dùng logo trừ khi brand.assets_json có ảnh kèm `rights_source`.

## Blockers (cần PO) — xem spec §18
voucherhighlands.com.vn alias hay site riêng; API nguồn voucher từng site; danh sách Page/nhóm/channel + quyền Meta; affiliate network/SubID/webhook; VPS/DNS/SSL/backup.
