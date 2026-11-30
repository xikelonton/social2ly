# 2ly Social Marketing Hub

Hệ thống marketing tập trung cho các website voucher **2ly.vn**, **voucher-highlands.com.vn** và **voucherhighlands.com.vn**. Đặc tả chính thức: [2ly-marketing-hub-DEV-SPEC.md](2ly-marketing-hub-DEV-SPEC.md).

**Phiên bản 1.0.0 (M1–M4), chờ PO nghiệm thu.** Hệ thống gồm:
- Quản trị website, brand và voucher: nhập tay, CSV, AccessTrade; có xác minh và revision.
- Groups/Channels kèm bước xác minh nội quy.
- Campaign, nội dung template có kiểm tra dữ kiện, banner, phê duyệt, lịch đăng.
- Publish Queue để đăng thủ công.
- Xuất bản Page/Telegram qua API chính thức, **mặc định tắt** (`PUBLISH_MODE=off`).
- Tracking UTM và redirect; đơn affiliate (AccessTrade, CSV, webhook); analytics; thông báo; audit.

Kết quả kiểm thử và giới hạn: [docs/PROGRESS.md](docs/PROGRESS.md). Kế hoạch kênh và lịch đăng: [docs/MARKETING_PLAN.md](docs/MARKETING_PLAN.md).

## Nguyên tắc an toàn
- Không có dữ liệu voucher giả trong production. Seed demo chỉ chạy khi `APP_ENV` là development/test/demo, được gắn `is_demo` và không bao giờ đủ điều kiện xuất bản.
- Sync nguồn không bao giờ tự xác minh voucher. Xác minh bắt buộc có `evidence_ref` và người xác minh lấy từ session.
- Voucher hết hạn, chưa xác minh, stale, bị thu hồi, hoặc thuộc website đang tắt thì không đủ điều kiện xuất bản.
- Không tự động hóa Facebook, không crawl nhóm, không lưu cookie phiên. Nhóm Facebook luôn do người vận hành tự đăng.
- Nhóm hoặc kênh chưa xác minh bị khóa. Mặc định không có xuất bản tự động (`PUBLISH_MODE=off`). Timeout sau khi gửi được ghi là UNKNOWN và không bao giờ tự đăng lại.
- Analytics chỉ dùng số liệu thật (click đã lọc bot, chỉ tính đơn approved); không hiển thị doanh thu giả định.

## Kiến trúc
React + TypeScript + Vite (`frontend/`) → Nginx (`web`) → FastAPI (`api`) → MariaDB 11.4. Redis dùng làm broker cho Celery `worker` và `beat` (chỉ chạy một beat). Job được đưa vào hàng đợi qua outbox nằm trong cùng transaction với thay đổi nghiệp vụ.

```
backend/app/{api,core,models,services,connectors,workers}   backend/alembic   backend/tests/{unit,integration}
frontend/src/{pages,components,api,types}                   configs/   deploy/nginx/   docs/   scripts/
```

## Chạy nhanh trên Ubuntu (Docker Compose)
```bash
cp .env.example .env && chmod 600 .env     # điền MARIADB_PASSWORD, MARIADB_ROOT_PASSWORD, SESSION_SECRET
docker compose config >/dev/null
docker compose up -d --build
docker compose run --rm api python -m app.cli load-websites --file /configs/websites.example.yaml
ADMIN_PASSWORD='<mật khẩu ≥12 ký tự>' docker compose run --rm -e ADMIN_PASSWORD api python -m app.cli create-admin --email <email>
./scripts/smoke-test.sh
```
Truy cập qua `http://127.0.0.1:8080` (dùng SSH tunnel nếu ở máy khác), hoặc qua HTTPS sau khi cấu hình [deploy/nginx](deploy/nginx/social.2ly.vn.conf). Chi tiết triển khai, backup và rollback: [docs/OPERATIONS.md](docs/OPERATIONS.md).

## Phát triển local
```bash
# Backend
cd backend && python -m venv .venv && . .venv/bin/activate     # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
alembic upgrade head                        # mặc định SQLite ./dev.db, APP_ENV=development
python -m app.cli load-websites --file ../configs/websites.example.yaml
python -m app.cli create-admin --email admin@example.com
uvicorn app.main:app --reload --port 8000   # Swagger: http://localhost:8000/api/v1/docs

# Frontend
cd frontend && npm install && npm run dev   # http://localhost:5173 (proxy /api → :8000)
```

## Kiểm thử
```bash
cd backend && pytest -p no:logging && ruff check app tests                 # unit + integration (SQLite)
docker compose -f compose.test.yaml run --rm --build tests                 # cùng bộ test trên MariaDB + Redis thật
docker compose -f compose.test.yaml down -v
cd frontend && npm run typecheck && npm test && npm run build
```

## Tài liệu
[API](docs/API.md) · [OpenAPI](docs/openapi.json) · [Vận hành](docs/OPERATIONS.md) · [Bảo mật](docs/SECURITY.md) · [Quyết định & blockers](docs/DECISIONS.md) · [Kế hoạch kênh](docs/MARKETING_PLAN.md) · [Tiến độ](docs/PROGRESS.md) · [Changelog](CHANGELOG.md)

Prototype v0.1.0 được giữ tại `legacy/v0.1.0/` để tham khảo. Không triển khai prototype này.
