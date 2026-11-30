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
