# 2ly Social Marketing Hub — trạng thái làm việc (đọc file này trước)

Spec chính thức: `2ly-marketing-hub-DEV-SPEC.md` (224 dòng). KHÔNG đọc lại toàn bộ; tra theo mục:
- §3 kiến trúc (L24-42) · §4 RBAC (L44) · §5 module M01-M18 (L47-67) · §6 schema (L69-92)
- §7 API (L94-122) · §8 sync/verify (L124-127) · §10 workflow post (L134-143) · §11 tracking (L145-148)
- §13 security (L153-157) · §14 repo/deploy (L159-177) · §15 test matrix (L179-199) · §16 milestones (L201-209)

Prototype v0.1.0 đã giải nén ở `legacy/v0.1.0/` (chỉ tham khảo; FastAPI+SQLite 1 file, admin token chung — không dùng cho production).

## Môi trường máy dev
Windows 11, Python 3.11 (có 3.14), Node 24, npm 11, Docker 29 + Compose v5 (cần bật Docker Desktop). Git đã init (branch main), CHƯA commit. Git Bash: dùng `MSYS_NO_PATHCONV=1` khi truyền đường dẫn /configs vào container. Compose build (bake) lỗi trên Windows → build bằng `docker build -t 2ly-hub-api:latest --target runtime ./backend` (test: `-t hub-test-tests --target test`), rồi `docker compose up -d --no-build`. Target deploy: Ubuntu, Docker Compose.

## Trạng thái hiện tại (cập nhật 2026-11-30)
User yêu cầu làm liên tục M2→M3→M4, tự duyệt theo đề xuất (docs/DECISIONS.md P1-P3, D14-D28), review sau. Commit+push origin main sau mỗi milestone.
- M1 push 820fd05; M2 backend push 1c8eb96.
- M2 frontend: XONG (65 test). M3+M4 backend: XONG (migrations 0003/0004; publisher+providers Telegram/Facebook/mock, notifications, credential mã hóa; affiliate orders + AccessTrade order-list + CSV + webhook HMAC; analytics/export/recommendations; CI .github/workflows/ci.yml). 149 test pass SQLite. Docs API/OPERATIONS/SECURITY/DECISIONS đã cập nhật M2-M4.
- ĐANG CHẠY/CHƯA: subagent frontend M3/M4 (post attempts/retry/reconcile, credential, notifications, analytics, affiliate); MariaDB run cho 149 test; chưa commit M2-frontend/M3/M4.
- CÒN LẠI: build images + full stack E2E + backup/restore test trên stack local; PROGRESS.md, CHANGELOG 1.0.0, README; export openapi; commit+push.
- Test: `cd backend && .venv/Scripts/python -m pytest -p no:logging`; MariaDB: `docker build -q --target test -t hub-test-tests ./backend && docker compose -f compose.test.yaml run --rm tests python -m pytest -p no:logging -p no:cacheprovider`.

## Quy tắc bắt buộc (tóm tắt)
- Không voucher giả trong production; seed demo tách riêng, `is_demo`, script từ chối chạy khi APP_ENV=production.
- Không tự đăng bài thật; provider production fail-closed khi chưa cấu hình; không tự động hóa Facebook.
- Không ghi "passed" nếu chưa chạy test. Cập nhật README.md, CHANGELOG.md, docs/PROGRESS.md sau mỗi milestone.
