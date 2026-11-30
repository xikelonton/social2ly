# 2ly Marketing Hub — Admin frontend (M1–M4)

Vite + React 18 + TypeScript (strict) + react-router-dom v6. No UI kit; hand-written CSS. UI language: Vietnamese;
times are displayed in Asia/Ho_Chi_Minh (UTC+07:00) and sent to the API with an explicit `+07:00` offset.

## Commands

```bash
npm ci                # or: npm install
npm run dev           # http://localhost:5173 — proxies /api and /health to http://localhost:8000
                      # (override with VITE_BACKEND_URL=http://host:port npm run dev)
npm run typecheck     # tsc -b
npm test              # vitest run (jsdom)
npm run build         # tsc -b && vite build → dist/
```

Production: serve `dist/` as static files with SPA fallback to `index.html`, and proxy `/api/` to the backend on the
same origin (the refresh cookie is `SameSite=Strict`, path `/api/v1/auth`).

## Layout

- `src/api/` — `client.ts` (fetch wrapper: in-memory bearer token, silent refresh, 401 → refresh → retry once,
  error envelope `{code,message,request_id,details}`), `endpoints.ts` (typed endpoint wrappers).
- `src/types/api.ts` — types mirroring `backend/app/api/schemas.py`.
- `src/lib/` — datetime (+07:00) helpers, Vietnamese labels, role gate, CSV template, small hooks.
- `src/components/` — layout/sidebar, auth + system status providers, shared UI (modal, confirm, error box…).
- `src/pages/` — Login, Dashboard, Websites, Brands, Vouchers (list/new/detail/import), Users, Audit, Settings;
  M2: Groups/Channels (`/destinations`), Campaigns (`/campaigns`, `/campaigns/:id` with the Generate wizard),
  Content/Media posts (`/posts`, `/posts/:id`), Approval (`/approval`), Calendar (`/calendar`, week view in VN time),
  Publish Queue / Group Assistant (`/assistant` — the operator posts by hand; the system never posts to groups).
- M3 (publishing ops): post detail shows publish attempts, external id/permalink, **Thử lại** (FAILED only; 409
  `unsafe_retry` explained) and **Đối soát** for UNKNOWN (never retried automatically). `/destinations/:id`: pause/resume
  with `paused_reason` (auto-pause on auth error), write-only API token for Page/Telegram (admin; never rendered back),
  "Kiểm tra token" (409 `provider_unavailable` = PUBLISH_MODE=off). Notifications: header bell (unacked count, polled
  every 60 s while the tab is visible) and `/notifications` with "Đã xem".
- M4: `/analytics` (VN date range → `+07:00` ISO, KPI cards — `null` is shown as **N/A**, never estimated —, sortable
  breakdown tabs, EPC-based allocation suggestion that is only applied by hand on the campaign page, CSV export via
  authenticated blob download); `/affiliate` (orders + per-order event drawer, CSV import preview → commit with
  Idempotency-Key, template from `AFFILIATE_CSV_COLUMNS`, AccessTrade sync ≤ 31 days with job polling).
- Guard failures (409 `guard_failed`) are rendered as a list of reasons using `REASON_LABELS` in `src/lib/labels.ts`
  (mirror of `backend/app/services/posts.py`). Banners are fetched with the bearer token and shown via blob URLs.

Security notes: the access token is never written to web storage; `dangerouslySetInnerHTML` is not used; external
links open with `rel="noopener noreferrer"` and only for http(s) URLs; post-login redirects accept in-app paths only.
Role-based button gating is cosmetic — the server enforces RBAC.

> Windows: chạy `npm test` từ PowerShell/cmd (`C:\...`). Trong Git Bash, đường dẫn ổ `c:` viết thường có thể khiến vitest nạp module 2 lần (lỗi "failed to find the current suite"). CI Linux không bị.
