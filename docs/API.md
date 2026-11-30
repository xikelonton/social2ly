# API (M1)

Bản đầy đủ do máy sinh: [`docs/openapi.json`](openapi.json). Khi chạy môi trường khác production: Swagger UI tại `/api/v1/docs`.

## Quy ước
- Prefix `/api/v1`, JSON, UTF-8.
- **Thời gian**: request phải là ISO 8601 có offset (`2026-12-01T23:59:00+07:00`). Thiếu offset trả 422. Response luôn là UTC.
- **Phân trang**: `?page=1&page_size=20` (`page_size` tối đa 100) → `{items, page, page_size, total}`.
- **Lỗi**: `{code, message, request_id, details}`. Mã HTTP: 401 chưa đăng nhập, 403 sai quyền, 404, 409 xung đột (trùng, `version_conflict`, trạng thái không hợp lệ), 422 dữ liệu sai, 429 bị rate limit (có `Retry-After`).
- **Optimistic lock**: PATCH, verify, revoke yêu cầu `version` hiện tại. Sai version trả 409 `version_conflict`.
- **Idempotency-Key** (header) cho `POST /vouchers` và `POST /vouchers/import?mode=commit`. Gửi lại cùng payload trả lại đúng kết quả cũ; khác payload trả 409 `idempotency_conflict`.
- **Header `X-Request-ID`** có trong mọi response, và giá trị được ghi vào audit log.

## Xác thực
| Endpoint | Ghi chú |
|---|---|
| `POST /auth/login` `{email,password}` | Trả `{access_token, expires_in}` (JWT 15 phút) và đặt cookie `refresh_token` (HttpOnly, Secure, SameSite=Strict, path `/api/v1/auth`). Rate limit 10 lần / 15 phút cho mỗi IP+email. |
| `POST /auth/refresh` | Bắt buộc header `X-Requested-With: XMLHttpRequest`. Mỗi lần refresh cấp token mới (rotation). Nếu một token cũ bị dùng lại, toàn bộ family token đó bị thu hồi. |
| `POST /auth/logout` | Bắt buộc header `X-Requested-With`. Thu hồi family token. |
| `GET /me` | User hiện tại và danh sách roles. |

Gọi API bằng header `Authorization: Bearer <access_token>`.

## RBAC (kiểm tra phía server; admin có mọi quyền)
| Tài nguyên | Đọc | Ghi |
|---|---|---|
| websites | editor, reviewer, operator, analyst | admin (tạo/sửa); editor được gọi `/sync` |
| brands | tất cả role | editor |
| vouchers | tất cả role | editor (tạo/sửa/import); editor, reviewer (verify/revoke) |
| users, global stop (ghi) | admin | admin |
| audit | analyst, admin | — (append-only) |
| jobs | tất cả role | — |

## Endpoint M1
| Method | Path | Mô tả |
|---|---|---|
| GET/POST | `/users`, GET/PATCH `/users/{id}` | Quản lý user và roles; một user có thể có nhiều role. Vô hiệu hóa user hoặc đổi mật khẩu sẽ thu hồi refresh token. |
| GET/POST | `/websites` | Domain phải nằm trong `ALLOWED_WEBSITE_DOMAINS`. `base_url` phải là HTTPS đúng domain. `config_json` không được chứa secret (chỉ cho phép `secret_ref`). |
| GET/PATCH | `/websites/{id}` | Sửa có kiểm tra version. Cấu hình `canonical_website_id` để đánh dấu alias (không cho phép chuỗi alias, không cho phép alias đã có voucher). |
| POST | `/websites/{id}/sync` | Trả **202** kèm job. Trả 409 nếu site tắt, site là alias, adapter không hỗ trợ sync, hoặc đang có job sync khác. |
| GET/POST | `/brands`, GET/PATCH `/brands/{id}` | |
| GET | `/vouchers?website_id&brand_id&status&q&expires_before&sort` | Mỗi item có thêm `stale` và `eligibility`: danh sách lý do chưa đủ điều kiện xuất bản; danh sách rỗng nghĩa là đủ điều kiện. |
| POST | `/vouchers` | Chỉ tạo được trạng thái `unverified` hoặc `pending_review`. Thiếu `expires_at`, `source_url`, `landing_url` hoặc `conditions` sẽ thành `pending_review`. Voucher đã hết hạn, hoặc URL không thuộc website, trả 422. |
| GET/PATCH | `/vouchers/{id}` | PATCH không cho phép gửi `status` hay `verified_*` (422). Thay đổi trường quan trọng sẽ tạo revision mới và hủy xác minh. |
| GET | `/vouchers/{id}/revisions` | Snapshot và hash của từng revision. |
| POST | `/vouchers/{id}/verify` `{version, evidence_ref, note?}` | `verified_by` lấy từ session. Kiểm tra host nguồn, thời gian, website đang bật. |
| POST | `/vouchers/{id}/revoke` `{version, reason}` | Không thể hoàn tác; voucher bị thu hồi không sửa hay verify được nữa. |
| POST | `/vouchers/import?mode=preview\|commit` (multipart `file`) | Trả lỗi theo từng dòng. Commit theo kiểu tất cả hoặc không: còn lỗi thì trả 422 `csv_has_errors`. |
| GET | `/jobs/{id}` | Trạng thái và kết quả job. |
| GET | `/audit` | Lọc theo `object_type`, `object_id`, `action` (prefix), `actor_id`. |
| GET/PUT | `/settings/global-stop` | Nút dừng khẩn cấp toàn hệ thống. PUT bắt buộc có `reason`. |
| GET | `/system/info` | Môi trường, có đang ở demo mode hay không, danh sách domain allowlist. |
| GET | `/health/live`, `/health/ready` | `ready` kiểm tra DB và Redis; trả 503 nếu có thành phần lỗi. |

## Trạng thái voucher
`unverified` → (verify) → `verified`; `pending_review` (thiếu dữ liệu); `expired` (do job beat đặt khi quá hạn); `revoked`.
Mã lý do trong `eligibility`: `global_pause`, `website_disabled`, `website_is_alias`, `status_<x>`, `demo_data`, `demo_never_published`, `not_started`, `expired`, `missing_required_fields`, `stale_source`.

## CSV import
Header (UTF-8, có thể kèm BOM): `website_domain,brand_slug,external_id,title,description,conditions,source_url,landing_url,starts_at,expires_at,commission_amount,currency`.
Bắt buộc: `website_domain`, `brand_slug`, `title`. Tối đa 2.000 dòng / 2MB. Dòng trùng `external_id` với voucher đã có sẽ được tính là cập nhật (`update`).
