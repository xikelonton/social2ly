# 2ly Marketing Hub — Admin frontend (M1)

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
- `src/pages/` — Login, Dashboard, Websites, Brands, Vouchers (list/new/detail/import), Users, Audit, Settings.

Security notes: the access token is never written to web storage; `dangerouslySetInnerHTML` is not used; external
links open with `rel="noopener noreferrer"` and only for http(s) URLs; post-login redirects accept in-app paths only.
Role-based button gating is cosmetic — the server enforces RBAC.
