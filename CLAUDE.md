# 2ly Social Marketing Hub — trạng thái làm việc (đọc file này trước)

Spec chính thức: `2ly-marketing-hub-DEV-SPEC.md` (224 dòng). KHÔNG đọc lại toàn bộ; tra theo mục:
- §3 kiến trúc (L24-42) · §4 RBAC (L44) · §5 module M01-M18 (L47-67) · §6 schema (L69-92)
- §7 API (L94-122) · §8 sync/verify (L124-127) · §10 workflow post (L134-143) · §11 tracking (L145-148)
- §13 security (L153-157) · §14 repo/deploy (L159-177) · §15 test matrix (L179-199) · §16 milestones (L201-209)

Prototype v0.1.0 đã giải nén ở `legacy/v0.1.0/` (chỉ tham khảo; FastAPI+SQLite 1 file, admin token chung — không dùng cho production).

## Môi trường máy dev
Windows 11, Python 3.11 (có 3.14), Node 24, npm 11, Docker 29 + Compose v5 (cần bật Docker Desktop). Git đã init (branch main), CHƯA commit. Git Bash: dùng `MSYS_NO_PATHCONV=1` khi truyền đường dẫn /configs vào container. Compose build (bake) lỗi trên Windows → build bằng `docker build -t 2ly-hub-api:latest --target runtime ./backend` (test: `-t hub-test-tests --target test`), rồi `docker compose up -d --no-build`. Target deploy: Ubuntu, Docker Compose.

## Trạng thái hiện tại (cập nhật 2026-11-30)
**M1 hoàn thành code + test** — chi tiết & kết quả test thực tế: docs/PROGRESS.md. Đã push commit 820fd05 lên origin main (github.com/xikelonton/social2ly). Chờ PO nghiệm thu.
- Backend: `cd backend && .venv/Scripts/python -m pytest -p no:logging` (89 pass), `.venv/Scripts/ruff check app tests`.
- Frontend: `cd frontend && npm run typecheck && npm test && npm run build` (42 pass).
- Stack local `hub` có thể đang chạy: web http://127.0.0.1:18091 (18080 bị process khác chiếm). `.env` local gitignored; admin test local tạo bằng `app.cli create-admin` (mật khẩu không ghi vào repo). Dừng: `docker compose down` (`-v` xóa DB).
- Tiếp theo: M2 (xem "Bước tiếp theo" trong docs/PROGRESS.md và plan trong docs/DECISIONS.md).

## Quy tắc bắt buộc (tóm tắt)
- Không voucher giả trong production; seed demo tách riêng, `is_demo`, script từ chối chạy khi APP_ENV=production.
- Không tự đăng bài thật; provider production fail-closed khi chưa cấu hình; không tự động hóa Facebook.
- Không ghi "passed" nếu chưa chạy test. Cập nhật README.md, CHANGELOG.md, docs/PROGRESS.md sau mỗi milestone.
