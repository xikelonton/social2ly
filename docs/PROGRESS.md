# Tiến độ & kết quả kiểm thử

## Milestone 1 — 2026-11-30 — trạng thái: hoàn thành code, chờ PO nghiệm thu

Gate M1 (spec §16):
- **3 domain đã cấu hình**: đạt. Nạp từ `configs/websites.example.yaml` (tỷ trọng 60/20/20); có test và đã chạy E2E.
- **Demo không publish**: đạt. Voucher demo luôn có lý do `demo_never_published`; `seed-demo` bị từ chối ở staging/production; có test.
- **Test source + expiry**: đạt. Xem các test sync/expiry/stale bên dưới.

### Kết quả kiểm thử thực tế (đã chạy, không suy đoán)
| Bộ test | Môi trường | Kết quả |
|---|---|---|
| Backend unit + integration (`pytest`) | Windows, Python 3.11, SQLite | **89 passed** (87 nghiệp vụ + 2 migration) |
| Cùng bộ test | Docker, Python 3.12, **MariaDB 11.4 + Redis 7.4** (`compose.test.yaml`) | **87 passed** (lần chạy đầy đủ cuối) + **2 passed** test migration chạy riêng |
| Lint (`ruff check app tests`) | — | Sạch |
| Frontend `typecheck` / `vitest` / `build` | Node 24 | Không lỗi / **42 passed** / build OK (JS 76 kB gzip) |
| E2E qua API trên stack Compose thật (mariadb, redis, migrate, api, worker, beat) | Docker Desktop | Đạt: login, `/me`, 3 website, tạo + verify voucher, sync qua outbox → Celery worker (job `succeeded`, tạo 1 voucher), global stop chặn eligibility, audit không chứa mật khẩu |
| `scripts/smoke-test.sh` qua container `web` | Docker Desktop | **7/7 PASS** (web, live, ready db+redis, 401, openapi, 404, đúng 1 beat). CSP và X-Frame-Options có trên `/` và `/assets/`, SPA route trả 200 |

Đối chiếu ma trận test spec §15 (phần thuộc M1):
- **Voucher hết hạn / chưa xác minh / stale bị chặn**: có test. Nằm trong `eligibility_reasons`; việc chặn ở bước lên lịch/xuất bản sẽ nối vào ở M2/M3.
- **Source đổi sau khi duyệt → hủy hiệu lực**: có test. Voucher bị hủy xác minh; phần hủy approval của post thuộc M2.
- **Hai worker cùng nhận một job → chỉ một bên claim được**: có test, chạy trên cả SQLite và MariaDB.
- **Sai timezone / expiry → 422 hoặc chuẩn hóa về UTC**: có test.
- **Token / secret thiếu → fail closed, không ghi secret**: có test (adapter `json_api` thiếu `secret_ref`; config chứa secret bị từ chối).
- **URL ngoài allowlist hoặc trỏ vào mạng nội bộ → chặn SSRF**: có test (netguard: redirect, IP literal, IP nội bộ, userinfo, port).
- **Sai quyền → 403**: có test (ma trận RBAC).
- **API trả 429 → tôn trọng Retry-After, retry có giới hạn**: có test (fetch nguồn).
- **Demo mode → không publish thật**: có test.

### Bug phát hiện nhờ test trên MariaDB thật (đã sửa)
- MariaDB `DATETIME` mặc định cắt micro-giây. Hậu quả: mỗi lần sync đều coi voucher là "đã thay đổi", sinh revision giả và tự hủy xác minh. Đã sửa bằng `DATETIME(6)` (D8).

### Chức năng chưa hoàn thành / giới hạn còn lại
- **Chưa có post, nên chưa có xuất bản**: group/destination, campaign, template/banner, approval, calendar, UTM/tracking thuộc **M2**. Fanpage/Telegram/Group Assistant thuộc **M3**. Analytics/affiliate/GA4 thuộc **M4**.
- Chưa có adapter nguồn thật cho 3 website: chưa có API hay schema (blocker §18). Hiện dùng nhập tay/CSV; adapter `json_api` sẵn sàng khi chủ site cung cấp API.
- Chưa có adapter WordPress (D12).
- Dashboard tính cảnh báo link phía client trên mẫu tối đa 100 voucher; chưa có endpoint tổng hợp riêng.
- `react-router` v6 còn 2 cảnh báo mức moderate (open redirect qua backslash; một lỗi chỉ ảnh hưởng SSR). Đã giảm rủi ro bằng cách chỉ chấp nhận redirect trong app. Cần cân nhắc nâng lên v7.
- Chưa có CI pipeline và dependency scan (dự kiến M4).
- Chưa test backup/restore trên staging thật. Script đã có nhưng chưa chạy được trên Ubuntu.
- `docker compose build` (bake) lỗi trên Windows/Docker Desktop. Đã có cách khắc phục trong OPERATIONS.md §8. Chưa kiểm chứng trên Ubuntu.
- Chưa có ảnh chụp UI (chưa chạy trình duyệt tự động trong phiên này).
- Đã commit `820fd05` và push lên `origin/main`. Chưa có CI.

### Bước tiếp theo (M2)
Destinations/group rules và thu hồi quyền; campaign + phân bổ; template nội dung + validator facts; banner Pillow 1080×1080/1350; approval theo `content_hash`; calendar (lưu UTC, hiển thị giờ VN); tracking link/UTM chống open redirect; dedup `offer_key` xuyên domain trong transaction.
