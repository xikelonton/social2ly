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

export type AdapterType = 'manual' | 'csv' | 'json_api' | 'mock';
export const ADAPTER_TYPES: AdapterType[] = ['manual', 'csv', 'json_api', 'mock'];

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
