/** Exact header expected by backend/app/services/csv_import.py (COLUMNS). Keep in sync. */
export const CSV_COLUMNS = [
  'website_domain',
  'brand_slug',
  'external_id',
  'title',
  'description',
  'conditions',
  'source_url',
  'landing_url',
  'starts_at',
  'expires_at',
  'commission_amount',
  'currency',
] as const;

export const CSV_REQUIRED = ['website_domain', 'brand_slug', 'title'] as const;

/** UTF-8 (with BOM so Excel opens it correctly) CSV template containing only the header row. */
export function csvTemplate(): string {
  return `﻿${CSV_COLUMNS.join(',')}\r\n`;
}

export function downloadText(filename: string, text: string, mime = 'text/csv;charset=utf-8'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Header of the affiliate orders CSV (backend/app/services/affiliate.py CSV_COLUMNS). Keep in sync. */
export const AFFILIATE_CSV_COLUMNS = [
  'provider',
  'external_order_id',
  'status',
  'commission',
  'currency',
  'occurred_at',
  'subid',
  'order_value',
  'merchant',
  'updated_at',
] as const;

export const AFFILIATE_CSV_REQUIRED = ['provider', 'external_order_id', 'status', 'commission', 'occurred_at'] as const;

export function affiliateCsvTemplate(): string {
  return `﻿${AFFILIATE_CSV_COLUMNS.join(',')}\r\n`;
}

/** Save a Blob (e.g. an authenticated CSV download) under `filename`. */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
