import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './AuthProvider';
import { NotificationBell } from './NotificationBell';
import { useSystemStatus } from './SystemStatus';
import { ROLE_LABELS } from '../lib/labels';
import { formatVN } from '../lib/datetime';

interface NavItem {
  to: string;
  label: string;
  /** Milestone badge for sections not yet implemented (rendered disabled). */
  milestone?: string;
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard' },
  { to: '/websites', label: 'Websites' },
  { to: '/brands', label: 'Brands' },
  { to: '/vouchers', label: 'Vouchers' },
  { to: '/destinations', label: 'Groups/Channels' },
  { to: '/campaigns', label: 'Campaigns' },
  { to: '/calendar', label: 'Calendar' },
  { to: '/posts', label: 'Content/Media' },
  { to: '/approval', label: 'Approval' },
  { to: '/assistant', label: 'Publish Queue' },
  { to: '/analytics', label: 'Analytics' },
  { to: '/affiliate', label: 'Affiliate' },
  { to: '/notifications', label: 'Notifications' },
  { to: '/settings', label: 'Settings' },
  { to: '/audit', label: 'Audit' },
  { to: '/users', label: 'Users' },
];

export function Layout() {
  const { user, logout } = useAuth();
  const { info, globalStop } = useSystemStatus();
  const [navOpen, setNavOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => setNavOpen(false), [location.pathname]);

  const showDemo = info !== null && (info.demo_mode || info.app_env !== 'production');

  const onLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className={navOpen ? 'app nav-open' : 'app'}>
      <a href="#main" className="skip-link">
        Bỏ qua tới nội dung
      </a>
      <aside className="sidebar" id="sidebar" aria-label="Điều hướng chính">
        <div className="brand">
          <span className="brand-logo" aria-hidden="true">
            2ly
          </span>
          <span>Marketing Hub</span>
        </div>
        <nav>
          <ul>
            {NAV_ITEMS.map((item) =>
              item.milestone ? (
                <li key={item.to}>
                  <span className="nav-link nav-disabled" aria-disabled="true" title={`Sẽ có ở ${item.milestone}`}>
                    {item.label}
                    <span className="nav-badge">{item.milestone}</span>
                  </span>
                </li>
              ) : (
                <li key={item.to}>
                  <NavLink to={item.to} end={item.to === '/'} className="nav-link">
                    {item.label}
                  </NavLink>
                </li>
              ),
            )}
          </ul>
        </nav>
        {info && <div className="sidebar-footer">v{info.version} · {info.app_env}</div>}
      </aside>
      <div className="nav-scrim" onClick={() => setNavOpen(false)} aria-hidden="true" />
      <div className="main-col">
        <header className="topbar">
          <button
            type="button"
            className="nav-toggle"
            aria-controls="sidebar"
            aria-expanded={navOpen}
            aria-label={navOpen ? 'Đóng menu' : 'Mở menu'}
            onClick={() => setNavOpen((o) => !o)}
          >
            <span aria-hidden="true">☰</span>
          </button>
          <div className="topbar-spacer" />
          {user && <NotificationBell />}
          {user && (
            <div className="user-box">
              <span className="user-email" title={user.full_name || user.email}>
                {user.email}
              </span>
              <span className="user-roles">{user.roles.map((r) => ROLE_LABELS[r] ?? r).join(', ')}</span>
              <button type="button" className="btn btn-small" onClick={onLogout}>
                Đăng xuất
              </button>
            </div>
          )}
        </header>
        {globalStop?.paused && (
          <div className="banner banner-red" role="alert">
            <strong>ĐANG DỪNG KHẨN CẤP TOÀN HỆ THỐNG.</strong> Mọi voucher không đủ điều kiện đăng.
            {globalStop.reason && <> Lý do: {globalStop.reason}.</>}
            {globalStop.updated_at && <> (từ {formatVN(globalStop.updated_at)})</>}
          </div>
        )}
        {showDemo && (
          <div className="banner banner-amber" role="status">
            <strong>DEMO</strong> — môi trường <code>{info.app_env}</code>
            {info.demo_mode ? ', dữ liệu demo không bao giờ được đăng thật.' : ', không phải production.'}
          </div>
        )}
        <main id="main" className="content" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
