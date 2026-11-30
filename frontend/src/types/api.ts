/** Types mirroring backend/app/api/schemas.py (the API contract). Datetimes are ISO strings (UTC). */

export type Role = 'admin' | 'editor' | 'reviewer' | 'operator' | 'analyst';
export const ROLES: Role[] = ['admin', 'editor', 'reviewer', 'operator', 'analyst'];

export interface Page<T> {
  items: T[];
  page: number;
  page_size: number;
  total: number;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  request_id: string | null;
  details: unknown;
}

export interface TokenOut {
  access_token: string;
  token_type?: string;
  expires_in: number;
}

export interface User {
  id: number;
  email: string;
  full_name: string;
  roles: string[];
  active: boolean;
  last_login_at: string | null;
  version: number;
}

export interface UserCreate {
  email: string;
  full_name: string;
  password: string;
  roles: Role[];
}

export interface UserPatch {
  version: number;
  full_name?: string;
  roles?: Role[];
  active?: boolean;
  password?: string;
}

export type AdapterType = 'manual' | 'csv' | 'json_api' | 'accesstrade' | 'mock';
export const ADAPTER_TYPES: AdapterType[] = ['manual', 'csv', 'json_api', 'accesstrade', 'mock'];

export interface Website {
  id: number;
  domain: string;
  name: string;
  base_url: string;
  timezone: string;
  adapter_type: string;
  config_json: Record<string, unknown>;
  enabled: boolean;
  weight: number;
  canonical_website_id: number | null;
  notes: string;
  last_sync_at: string | null;
  last_sync_success_at: string | null;
  last_sync_status: string | null;
  last_sync_error: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface WebsiteCreate {
  domain: string;
  name: string;
  base_url: string;
  timezone: string;
  adapter_type: AdapterType;
  config_json: Record<string, unknown>;
  enabled: boolean;
  weight: number;
  canonical_website_id: number | null;
  notes: string;
}

export type WebsitePatch = { version: number } & Partial<Omit<WebsiteCreate, 'domain'>>;

export interface Brand {
  id: number;
  slug: string;
  name: string;
  assets_json: Record<string, unknown>;
  /** Decimal serialised as a string by the backend, e.g. "1500.00". */
  default_commission_amount: string | null;
  currency: string;
  version: number;
}

export interface BrandCreate {
  slug: string;
  name: string;
  assets_json: Record<string, unknown>;
  default_commission_amount: string | null;
  currency: string;
}

export type BrandPatch = { version: number } & Partial<Omit<BrandCreate, 'slug'>>;

export type VoucherStatus = 'unverified' | 'pending_review' | 'verified' | 'expired' | 'revoked';
export const VOUCHER_STATUSES: VoucherStatus[] = ['unverified', 'pending_review', 'verified', 'expired', 'revoked'];

export interface Voucher {
  id: number;
  website_id: number;
  brand_id: number;
  external_id: string | null;
  offer_key: string;
  title: string;
  description: string;
  conditions: string;
  source_url: string | null;
  landing_url: string | null;
  affiliate_url: string | null;
  source_provider: string | null;
  starts_at: string | null;
  expires_at: string | null;
  status: string;
  verified_at: string | null;
  verified_by: number | null;
  evidence_ref: string | null;
  source_checked_at: string | null;
  revoked_reason: string | null;
  commission_amount: string | null;
  currency: string;
  origin: string;
  is_demo: boolean;
  current_revision: number;
  version: number;
  created_at: string;
  updated_at: string;
  stale: boolean;
  eligibility: string[];
}

export interface VoucherCreate {
  website_id: number;
  brand_id: number;
  external_id?: string | null;
  title: string;
  description?: string;
  conditions?: string;
  source_url?: string | null;
  landing_url?: string | null;
  affiliate_url?: string | null;
  starts_at?: string | null;
  expires_at?: string | null;
  commission_amount?: string | null;
  currency?: string;
  status?: 'unverified' | 'pending_review' | null;
}

export interface VoucherPatch {
  version: number;
  brand_id?: number;
  external_id?: string | null;
  title?: string;
  description?: string;
  conditions?: string;
  source_url?: string | null;
  landing_url?: string | null;
  affiliate_url?: string | null;
  starts_at?: string | null;
  expires_at?: string | null;
  commission_amount?: string | null;
  currency?: string;
}

export interface VoucherRevision {
  revision: number;
  payload_hash: string;
  snapshot_json: Record<string, unknown>;
  reason: string;
  created_by: number | null;
  created_at: string;
}

export type VoucherSort = 'expires_at' | '-created_at' | 'title';

export interface CsvRowError {
  field: string;
  code: string;
  message: string;
}

export interface CsvPreviewRow {
  line: number;
  action: string;
  errors: CsvRowError[];
  status_after: string | null;
  external_id: string | null;
  title: string | null;
}

export interface CsvSummary {
  total: number;
  valid: number;
  invalid: number;
  create: number;
  update: number;
  unchanged: number;
}

export interface CsvPreview {
  mode: 'preview';
  summary: CsvSummary;
  rows: CsvPreviewRow[];
}

export interface CsvCommitResult {
  mode: 'commit';
  summary: CsvSummary;
  created_ids: number[];
  updated_ids: number[];
}

export interface SyncSkippedItem {
  external_id: string | null;
  issues: unknown[];
  details?: unknown;
}

export interface SyncResult {
  fetched?: number;
  pages?: number;
  created?: number;
  updated?: number;
  unchanged?: number;
  skipped?: number;
  skipped_items?: SyncSkippedItem[];
}

export interface Job {
  id: number;
  type: string;
  status: string;
  payload_json: Record<string, unknown>;
  result_json: SyncResult | null;
  error: string | null;
  attempts: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface AuditEntry {
  id: number;
  actor_id: number | null;
  action: string;
  object_type: string;
  object_id: string | null;
  reason: string | null;
  sanitized_diff: Record<string, unknown> | null;
  request_id: string | null;
  occurred_at: string;
}

export interface GlobalStop {
  paused: boolean;
  reason: string | null;
  updated_by: number | null;
  updated_at: string | null;
}

export interface SystemInfo {
  app_env: string;
  version: string;
  timezone: string;
  demo_mode: boolean;
  allowed_website_domains: string[];
}

/* ===================== M2 — backend/app/api/schemas_m2.py ===================== */

export type Channel = 'facebook_group' | 'facebook_page' | 'telegram_channel';
export const CHANNELS: Channel[] = ['facebook_group', 'facebook_page', 'telegram_channel'];

export type PermissionStatus = 'unverified' | 'allowed' | 'denied' | 'revoked';
export const PERMISSION_STATUSES: PermissionStatus[] = ['unverified', 'allowed', 'denied', 'revoked'];

export interface Destination {
  id: number;
  channel: string;
  external_id: string;
  name: string;
  url: string;
  enabled: boolean;
  timezone: string;
  permission_status: string;
  allows_affiliate: boolean;
  rules_text: string;
  evidence_ref: string | null;
  checked_at: string | null;
  checked_by: number | null;
  revoked_reason: string | null;
  max_posts_per_window: number;
  window_minutes: number;
  dedup_window_days: number;
  use_redirect: boolean;
  allowed_brand_slugs: string[];
  secret_ref: string | null;
  paused_reason: string | null;
  /** M3: an encrypted token is stored server-side (the token itself is never returned). */
  has_credential: boolean;
  credential_set_at: string | null;
  credential_expires_at: string | null;
  notes: string;
  version: number;
  created_at: string;
}

export interface DestinationCreate {
  channel: Channel;
  name: string;
  url: string;
  timezone?: string;
  rules_text: string;
  max_posts_per_window: number;
  window_minutes: number;
  dedup_window_days: number;
  use_redirect: boolean;
  allowed_brand_slugs: string[];
  secret_ref?: string | null;
  notes: string;
}

export type DestinationPatch = { version: number; enabled?: boolean } & Partial<Omit<DestinationCreate, 'channel'>>;

export interface DestinationVerifyIn {
  version: number;
  allows_affiliate: boolean;
  evidence_ref: string;
  rules_text?: string | null;
}

export interface DestinationRevokeResult {
  destination: Destination;
  cancelled_posts: number;
}

export interface Template {
  id: number;
  name: string;
  channel: string | null;
  brand_id: number | null;
  content_type: string;
  body: string;
  active: boolean;
  version: number;
}

export type CampaignStatus = 'draft' | 'active' | 'paused' | 'ended' | 'cancelled';
export const CAMPAIGN_STATUSES: CampaignStatus[] = ['draft', 'active', 'paused', 'ended', 'cancelled'];

/** {website_id (string key): weight 0-100}. */
export type Allocation = Record<string, number>;

export interface Campaign {
  id: number;
  name: string;
  slug: string;
  brand_id: number | null;
  start_at: string;
  end_at: string;
  status: string;
  allocation_json: Record<string, unknown>;
  audience: string;
  /** Decimal serialised as a string. */
  cost_budget: string | null;
  currency: string;
  owner_id: number | null;
  notes: string;
  version: number;
}

export interface CampaignCreate {
  name: string;
  slug: string;
  brand_id: number | null;
  start_at: string;
  end_at: string;
  allocation_json: Allocation;
  audience: string;
  cost_budget: string | null;
  currency: string;
  notes: string;
}

export interface CampaignPatch {
  version: number;
  name?: string;
  start_at?: string;
  end_at?: string;
  status?: CampaignStatus;
  allocation_json?: Allocation;
  audience?: string;
  cost_budget?: string | null;
  notes?: string;
}

export type BannerSize = '1080x1080' | '1080x1350';
export const BANNER_SIZES: BannerSize[] = ['1080x1080', '1080x1350'];

export interface GenerateIn {
  voucher_ids: number[];
  destination_ids: number[];
  template_id: number | null;
  banner_size: BannerSize | null;
  propose_schedule: boolean;
  content_type: 'offer' | 'guide';
}

export interface GenerateSkipped {
  voucher_id: number;
  destination_id: number;
  reasons: string[];
}

export interface GenerateResult {
  created_post_ids: number[];
  skipped: GenerateSkipped[];
}

export type PostStatus =
  | 'DRAFT'
  | 'IN_REVIEW'
  | 'APPROVED'
  | 'SCHEDULED'
  | 'PUBLISHING'
  | 'PUBLISHED'
  | 'MANUAL_READY'
  | 'MANUAL_REPORTED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'FAILED'
  | 'UNKNOWN';
export const POST_STATUSES: PostStatus[] = [
  'DRAFT',
  'IN_REVIEW',
  'APPROVED',
  'SCHEDULED',
  'MANUAL_READY',
  'MANUAL_REPORTED',
  'PUBLISHING',
  'PUBLISHED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED',
  'FAILED',
  'UNKNOWN',
];

export interface Post {
  id: number;
  campaign_id: number;
  voucher_id: number;
  voucher_revision: number;
  offer_key: string;
  destination_id: number;
  website_id: number;
  template_id: number | null;
  content_type: string;
  scheduled_at: string | null;
  headline: string;
  body: string;
  link_url: string;
  media_id: number | null;
  content_hash: string;
  status: string;
  approval_id: number | null;
  external_post_id: string | null;
  permalink: string | null;
  manual_outcome: string | null;
  evidence_level: string | null;
  reported_by: number | null;
  reported_at: string | null;
  published_at: string | null;
  last_error: string | null;
  created_by: number | null;
  version: number;
  created_at: string;
  updated_at: string;
  /** Current guard reasons (empty = OK for the next step). */
  guard: string[];
}

export interface PostPatch {
  version: number;
  body?: string;
  headline?: string;
  media_id?: number | null;
  scheduled_at?: string | null;
}

export interface Media {
  id: number;
  mime: string;
  checksum: string;
  size_bytes: number;
  rights_source: string;
  width: number;
  height: number;
  alt_text: string;
  voucher_id: number | null;
  voucher_revision: number | null;
  kind: string;
  created_at: string;
}

export interface Approval {
  id: number;
  content_hash: string;
  decision: string;
  reviewer_id: number | null;
  reason: string | null;
  decided_at: string;
}

export type ManualOutcome = 'posted' | 'pending_admin' | 'failed';

export interface ManualConfirmIn {
  version: number;
  outcome: ManualOutcome;
  permalink: string | null;
  note: string | null;
}

export interface AssistantItem {
  post: Post;
  /** `channel` / `external_id` were added in M3 (optional for older servers). */
  destination: { id: number; name: string; url: string; rules_text: string; channel?: string; external_id?: string };
  blocked_reasons: string[];
  can_post: boolean;
}

export interface AssistantQueue {
  items: AssistantItem[];
}

/* ===================== M3 — publishing ops (backend/app/api/content.py, schemas_m2.py) ===================== */

export interface PublishAttempt {
  attempt_no: number;
  provider: string;
  /** published | rate_limited | transient | auth_error | permanent | unknown */
  outcome: string;
  provider_code: string | null;
  sanitized_error: string | null;
  external_id: string | null;
  retry_after_seconds: number | null;
  started_at: string;
  ended_at: string | null;
}

export type ReconcileOutcome = 'published' | 'not_published';

export interface ReconcileIn {
  version: number;
  outcome: ReconcileOutcome;
  external_id: string | null;
  permalink: string | null;
  note: string;
}

export interface CredentialIn {
  version: number;
  token: string;
  expires_at: string | null;
}

export interface CredentialCheck {
  ok: boolean;
  provider_code: string | null;
  error: string | null;
}

export interface Notification {
  id: number;
  kind: string;
  /** info | warning | critical */
  severity: string;
  title: string;
  body: string;
  object_type: string | null;
  object_id: string | null;
  created_at: string;
  acknowledged_at: string | null;
  acknowledged_by: number | null;
}

/* ===================== M4 — analytics & affiliate (backend/app/api/analytics.py) ===================== */

/** KPI block (backend/app/services/analytics.py `_kpis`). `null` = N/A (no data source), never estimated. */
export interface Kpis {
  clicks: number | null;
  orders_approved: number;
  orders_pending: number;
  orders_rejected: number;
  orders_reversed: number;
  /** Decimal as string. */
  commission_approved: string;
  commission_pending: string;
  conversion_rate: number | null;
  epc: number | null;
  ctr: number | null;
  roi: number | null;
}

export interface AnalyticsSummary extends Kpis {
  range: { start: string; end: string };
  bot_clicks_filtered: number;
  orders_unattributed: number;
  posts_published: number;
  notes: string[];
}

export type BreakdownBy = 'websites' | 'destinations' | 'posts';

export interface BreakdownRow extends Kpis {
  id: number;
  name: string;
}

export interface Recommendations {
  status: 'insufficient_data' | 'ok';
  min_clicks?: number;
  min_orders?: number;
  websites: BreakdownRow[];
  /** {website_id: percent} — a suggestion only; never applied automatically. */
  suggested_allocation: Record<string, number> | null;
  message: string;
}

export type ExportKind = 'posts' | 'websites' | 'destinations' | 'orders';

export type OrderStatus = 'pending' | 'approved' | 'rejected' | 'reversed';
export const ORDER_STATUSES: OrderStatus[] = ['pending', 'approved', 'rejected', 'reversed'];

export interface AffiliateOrder {
  id: number;
  provider: string;
  external_order_id: string;
  subid: string | null;
  post_id: number | null;
  website_id: number | null;
  merchant: string | null;
  status: string;
  commission: string;
  currency: string;
  occurred_at: string;
  source: string;
}

export interface AffiliateOrderEvent {
  from_status: string | null;
  to_status: string;
  commission: string;
  source: string;
  recorded_at: string;
  note: string | null;
}

export interface AffiliateImportRow {
  line: number;
  external_order_id: string | null;
  errors: { field: string; message: string }[];
}

export interface AffiliateImportPreview {
  mode: 'preview';
  summary: { total: number; invalid: number };
  rows: AffiliateImportRow[];
}

export interface AffiliateImportCommit {
  mode: 'commit';
  summary: { total: number; invalid: number };
  /** created | updated | unchanged | stale | duplicate_event → count */
  outcomes: Record<string, number>;
}

export interface AffiliateSyncStarted {
  job_id: number;
  status: string;
}

/** Light row returned by GET /calendar (no body). */
export type CalendarItem = Pick<
  Post,
  'id' | 'status' | 'scheduled_at' | 'destination_id' | 'website_id' | 'campaign_id' | 'voucher_id' | 'headline' | 'version'
>;
