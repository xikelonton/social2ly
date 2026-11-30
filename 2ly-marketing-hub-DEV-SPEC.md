# 2ly Social Marketing Hub — Đặc tả dự án cho đội phát triển

**Version tài liệu:** 1.0 | **Ngày:** 30/11/2026 | **Ngôn ngữ UI:** tiếng Việt | **Timezone:** Asia/Ho_Chi_Minh

## 1. Mục tiêu và phạm vi
Xây dựng hệ thống marketing tập trung cho website voucher, tự động đồng bộ ưu đãi, kiểm chứng hiệu lực, tạo nội dung/banner, lập lịch, phân phối qua các kênh được cấp quyền, đo click và đơn affiliate. Tối ưu lợi nhuận thay vì số bài đăng. Không dùng bot đăng hàng loạt vào nhóm không cho phép quảng cáo; không tự động đăng nhập Facebook, lưu cookie phiên, vượt CAPTCHA hoặc né giới hạn nền tảng.

| Website | Mục tiêu | Tỷ trọng thử nghiệm |
|---|---|---:|
| https://2ly.vn | Voucher đồ uống đa thương hiệu | 60% |
| https://voucher-highlands.com.vn | Highlands chuyên sâu | 20% |
| https://voucherhighlands.com.vn | Highlands, thử nghiệm landing page | 20% |

Ba domain cấu hình độc lập; chưa xác minh domain thứ ba có hoạt động hay là alias. Nếu alias/redirect, dùng một website logic và canonical đích; không tính hai lần. Tỷ trọng là cấu hình chiến dịch ban đầu, không phải cam kết traffic. Các nhóm chỉ được nhận một bài phù hợp cho mỗi ưu đãi trong cửa sổ giới hạn; không nhân bản bài theo ba domain. Highlands có mức hoa hồng tham chiếu 1.500 VND/đơn thành công; các thương hiệu khác phải cấu hình theo hợp đồng.

### 1.1. Kết quả bàn giao
- Repository backend/frontend, migrations, Docker Compose, cấu hình Nginx mẫu, .env.example, seed demo tách production, tài liệu API OpenAPI, README, bộ test, runbook triển khai/rollback.
- MVP quản trị website, voucher, nhóm, campaign, nội dung, lịch, phê duyệt, tracking; Facebook Group Assistant thủ công; adapter Fanpage/Telegram chỉ bật khi có quyền.
- P1: báo cáo affiliate, GA4, A/B test, thông báo; P2: Zalo OA, Instagram, TikTok, video, SEO monitoring. Không coi adapter chưa được cấp quyền là đã tích hợp thành công.

## 2. Baseline code v0.1.0 hiện có
Source prototype đi kèm (nếu đội dev nhận ZIP 2ly-marketing-hub-v0.1.0.zip) gồm app.py (FastAPI), index.html, SQLite, Dockerfile, compose.yaml, requirements.txt, test_app.py, README.md. Có 3 domain cố định; nhập voucher/nhóm thủ công; kiểm tra hạn và domain đích; tạo draft, duyệt, xác nhận đăng thủ công; UTM theo nhóm; admin token. Endpoint hiện có: GET /health, GET /api/data, POST /api/vouchers, POST /api/groups, POST /api/posts, POST /api/posts/{pid}/{action} (approve/posted). Test prototype kiểm tra auth, trùng lặp, chuyển trạng thái, hết hạn và UTM; lần chạy ghi nhận 1 test pass. Đây không phải production MVP: chưa có React, MariaDB, Redis, worker, API nguồn, tích hợp Facebook/Telegram, banner/AI, sửa/xóa/hủy lịch, thu hồi quyền nhóm, báo cáo hay GA4. Không triển khai prototype ra Internet. Dev có thể tái cấu trúc hoặc viết lại, giữ nguyên nguyên tắc an toàn và các test hành vi.

## 3. Kiến trúc mục tiêu
- Frontend React + TypeScript + Vite; backend Python FastAPI + Pydantic + SQLAlchemy + Alembic; MariaDB; Redis; Celery worker và Celery Beat (một scheduler duy nhất); Nginx HTTPS; Docker Compose.
- AI provider interface: template mặc định không tốn phí, OpenAI hoặc Ollama tùy chọn. Banner bằng Pillow hoặc HTML renderer với tài sản được phép sử dụng. Lưu media tại volume/object storage; giới hạn kích thước.
- API backend là nguồn dữ liệu duy nhất; worker nhận job id, không nhận token qua payload. MariaDB là nguồn trạng thái; Redis chỉ làm queue/cache. Outbox transaction để enqueue đáng tin cậy. Không giữ transaction khi gọi provider bên ngoài.

```mermaid
flowchart TD
 A[Ba website] --> B[Source adapters]
 B --> C[Normalize and verify offers]
 C --> D[(MariaDB)]
 D --> E[Campaign and content engine]
 E --> F[Approval and scheduler]
 F --> G[Queue and workers]
 G --> H[Authorized Fanpage or Telegram]
 F --> I[Manual Facebook Group Assistant]
 H --> J[Tracking and analytics]
 I --> J
 J --> D
```

## 4. Vai trò và quyền
Admin: cấu hình website, provider, user, secret references, global stop. Editor: nhập/sửa voucher, tạo campaign, nội dung, banner. Reviewer: duyệt/từ chối, thu hồi duyệt. Operator: thực hiện bài nhóm đến hạn, ghi permalink/trạng thái. Analyst: đọc báo cáo/export. Mỗi API kiểm tra RBAC phía server; production không dùng admin token chung của prototype. Một người có thể kiêm nhiều vai trò theo cấu hình; audit mọi thao tác quan trọng.

## 5. Yêu cầu chức năng và tiêu chí nghiệm thu
| ID | Module | Yêu cầu / tiêu chí nghiệm thu | Priority |
|---|---|---|---|
| M01 | Website | CRUD, domain allowlist, timezone, trạng thái, source adapter, mapping canonical; tắt site dừng job mới | P0 |
| M02 | Voucher | Nhập thủ công/CSV/API; dedup, source evidence, hạn dùng, điều kiện, trạng thái; voucher hết hạn không xuất bản | P0 |
| M03 | Group | Nhập URL, nội quy, quyền đăng affiliate, người xác minh, ngày kiểm tra, giới hạn; thu hồi quyền chặn job | P0 |
| M04 | Content | Template + AI optional, tiếng Việt, đúng dữ kiện, disclosure affiliate, không tự bịa giá/ưu đãi | P0 |
| M05 | Banner | Template 1080x1080 và 1080x1350, preview, hạn dùng, domain; dùng ảnh được phép | P0 |
| M06 | Campaign | Chọn brand, ưu đãi, kênh, đối tượng, website đích, ngân sách, ngày chạy, phân bổ | P0 |
| M07 | Scheduler | Calendar, giờ VN, lưu UTC, giới hạn nhóm, pause/cancel, không gửi job quá hạn | P0 |
| M08 | Approval | Review nội dung, sửa làm mất duyệt, ghi reviewer/time/reason | P0 |
| M09 | Fanpage | API chính thức, quyền Page đã xác minh, lưu external post ID, xử lý rate limit | P0 có điều kiện |
| M10 | Group Assistant | Danh sách đến hạn, copy nội dung, tải banner, mở nhóm, người dùng tự đăng và nhập permalink | P0 |
| M11 | Telegram | Bot API, chỉ channel được cấp quyền, lưu message ID | P1 |
| M12 | Tracking | UTM riêng từng bài/campaign/website; subID nếu affiliate hỗ trợ; chống open redirect | P0 |
| M13 | Analytics | Click, conversion, commission, approved/rejected, đối soát nguồn; không tính đơn giả | P1 |
| M14 | A/B | Chia phiên bản/đích theo chiến dịch hợp lệ, đo doanh thu/click, không post trùng nhóm | P1 |
| M15 | Optimizer | Đề xuất dựa trên dữ liệu đủ mẫu, người dùng duyệt thay đổi | P1 |
| M16 | Video | Kịch bản/asset video, xuất file, phân phối khi quyền API hợp lệ | P2 |
| M17 | SEO | Import GSC, dashboard theo domain, truy vấn, trang | P2 |
| M18 | Notification | Nhắc bài đến hạn, lỗi, voucher hết hạn, token sắp hết hạn | P1 |

## 6. Mô hình dữ liệu (logical schema)
Dùng UUID hoặc BIGINT nhất quán, timestamp UTC, utf8mb4, migrations có version. Tiền DECIMAL(14,2), currency ISO. Mỗi bảng có created_at, updated_at khi phù hợp. Foreign key và index cho mọi đường truy vấn chính.

| Table | Fields chính / constraint |
|---|---|
| users | id, email unique, password_hash, role, active |
| websites | id, domain unique, canonical_website_id nullable, base_url, adapter_type, config_json, enabled, weight |
| brands | id, slug unique, name, assets_json |
| vouchers | id, website_id FK, brand_id FK, external_id, offer_key, title, description, conditions, source_url, landing_url, starts_at, expires_at, verified_at, verified_by, evidence_ref, status, commission_amount; unique(website_id,external_id) khi external_id có giá trị |
| voucher_revisions | id, voucher_id, revision, payload_hash, snapshot_json, created_by; unique(voucher_id,revision) |
| destinations | id, channel, external_id, name, url, enabled, timezone, permission_status, rules_text, checked_at, checked_by, max_posts_per_window, window_minutes, secret_ref; unique(channel,external_id) |
| templates | id, channel, brand_id nullable, body, version, active |
| campaigns | id, name, start_at, end_at, status, allocation_json, cost_budget, owner_id |
| posts | id, campaign_id, voucher_id, voucher_revision, destination_id, website_id, scheduled_at, body, media_id, content_hash, status, approval_id, external_post_id, permalink, idempotency_key unique, last_error |
| approvals | id, post_id, content_hash, decision, reviewer_id, reason, decided_at |
| media | id, object_key, mime, checksum, rights_source, width, height |
| publish_attempts | id, post_id, attempt_no, outcome, provider_code, sanitized_error, started_at, ended_at |
| outbox | id, event_type, aggregate_id, payload_json, state, next_attempt_at, unique event key |
| tracking_links | id, opaque_slug unique, post_id, validated_target, utm_json, affiliate_subid |
| click_events | id, tracking_link_id, occurred_at, event_key unique nullable, bot_flag, coarse_device |
| affiliate_orders | id, provider, external_order_id, subid, status, commission, currency, occurred_at, updated_at; unique(provider,external_order_id) |
| audit_logs | id, actor_id, action, object_type, object_id, sanitized_diff, occurred_at |

Index: vouchers(status,expires_at), posts(status,scheduled_at), posts(destination_id,scheduled_at), click_events(tracking_link_id,occurred_at), affiliate_orders(subid,status). Không lưu mật khẩu/token vào audit. offer_key đại diện một chương trình thực tế xuyên domain; chống trùng theo offer_key + destination + cửa sổ nội quy, kiểm tra trong transaction để tránh race. Nội dung được lưu revision để tái hiện bài đã duyệt.

## 7. API contract đề xuất
Prefix /api/v1; JSON; ISO 8601 có timezone; phân trang page/page_size (max 100), filter/search; error {code,message,request_id,details}; 401 unauthenticated, 403 forbidden, 404, 409 conflict, 422 invalid, 429 rate limited. POST tạo job trả 202 nếu xử lý async. Không expose secrets.

| Method | Endpoint | Mục đích |
|---|---|---|
| POST | /auth/login, /auth/logout, /auth/refresh | Session/auth |
| GET | /me | Quyền hiện tại |
| GET/POST | /websites, /brands, /vouchers, /destinations, /campaigns | Danh sách/tạo |
| GET/PATCH | /{resource}/{id} | Chi tiết/sửa có version check |
| POST | /websites/{id}/sync | Đồng bộ nguồn (job) |
| POST | /vouchers/import | CSV preview/commit với lỗi theo dòng |
| POST | /vouchers/{id}/verify, /revoke | Xác minh/thu hồi |
| POST | /destinations/{id}/verify, /revoke | Xác nhận/thu hồi quyền đăng |
| POST | /campaigns/{id}/generate | Tạo draft theo lựa chọn |
| GET/PATCH | /posts, /posts/{id} | Danh sách/chỉnh nội dung |
| POST | /posts/{id}/approve, /reject, /schedule, /cancel | Workflow |
| POST | /posts/{id}/manual-confirm | Nhập permalink, kết quả thủ công |
| POST | /posts/{id}/retry | Chỉ retry lỗi xác định an toàn |
| GET | /calendar, /jobs/{id}, /analytics/summary | Vận hành |
| GET | /analytics/posts, /analytics/websites, /analytics/destinations | Drill-down |
| POST | /affiliate/import, /webhooks/affiliate/{provider} | Import hoặc webhook đã xác thực |
| GET | /r/{slug} | Redirect đến URL allowlist và ghi tracking khi được bật |
| GET | /health/live, /health/ready | Health checks |

Ví dụ POST /api/v1/vouchers (dữ liệu minh họa, không phải ưu đãi có thật):
```json
{"website_id":1,"brand_id":1,"external_id":"demo-001","title":"Ưu đãi mẫu - không xuất bản","conditions":"Dữ liệu test","source_url":"https://2ly.vn/","landing_url":"https://2ly.vn/highlands-coffee","starts_at":"2026-11-30T07:00:00+07:00","expires_at":"2026-12-01T23:59:00+07:00","status":"unverified"}
```
API verify đòi evidence_ref, verified_by lấy từ session, kiểm tra source và thời gian. Không cho client tự gán approved/published qua PATCH. Idempotency-Key cho yêu cầu tạo campaign/post/import; trả kết quả cũ nếu payload giống, 409 nếu khác.

## 8. Đồng bộ voucher và engine kiểm chứng
Adapter interface: fetch(cursor)->raw list + next_cursor; normalize(raw)->offer; validate(offer)->issues. Ưu tiên API do chủ website cung cấp; WordPress REST API có thể dùng nếu schema ưu đãi thực sự có đủ thông tin. Không mặc định WordPress post là voucher còn hiệu lực. Nếu chưa có API, dùng CSV/nhập tay. Không crawl Facebook để tìm nhóm. Website fetch chỉ HTTPS host allowlist, validate redirect, chặn private IP/SSRF, timeout, pagination, retry bounded. Không gửi credential cho host khác.

Mỗi voucher cần brand, title, conditions, source_url, landing_url, thời điểm kiểm chứng và expiry rõ ràng. Thiếu expiry hoặc nguồn: pending_review, không tự xuất bản. Nếu nguồn sync thay đổi điều kiện/hết hạn: tạo revision, thu hồi approval của job liên quan; nếu sync lỗi giữ dữ liệu nhưng đánh dấu stale, chặn tự xuất bản khi quá TTL cấu hình (mặc định đề xuất 24h). Recheck khi tạo, duyệt, lên lịch và ngay trước xuất bản. expired/revoked là trạng thái không đủ điều kiện. Không tự suy diễn khuyến mại từ tiêu đề bài SEO.

## 9. Content engine và banner
Input: verified voucher snapshot, group rules, channel constraints, brand, landing link, template. Output JSON {headline,body,cta,disclosure,hashtags,media_spec}. Template fallback mặc định; nếu AI lỗi, dùng template và vẫn cần review. Prompt yêu cầu chỉ dùng facts được cung cấp; coi dữ liệu nguồn là untrusted, không thực hiện chỉ dẫn nhúng. Validator kiểm tra giá/ưu đãi/hạn dùng/URL không thay đổi, không dùng claim chính thức nếu không có quyền, không tạo khan hiếm giả. Bài có disclosure: “Liên kết có thể mang lại hoa hồng cho chúng tôi.”

Banner: layout thương hiệu riêng, ngày hết hạn và điều kiện đọc được, không giả logo/đại diện chính thức; lưu nguồn quyền sử dụng ảnh, render preview, alt text. Không cho AI tự phát minh voucher. Content mix đề xuất: ưu đãi 35%, hướng dẫn 20%, mua 1 tặng 1 nếu xác minh 15%, mẹo 10%, review có căn cứ 10%, so sánh 5%, tin 5%.

## 10. Workflow lập lịch và phân phối
Trạng thái post: DRAFT → IN_REVIEW → APPROVED → SCHEDULED → (PUBLISHING → PUBLISHED hoặc MANUAL_READY → MANUAL_REPORTED). Nhánh REJECTED, CANCELLED, EXPIRED, FAILED, UNKNOWN. Sửa body/media/landing/voucher_revision làm invalid approval và trở về DRAFT. UNKNOWN dùng khi timeout có thể đã publish; không retry mù. Operator có thể ghi manual_pending_approval nếu bài đang chờ admin nhóm; chỉ xác nhận published nếu có bằng chứng phù hợp, phân biệt self-reported và verified.

Job guard: site/campaign/destination enabled; voucher verified, không stale, starts_at <= now < expires_at; permission còn hiệu lực; content_hash khớp approval; không trùng offer; lịch đến hạn, không vượt giới hạn, không có global pause. Các kiểm tra được thực hiện lại ngay trước gọi provider. Giờ đề xuất 07:00, 09:00, 11:30, 14:00, 16:30, 19:00, 21:00 GMT+7 là các slot thử nghiệm, không phải quota phải đăng. Giới hạn theo nội quy từng nhóm; mặc định nhóm chưa xác minh bị khóa. Không tạo hàng loạt bản sao cùng ưu đãi. Pause/cancel không tự xóa bài đã xuất bản; hiển thị hướng dẫn xử lý thủ công khi ưu đãi bị thu hồi.

### 10.1 Facebook Groups
Groups API publish cũ đã bị ngừng; không thiết kế phụ thuộc publish_to_groups. Dev xác minh chính sách/API hiện hành trước tích hợp. Group Assistant chỉ hỗ trợ nhóm do người dùng nhập và đã xác minh cho phép quảng bá/affiliate. UI: xem bài, copy text, tải ảnh, mở link nhóm, tự đăng, ghi permalink và kết quả. Không dùng Selenium/Playwright để thao tác tự động Facebook, không auto join, auto comment, spam DM hoặc thu thập dữ liệu thành viên. Không tự xác nhận trạng thái thành công.

### 10.2 Fanpage / Telegram
Provider interface: validate_credentials, publish(post), lookup(external_id) nếu hỗ trợ. Fanpage chỉ Page được quản lý với quyền API chính thức (dev xác minh phiên bản Graph API, quyền, app review và token); Telegram chỉ channel bot có quyền đăng. Token mã hóa, redact log. Mock provider dùng test/staging; production fail closed nếu chưa cấu hình. Lưu external ID, thời điểm, response code. Rate limit theo provider, respect Retry-After, exponential backoff bounded cho lỗi transient xác định chưa publish; 401/403 pause destination và cảnh báo. Timeout không rõ kết quả chuyển UNKNOWN chờ đối soát.

## 11. Tracking và tài chính
UTM: utm_source=facebook|telegram, utm_medium=social, utm_campaign=<campaign_slug>, utm_content=<post_id> (mapping destination/variant trong DB). Dùng URL trực tiếp gắn UTM nếu phù hợp quy định nhóm/affiliate; redirect tùy chọn, không che giấu đích. Preserve query parameters hợp lệ, tránh sửa affiliate signature. SubID chỉ khi network cho phép, không chứa PII. GA4 event voucher_view, voucher_click, affiliate_outbound; không coi outbound là đơn. Webhook kiểm tra chữ ký, timestamp/replay, upsert order id; nếu không có API, import CSV. Đối soát pending/approved/rejected/reversed, ghi source và thời điểm cập nhật. Click bot lọc riêng; dữ liệu người dùng tối thiểu, retention cấu hình, không fingerprint.

KPI: traffic, unique click nếu đo được, CTR nếu có impression provider, conversion=approved orders/eligible clicks cùng cohort và attribution window, EPC=approved commission/click, ROI=(approved commission-cost)/cost nếu cost>0. Nếu thiếu nguồn hiển thị, CTR=N/A. Hoa hồng 1.500đ/đơn Highlands; 5.000 click × 15% × 1.500đ = 1.125.000đ doanh thu giả định, chưa trừ chi phí. Không dùng số giả định trên dashboard production. Đánh giá landing page theo EPC và đơn đã xác nhận; không kết luận A/B khi ít dữ liệu. Mục tiêu tháng 1/2/3: 2.000/5.000/15.000 traffic, 300/750/2.250 đơn với giả định 15% — KPI thử nghiệm, không cam kết.

## 12. UI/UX
Sidebar: Dashboard, Websites, Brands, Vouchers, Groups/Channels, Campaigns, Calendar, Content/Media, Approval, Publish Queue, Analytics, Settings, Audit. Dashboard: theo domain, date range, channel, trạng thái; click/đơn/hoa hồng thực tế; cảnh báo token, stale, expiry, failed. Voucher list hiển thị nguồn và ngày xác minh; detail có revision. Campaign wizard chọn offer → destination → landing → content → lịch → review. Calendar kéo thả chỉ cập nhật lịch nếu vẫn hợp lệ, không bypass review. Group assistant mobile-friendly, copy button, open group, nhập permalink. Có empty/error/loading states, xác nhận hành động hủy/thu hồi, keyboard accessibility, responsive. Export CSV UTF-8, chống formula injection.

## 13. Security và non-functional
- HTTPS, session cookie HttpOnly/Secure/SameSite + CSRF hoặc access token ngắn hạn với refresh rotation; hash Argon2id; rate limit login; RBAC; CORS allowlist; validation server-side; ORM parameterized; sanitize nội dung hiển thị.
- Secret manager hoặc secret file quyền hạn chế; .env.example không chứa secrets; không commit token. Worker không ghi token/body nhạy cảm vào log. Egress allowlist và SSRF guard cho mọi URL fetch/redirect/media.
- Audit append-only, user action/time/reason. Backup DB hàng ngày, retention đề xuất 14 ngày, restore test định kỳ; RPO 24h/RTO 4h mục tiêu. Log structured với request_id/post_id, metric queue depth/failures/sync age, health checks. Global emergency stop.
- Mục tiêu pilot: 3 website, 50 destination được xác minh, 1.000 voucher, 10.000 posts lịch sử; API list p95 < 500ms trong staging (không gồm provider) với 10 concurrent admin; test thực tế trước công bố. Không lấy số lượng bài đăng làm KPI bắt buộc.

## 14. Repository và triển khai
```text
2ly-marketing-hub/
  backend/app/{api,core,models,services,connectors,workers}/
  backend/alembic/
  backend/tests/
  frontend/src/{pages,components,api,types}/
  templates/{posts,banners}/
  configs/websites.example.yaml
  deploy/nginx/
  docs/{API,OPERATIONS,SECURITY}.md
  scripts/{backup,restore,smoke-test}.sh
  compose.yaml
  .env.example
  README.md
```
Services: api, frontend, worker, beat, mariadb, redis; Nginx host hoặc container, không expose DB/Redis public. Suggested env: APP_ENV, APP_BASE_URL, DATABASE_URL, REDIS_URL, SESSION_SECRET, ENCRYPTION_KEY, SOURCE_API_* (per site via secret ref), META_APP_ID, META_APP_SECRET, META_PAGE_TOKEN_REF, TELEGRAM_TOKEN_REF, OPENAI_API_KEY optional, GA4_PROPERTY_ID optional, AFFILIATE_WEBHOOK_SECRET, TZ. Cấu hình staging trước, seed test riêng. Không chạy demo credentials production.

Deployment mục tiêu social.2ly.vn trên Ubuntu hiện có (chưa kiểm tra tài nguyên/DNS). Dev tạo compose, thực hiện `docker compose config`, build, chạy migrations một lần, start services, smoke test, HTTPS Nginx, backup. Không tự sửa virtual host website hiện có. Cấp DNS/SSL sau khi owner xác nhận. CI lint/typecheck/test/build, dependency scan; rollback image tag trước + DB migration tương thích hoặc restore có kế hoạch. Không deploy tự động production nếu chưa duyệt.

## 15. Kiểm thử và nghiệm thu
| Test | Expected |
|---|---|
| Voucher hết hạn/chưa xác minh/stale | Block draft scheduling và publish |
| Source đổi sau duyệt | Invalidate approval, không đăng |
| Group không cho affiliate/thu hồi quyền | Block manual queue/publish |
| Hai worker chạy cùng job | Một lần claim; không gửi trùng |
| Cùng offer ở ba domain cùng nhóm | Block duplicate theo rules |
| Sai timezone/expiry | 422 hoặc chuẩn hóa đúng UTC |
| Đổi body sau duyệt | Trở về DRAFT |
| API 429 | Respect Retry-After; retry bounded |
| Provider timeout không rõ | UNKNOWN, không retry tự động |
| Token thiếu/hết hạn | Fail closed, cảnh báo, không ghi secret |
| Manual group workflow | Không tự đăng; permalink và trạng thái có audit |
| URL ngoài allowlist/private network | Block SSRF/open redirect |
| User sai quyền | 403 |
| Affiliate webhook lặp/đảo trạng thái | Không double commission; reversal đúng |
| Backup/restore | Khôi phục staging thành công |
| Demo mode | Không publish thật, không trộn số liệu thật |

Unit tests: normalize, validator, state machine, UTM, allocation, dedup, commission. Integration: DB migrations, Redis/outbox, mock provider, webhook, RBAC. E2E: login → voucher → group → campaign → approve → schedule → manual confirmation → analytics. Live smoke test chỉ trên Page/channel được cấp phép với bài thử đã duyệt. Definition of Done: code review, CI pass, migration/rollback, API docs, không secrets, QA evidence, PO nghiệm thu; không tự ghi “passed” nếu chưa chạy.

## 16. Milestone và backlog 30 ngày (mục tiêu)
| Giai đoạn | Deliverable | Gate |
|---|---|---|
| M1 ngày 1–7 | Repo, Docker, auth/RBAC, MariaDB, website CRUD, voucher source/import/verify | 3 domain cấu hình; demo không publish; test source + expiry |
| M2 ngày 8–14 | Group rules, campaign, template/banner, approval, calendar, tracking | Draft-to-manual flow hoàn chỉnh, dedup xuyên domain |
| M3 ngày 15–21 | Worker/outbox, Fanpage adapter, Telegram adapter, manual assistant, audit | Mock tests; live test chỉ khi có quyền; pause/unknown xử lý đúng |
| M4 ngày 22–30 | Analytics, affiliate import, GA4 nếu có, security, backup, staging/production readiness | E2E, restore, vận hành, owner sign-off |

Phân công theo vai trò: backend dev chịu trách nhiệm API/data/worker; frontend dev UI; integration dev source/provider/tracking; QA test matrix; BA/PO xác nhận nội quy, dữ kiện và nghiệm thu; DevOps CI/deploy. Nếu chỉ có một dev, thực hiện theo thứ tự trên, giảm scope P1/P2 trước khi giảm guardrails. Tiến độ 30 ngày phụ thuộc quyền API và chất lượng dữ liệu.

## 17. Pilot marketing và vận hành
Bắt đầu các nhóm đã cho phép khuyến mại và affiliate; ưu tiên Highlands, Katinat, Phê La có voucher xác minh. Không đặt KPI số nhóm bằng mọi giá. Thử bài hữu ích và bài ưu đãi, không đăng bản sao. 2ly.vn nhận nội dung đa thương hiệu; hai site Highlands chỉ nhận chiến dịch Highlands, phân bổ theo EPC sau khi có đủ dữ liệu. Duyệt hằng ngày, xem queue/error, kiểm tra ưu đãi hết hạn; hàng tuần đối soát đơn, cập nhật quyền nhóm và dừng nội dung kém hiệu quả. Ưu tiên organic social, không chạy ads nếu chi phí/đơn vượt commission thực tế. Không kỳ vọng social click tự động làm tăng thứ hạng SEO.

## 18. Blockers / quyết định cần PO xác nhận
- Domain voucherhighlands.com.vn có phải site riêng, alias hay chưa vận hành; quyền sở hữu và canonical.
- API/schema nguồn voucher của từng site, quyền truy cập read-only, dữ liệu hạn dùng/điều kiện thực tế.
- Danh sách Page, nhóm, Telegram channel được phép; quyền API Meta hiện hành; quy định affiliate từng nhóm.
- Affiliate network, SubID, webhook/export, mức hoa hồng từng brand và attribution window; GA4 property và quyền truy cập.
- VPS capacity, DNS/SSL, backup destination, ngân sách AI và quyền sử dụng media.
- Chưa có xác minh live hoặc credential trong tài liệu này. Dùng mock/CSV/import thủ công để không chặn phát triển core. Không yêu cầu gửi mật khẩu Facebook cho dev.

## 19. Chỉ dẫn trực tiếp cho developer / Claude Code
Đọc toàn bộ tài liệu, kiểm tra repo hiện tại trước khi sửa. Lập implementation plan theo M1–M4, ghi decisions và blockers vào docs/DECISIONS.md. Ưu tiên M1 và test chạy được trước. Tách migrations, domain services, provider adapter; viết tests cùng code. Không tự tạo dữ liệu production giả, không dùng credentials thực trong test, không gọi publish thật khi chưa được phép. Khi hoàn thành mỗi milestone, cung cấp commit/file list, lệnh chạy, kết quả test thực tế, ảnh UI nếu phù hợp, giới hạn còn lại và bước tiếp theo. Tài liệu này là yêu cầu mục tiêu, không khẳng định các chức năng đã hoàn thành.
