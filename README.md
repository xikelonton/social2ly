# 2ly Social Marketing Hub

Hệ thống marketing tập trung cho các website voucher **2ly.vn**, **voucher-highlands.com.vn** và **voucherhighlands.com.vn**. Đặc tả chính thức: [2ly-marketing-hub-DEV-SPEC.md](2ly-marketing-hub-DEV-SPEC.md).

**Phiên bản 0.2.0, Milestone 1.** Đã có: quản trị website, brand, voucher (nhập tay/CSV/API nguồn, xác minh, thu hồi, revision), auth/RBAC, audit, job queue. Hệ thống **chưa đăng bài** lên bất kỳ kênh nào: group/campaign/nội dung/lịch/xuất bản thuộc M2–M3. Xem tiến độ tại [docs/PROGRESS.md](docs/PROGRESS.md).

## Nguyên tắc an toàn
- Không có dữ liệu voucher giả trong production. Seed demo chỉ chạy khi `APP_ENV` là development/test/demo, được gắn `is_demo` và không bao giờ đủ điều kiện xuất bản.
- Sync nguồn không bao giờ tự xác minh voucher. Xác minh bắt buộc có `evidence_ref` và người xác minh lấy từ session.
- Voucher hết hạn, chưa xác minh, stale, bị thu hồi, hoặc thuộc website đang tắt thì không đủ điều kiện xuất bản.
- Không tự động hóa Facebook, không crawl nhóm, không lưu cookie phiên.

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
[API](docs/API.md) · [OpenAPI](docs/openapi.json) · [Vận hành](docs/OPERATIONS.md) · [Bảo mật](docs/SECURITY.md) · [Quyết định & blockers](docs/DECISIONS.md) · [Tiến độ](docs/PROGRESS.md) · [Changelog](CHANGELOG.md)

Prototype v0.1.0 được giữ tại `legacy/v0.1.0/` để tham khảo. Không triển khai prototype này.
