# Tiến độ & kết quả kiểm thử

**Phiên bản 1.0.1 — 2026-11-30.** Đã code xong M1–M4 và kiểm thử trên môi trường local. Cần **PO nghiệm thu** và chạy thử trên staging Ubuntu.
PO yêu cầu làm liên tục, tạm duyệt theo đề xuất trong [DECISIONS.md](DECISIONS.md) (P1–P3, D1–D28) và review sau.

## Gate theo spec §16
| Milestone | Gate | Kết quả |
|---|---|---|
| M1 | 3 domain cấu hình; demo không publish; test source + expiry | Đạt (có test, đã chạy E2E) |
| M2 | Luồng từ draft đến đăng thủ công hoàn chỉnh; dedup xuyên domain | Đạt: test `test_full_draft_to_manual_flow` và E2E trên stack thật (beat thật chuyển bài sang MANUAL_READY). Cùng một ưu đãi có ở 3 domain chỉ tạo ra 1 bài cho mỗi nhóm |
| M3 | Có mock test; live test chỉ khi có quyền; xử lý đúng pause/unknown | Đạt với mock và với provider thật được mock HTTP. **Chưa live test**: chưa có Page/channel nào được cấp quyền, và `PUBLISH_MODE=off` là mặc định |
| M4 | E2E, restore, vận hành, owner sign-off | E2E (API và stack) đạt; backup/restore trên MariaDB local đạt. **Còn chờ** staging Ubuntu và owner sign-off |

## Kết quả kiểm thử thực tế (lần chạy cuối, không suy đoán)
| Bộ test | Môi trường | Kết quả |
|---|---|---|
| Backend unit + integration | Windows, Python 3.11, SQLite | **149 passed** |
| CI GitHub Actions (backend, backend-mariadb, frontend, docker) | ubuntu-24.04 | **Đạt** ở commit 8db6e57 và 45d3064 |
| Cùng bộ test | Docker, Python 3.12, MariaDB 11.4 + Redis 7.4 | **149 passed** |
| Lint `ruff check app tests` | — | Sạch |
| Frontend typecheck / vitest / build | Node 24 | Không lỗi / **100 passed** / build OK (JS 107 kB gzip) |
| Migration up/down/up và kiểm tra drift so với models | SQLite + MariaDB | Đạt |
| Nâng cấp tăng dần trên dữ liệu M1 có sẵn (0001 → 0004) | Stack Compose, MariaDB | Đạt |
| E2E trên stack thật: admin tạo user theo role → voucher đã xác minh → nhóm (verify) → campaign → generate (banner 1080×1350 ghi vào volume) → submit → approve (người khác) → schedule → beat → MANUAL_READY → queue → xác nhận permalink | Docker Desktop | Đạt |
| Click qua web `/r/{slug}`: 302 kèm UTM; click bot bị lọc | Docker Desktop | Đạt (2 click người dùng, 1 bot) |
| Import đơn CSV → analytics: EPC 750, conversion 0.5, CTR N/A; export CSV có BOM | Docker Desktop | Đạt |
| `scripts/backup.sh` → ghi thêm dữ liệu → `scripts/restore.sh --yes` → số bản ghi trở lại như trước backup, version 0004, smoke test 7/7 | Docker Desktop (Git Bash) | Đạt |
| `scripts/smoke-test.sh` | Docker Desktop | **7/7 PASS**; CSP có trên `/`, `/assets/` và các route SPA |

### Hiệu năng (spec §13) — `backend/scripts/perf_check.py`
Dữ liệu tổng hợp ở quy mô pilot trong DB **test** (MariaDB 11.4): 3 website, 50 kênh, 1.000 voucher, 10.000 bài, 50.000 click, 2.000 đơn. Chạy uvicorn 3 worker, 10 client đồng thời, mỗi client 20 request, trên laptop với Docker Desktop (client, API và DB cùng chạy trong một VM).

| Lần đo | p95 tổng | Số endpoint vượt 500 ms |
|---|---|---|
| Trước khi tối ưu | 8.624 ms | 6 (posts 14 s, analytics/posts 8,7 s) |
| Sau khi tối ưu (v1.0.1) | **228 ms** | 1: `/calendar` khoảng 1 s khi chạy song song; 50–70 ms khi gọi tuần tự (trả 1.000 bài/tuần) |

Nguyên nhân đã sửa: N+1 guard ở danh sách bài; global pause bị đọc lặp lại cho từng voucher; analytics join thừa và tính KPI cho toàn bộ 10.000 bài. Analytics hiện cache 60 s. **Cần đo lại trên staging Ubuntu** trước khi nghiệm thu chỉ tiêu này.

### Đối chiếu ma trận test spec §15
| Test | Kết quả |
|---|---|
| Voucher hết hạn, chưa xác minh hoặc stale → chặn lên lịch và publish | Có test (guard, eligibility) |
| Nguồn đổi sau khi duyệt → hủy duyệt, không đăng | Có test (`test_source_change_after_approval_blocks`, sync) |
| Nhóm không cho affiliate hoặc bị thu hồi quyền → chặn queue và publish | Có test (`test_unverified_group_is_locked`, `test_revoke_group_cancels_pending_and_blocks`) |
| Hai worker chạy cùng một job → chỉ một bên claim được, không gửi trùng | Có test (`test_two_workers_claim_job_once`, `test_two_claimers_only_one_wins`) |
| Cùng ưu đãi ở 3 domain, cùng một nhóm → chặn trùng | Có test |
| Sai timezone hoặc hạn dùng → 422 hoặc chuẩn hóa về UTC | Có test |
| Đổi nội dung sau khi duyệt → bài quay về DRAFT | Có test |
| API trả 429 → tôn trọng Retry-After, retry có giới hạn | Có test (nguồn, publisher, Telegram) |
| Provider timeout không rõ kết quả → UNKNOWN, không tự retry | Có test |
| Token thiếu hoặc hết hạn → fail closed, cảnh báo, không ghi secret ra ngoài | Có test |
| Luồng nhóm thủ công → không tự đăng; permalink và trạng thái có audit | Có test |
| URL ngoài allowlist hoặc mạng nội bộ → chặn SSRF và open redirect | Có test |
| Sai quyền → 403 | Có test (ma trận RBAC và các test theo chức năng) |
| Webhook affiliate gửi lặp hoặc đảo trạng thái → không cộng hoa hồng hai lần, reversal đúng | Có test |
| Backup/restore | Đạt trên local; **chưa chạy trên staging** |
| Demo mode → không publish thật, không trộn số liệu thật | Có test |

### Bug phát hiện và đã sửa trong quá trình làm
1. MariaDB `DATETIME` cắt mất micro-giây, gây revision giả khi sync. Đã sửa bằng `DATETIME(6)`.
2. PATCH roles của user vi phạm unique constraint.
3. nginx container web chưa proxy `/r/`.
4. CSP bị mất ở các location có `add_header` riêng.
5. Frontend thiếu `.dockerignore`, image build có thể hỏng.

## Chưa hoàn thành / giới hạn
**Cần PO hoặc quyền truy cập:**
- Access key AccessTrade và tên merchant thật. Adapter mới test với dữ liệu mock theo tài liệu; múi giờ của API chưa được xác nhận (D22).
- Danh sách nhóm đã xác minh. Danh sách ứng viên trong [MARKETING_PLAN.md](MARKETING_PLAN.md) **chưa được xác minh**.
- Page và Telegram channel của mình, Meta App Review, Page token, bot token. **Chưa có live smoke test nào.**
- VPS Ubuntu, DNS và SSL cho `social.2ly.vn`, nơi lưu backup bên ngoài máy chủ.

**Chưa làm (P1/P2, theo spec §16 được phép cắt trước guardrails):**
- Video (M16), SEO/GSC (M17).
- GA4 Data API: click từ link trực tiếp + UTM cần đo bằng GA4 trên website.
- Provider AI OpenAI/Ollama (đã có interface; hiện chỉ dùng template).
- A/B theo biến thể nội dung (hiện A/B được làm qua phân bổ website + so sánh EPC).

**Kỹ thuật:**
- Chưa có ảnh chụp UI (chưa chạy trình duyệt tự động).
- **Repo GitHub đang PUBLIC.** Đã kiểm tra không có secret bị commit, nhưng spec, kế hoạch marketing và prototype đều đang công khai. PO cân nhắc chuyển sang Private.
- `docker compose build` (bake) lỗi trên Windows; trên Ubuntu chưa kiểm chứng. Xem OPERATIONS §8.
- Windows/Git Bash: vitest có thể lỗi "failed to find the current suite" do chữ cái ổ đĩa `c:`; chạy test frontend từ PowerShell. CI trên Linux không bị.
- Rủi ro DNS rebinding khi fetch nguồn (xem SECURITY).

## Bước tiếp theo đề xuất
1. PO review các commit và tài liệu; cấp access key AccessTrade; xác nhận merchant.
2. Triển khai lên staging Ubuntu theo OPERATIONS; chạy CI; test restore trên staging.
3. Operator xác minh 5–10 nhóm đầu tiên; tạo Fanpage và Telegram channel.
4. Đăng thủ công 1–2 tuần (`PUBLISH_MODE=off`). Sau đó bật `live` cho Page/Telegram khi đã có quyền và đã live smoke test.
