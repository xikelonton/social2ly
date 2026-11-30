import type { User } from '../types/api';

/** Client-side role gate (UI only — the server enforces RBAC). Admin implicitly has every role. */
export function hasRole(user: User | null | undefined, ...roles: string[]): boolean {
  if (!user) return false;
  if (user.roles.includes('admin')) return true;
  return roles.some((r) => user.roles.includes(r));
}

/** Only allow in-app relative paths as post-login redirect targets (prevents open redirects). */
export function safeRedirectPath(p: unknown): string {
  if (typeof p !== 'string' || !p.startsWith('/') || p.startsWith('//') || p.includes('\\')) return '/';
  if (p.startsWith('/login')) return '/';
  return p;
}
