# Vận hành & triển khai (Ubuntu + Docker Compose)

> Chưa kiểm tra tài nguyên VPS/DNS thực tế (blocker spec §18). Luôn triển khai **staging trước**. Không deploy production tự động khi chưa được duyệt.

## 1. Chuẩn bị
```bash
sudo apt-get install -y docker.io docker-compose-v2   # hoặc Docker CE + compose plugin
git clone <repo> /opt/2ly-marketing-hub && cd /opt/2ly-marketing-hub
cp .env.example .env && chmod 600 .env
# Điền MARIADB_PASSWORD, MARIADB_ROOT_PASSWORD, SESSION_SECRET (openssl rand -hex 32)
mkdir -p secrets && chmod 700 secrets          # secret file cho adapter, ví dụ secrets/SOURCE_API_2LY
cp configs/websites.example.yaml configs/websites.yaml   # chỉnh sửa nếu cần
```

## 2. Build và khởi chạy
```bash
docker compose config >/dev/null            # kiểm tra cú pháp và biến bắt buộc
docker compose build
docker compose up -d                         # migrate chạy một lần, sau đó api/worker/beat/web
docker compose run --rm api python -m app.cli load-websites --file /configs/websites.yaml
ADMIN_PASSWORD='<mật khẩu mạnh>' docker compose run --rm -e ADMIN_PASSWORD api python -m app.cli create-admin --email <email-admin>
./scripts/smoke-test.sh
```
`beat` chỉ được chạy **một** instance. Không dùng `--scale` cho service này.

## 3. HTTPS (sau khi owner xác nhận DNS)
Xem [deploy/nginx/social.2ly.vn.conf](../deploy/nginx/social.2ly.vn.conf). Không sửa vhost hiện có của các website voucher.

## 4. Backup / restore
- Cron hằng ngày: `15 2 * * * cd /opt/2ly-marketing-hub && ./scripts/backup.sh >> backups/backup.log 2>&1` (giữ 14 ngày). Nên copy thêm ra nơi lưu trữ ngoài máy chủ.
- Restore: `./scripts/restore.sh backups/hub-<ts>.sql.gz` (yêu cầu gõ xác nhận; dừng api/worker/beat trong lúc restore). Định kỳ test restore trên staging. Mục tiêu RPO 24h, RTO 4h.

## 5. Cập nhật và rollback
```bash
export HUB_TAG=$(git rev-parse --short HEAD)
./scripts/backup.sh
docker compose build && docker compose up -d     # migrate chạy trước api
./scripts/smoke-test.sh
```
Rollback: đặt `HUB_TAG=<tag trước>` rồi chạy `docker compose up -d`. Nếu migration mới không tương thích ngược: `docker compose run --rm migrate alembic downgrade <rev>`, hoặc restore bản backup vừa tạo. Chỉ làm sau khi đã có kế hoạch rollback.

## 6. Vận hành hằng ngày
- Dashboard: kiểm tra voucher sắp hết hạn, website có lỗi sync, voucher `stale`.
- Dừng khẩn cấp: Settings → Global stop (bắt buộc nhập lý do, có audit), hoặc gọi `PUT /api/v1/settings/global-stop`.
- Log: `docker compose logs -f api worker beat` (định dạng JSON, có `request_id`).
- Health: `/health/live`, `/health/ready`.

## 7. Demo / staging
`APP_ENV=demo` cho phép `python -m app.cli seed-demo`. Voucher demo có `is_demo=true` và tiêu đề "Ưu đãi mẫu - không xuất bản". Voucher demo không bao giờ đủ điều kiện xuất bản; lệnh seed từ chối chạy khi `APP_ENV` là staging/production.

## 8. Chạy test integration với MariaDB thật
```bash
docker compose -f compose.test.yaml run --rm --build tests
docker compose -f compose.test.yaml down -v
```
Trên Windows/Docker Desktop, Compose (bake) có thể báo lỗi `--allow=fs.read`. Khi đó build trực tiếp: `docker build --target test -t hub-test-tests ./backend`, rồi chạy lệnh `run` ở trên không kèm `--build`.
