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
