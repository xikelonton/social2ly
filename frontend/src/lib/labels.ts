/** Vietnamese labels for API codes. Unknown codes fall back to the raw code so nothing is hidden. */

export const ROLE_LABELS: Record<string, string> = {
  admin: 'Quản trị',
  editor: 'Biên tập',
  reviewer: 'Duyệt',
  operator: 'Vận hành',
  analyst: 'Phân tích',
};

export const VOUCHER_STATUS_LABELS: Record<string, string> = {
  unverified: 'Chưa xác minh',
  pending_review: 'Chờ bổ sung/duyệt',
  verified: 'Đã xác minh',
  expired: 'Hết hạn',
  revoked: 'Đã thu hồi',
};

export const ELIGIBILITY_LABELS: Record<string, string> = {
  global_pause: 'Đang dừng khẩn cấp toàn hệ thống',
  website_disabled: 'Website đang tắt',
  website_is_alias: 'Website là alias (dùng website canonical)',
  status_unverified: 'Chưa xác minh',
  status_pending_review: 'Chờ bổ sung/duyệt',
  status_expired: 'Trạng thái hết hạn',
  status_revoked: 'Đã bị thu hồi',
  demo_data: 'Dữ liệu demo (không được phép ở môi trường này)',
  demo_never_published: 'Voucher demo — không bao giờ được đăng thật',
  not_started: 'Chưa đến thời gian bắt đầu',
  expired: 'Đã hết hạn hoặc thiếu hạn dùng',
  missing_required_fields: 'Thiếu trường bắt buộc (hạn dùng, nguồn, landing, điều kiện)',
  stale_source: 'Nguồn đồng bộ đã cũ (quá hạn kiểm tra)',
};

export const IMPORT_ACTION_LABELS: Record<string, string> = {
  create: 'Tạo mới',
  update: 'Cập nhật',
  unchanged: 'Không đổi',
};

export const JOB_STATUS_LABELS: Record<string, string> = {
  queued: 'Đang chờ',
  running: 'Đang chạy',
  succeeded: 'Thành công',
  failed: 'Thất bại',
};

export const ADAPTER_LABELS: Record<string, string> = {
  manual: 'Nhập tay',
  csv: 'CSV',
  json_api: 'JSON API',
  accesstrade: 'AccessTrade API',
  mock: 'Mock (chỉ dev/demo)',
};

export const FIELD_LABELS: Record<string, string> = {
  brand_id: 'Brand',
  website_id: 'Website',
  external_id: 'Mã ngoài (external_id)',
  offer_key: 'Offer key',
  title: 'Tiêu đề',
  description: 'Mô tả',
  conditions: 'Điều kiện',
  source_url: 'URL nguồn',
  landing_url: 'URL landing',
  affiliate_url: 'URL affiliate',
  starts_at: 'Bắt đầu',
  expires_at: 'Hết hạn',
  commission_amount: 'Hoa hồng',
  currency: 'Tiền tệ',
  website_domain: 'Domain website',
  brand_slug: 'Brand slug',
};

export function label(map: Record<string, string>, code: string | null | undefined): string {
  if (!code) return '—';
  return map[code] ?? code;
}

export function eligibilityLabel(code: string): string {
  return ELIGIBILITY_LABELS[code] ?? code;
}

/* ===================== M2 ===================== */

/** Mirror of backend/app/services/posts.py REASON_LABELS (guard reason codes). Keep in sync. */
export const REASON_LABELS: Record<string, string> = {
  global_pause: 'Hệ thống đang dừng khẩn cấp',
  campaign_inactive: 'Chiến dịch chưa active',
  outside_campaign_window: 'Ngoài thời gian chiến dịch',
  destination_disabled: 'Kênh/nhóm đang tắt',
  destination_not_allowed: 'Nhóm chưa được xác minh cho phép đăng',
  destination_no_affiliate: 'Nhóm không cho phép affiliate',
  destination_paused: 'Kênh đang tạm dừng',
  brand_not_allowed_destination: 'Nhóm không nhận brand này',
  brand_not_allowed_website: 'Website không nhận brand này',
  voucher_changed: 'Voucher đã thay đổi sau khi tạo bài',
  after_voucher_expiry: 'Lịch đăng sau khi voucher hết hạn',
  before_voucher_start: 'Lịch đăng trước khi voucher bắt đầu',
  not_approved: 'Bài chưa được duyệt',
  content_changed: 'Nội dung khác với bản đã duyệt',
  duplicate_offer: 'Ưu đãi này đã/đang được đăng vào nhóm này',
  rate_limited: 'Vượt giới hạn số bài của nhóm',
  past_schedule: 'Thời gian đăng đã qua',
  // Codes produced by campaigns.generate (skipped list) that are not in the backend REASON_LABELS:
  same_offer_other_website: 'Cùng ưu đãi đã được chọn từ website khác cho nhóm này',
  content_invalid: 'Nội dung không qua validator',
  template_channel: 'Template không dành cho kênh này',
  guard_failed: 'Không đủ điều kiện',
};

/** Guard reason → label; falls back to voucher eligibility labels, then the raw code. */
export function reasonLabel(code: string): string {
  return REASON_LABELS[code] ?? ELIGIBILITY_LABELS[code] ?? code;
}

export const POST_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Nháp',
  IN_REVIEW: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  SCHEDULED: 'Đã lên lịch',
  PUBLISHING: 'Đang đăng',
  PUBLISHED: 'Đã đăng',
  MANUAL_READY: 'Chờ đăng thủ công',
  MANUAL_REPORTED: 'Đã báo kết quả',
  REJECTED: 'Bị từ chối',
  CANCELLED: 'Đã hủy',
  EXPIRED: 'Quá hạn',
  FAILED: 'Thất bại',
  UNKNOWN: 'Chưa rõ (chờ đối soát)',
};

export const CAMPAIGN_STATUS_LABELS: Record<string, string> = {
  draft: 'Nháp',
  active: 'Đang chạy',
  paused: 'Tạm dừng',
  ended: 'Đã kết thúc',
  cancelled: 'Đã hủy',
};

export const PERMISSION_STATUS_LABELS: Record<string, string> = {
  unverified: 'Chưa xác minh',
  allowed: 'Cho phép đăng',
  denied: 'Không cho affiliate',
  revoked: 'Đã thu hồi',
};

export const CHANNEL_LABELS: Record<string, string> = {
  facebook_group: 'Nhóm Facebook',
  facebook_page: 'Fanpage Facebook',
  telegram_channel: 'Kênh Telegram',
};

export const OUTCOME_LABELS: Record<string, string> = {
  posted: 'Đã đăng',
  pending_admin: 'Chờ admin nhóm duyệt',
  failed: 'Không đăng được',
};

export const APPROVAL_DECISION_LABELS: Record<string, string> = {
  approved: 'Duyệt',
  rejected: 'Từ chối',
  revoked: 'Thu hồi duyệt',
};

export const CONTENT_TYPE_LABELS: Record<string, string> = {
  offer: 'Ưu đãi',
  guide: 'Hướng dẫn',
};

/* ===================== M3 ===================== */

/** Provider outcome of a publish attempt (backend/app/connectors/providers.py). */
export const ATTEMPT_OUTCOME_LABELS: Record<string, string> = {
  published: 'Đã đăng',
  rate_limited: 'Bị giới hạn tần suất (đã chờ thử lại)',
  transient: 'Lỗi kết nối tạm thời (chắc chắn chưa đăng)',
  auth_error: 'Lỗi token/quyền',
  permanent: 'Lỗi vĩnh viễn',
  unknown: 'Không rõ kết quả',
};

export const RECONCILE_OUTCOME_LABELS: Record<string, string> = {
  published: 'Đã đăng (có bằng chứng)',
  not_published: 'Chưa đăng',
};

export const SEVERITY_LABELS: Record<string, string> = {
  info: 'Thông tin',
  warning: 'Cảnh báo',
  critical: 'Nghiêm trọng',
};

export const NOTIFICATION_KIND_LABELS: Record<string, string> = {
  voucher_expiring: 'Voucher sắp hết hạn',
  token_expiring: 'Token sắp hết hạn',
  manual_due: 'Đến lượt đăng thủ công',
  publish_failed: 'Đăng thất bại',
  publish_unknown: 'Không rõ kết quả đăng',
  auth_error: 'Lỗi token/quyền',
};

/* ===================== M4 ===================== */

export const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: 'Chờ duyệt',
  approved: 'Đã duyệt',
  rejected: 'Bị từ chối',
  reversed: 'Bị hoàn/hủy',
};

/** Outcome counters of affiliate upserts (backend/app/services/affiliate.py upsert_order). */
export const ORDER_UPSERT_LABELS: Record<string, string> = {
  fetched: 'Đã lấy',
  created: 'Tạo mới',
  updated: 'Cập nhật',
  unchanged: 'Không đổi',
  stale: 'Bỏ qua (dữ liệu cũ hơn)',
  duplicate_event: 'Trùng sự kiện',
};

export const ORDER_SOURCE_LABELS: Record<string, string> = {
  csv: 'CSV',
  api: 'API',
  webhook: 'Webhook',
};
