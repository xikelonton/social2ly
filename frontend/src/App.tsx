import { Link, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './components/AuthProvider';
import { RequireAuth, RequireRole } from './components/Guards';
import { Layout } from './components/Layout';
import { SystemStatusProvider } from './components/SystemStatus';
import { ApprovalPage } from './pages/ApprovalPage';
import { AssistantPage } from './pages/AssistantPage';
import { AuditPage } from './pages/AuditPage';
import { CalendarPage } from './pages/CalendarPage';
import { CampaignDetailPage } from './pages/CampaignDetailPage';
import { CampaignsPage } from './pages/CampaignsPage';
import { AffiliatePage } from './pages/AffiliatePage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { DestinationDetailPage } from './pages/DestinationDetailPage';
import { DestinationsPage } from './pages/DestinationsPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { PostDetailPage } from './pages/PostDetailPage';
import { PostsPage } from './pages/PostsPage';
import { BrandsPage } from './pages/BrandsPage';
import { DashboardPage } from './pages/DashboardPage';
import { LoginPage } from './pages/LoginPage';
import { SettingsPage } from './pages/SettingsPage';
import { UsersPage } from './pages/UsersPage';
import { VoucherDetailPage } from './pages/VoucherDetailPage';
import { VoucherImportPage } from './pages/VoucherImportPage';
import { VoucherNewPage } from './pages/VoucherNewPage';
import { VouchersPage } from './pages/VouchersPage';
import { WebsitesPage } from './pages/WebsitesPage';

function NotFound() {
  return (
    <div className="state state-empty">
      <h1>Không tìm thấy trang</h1>
      <Link to="/">Về Dashboard</Link>
    </div>
  );
}

export function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route
          element={
            <RequireAuth>
              <SystemStatusProvider>
                <Layout />
              </SystemStatusProvider>
            </RequireAuth>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route path="websites" element={<WebsitesPage />} />
          <Route path="brands" element={<BrandsPage />} />
          <Route path="vouchers" element={<VouchersPage />} />
          <Route
            path="vouchers/new"
            element={
              <RequireRole roles={['editor']}>
                <VoucherNewPage />
              </RequireRole>
            }
          />
          <Route
            path="vouchers/import"
            element={
              <RequireRole roles={['editor']}>
                <VoucherImportPage />
              </RequireRole>
            }
          />
          <Route path="vouchers/:id" element={<VoucherDetailPage />} />
          <Route path="destinations" element={<DestinationsPage />} />
          <Route path="destinations/:id" element={<DestinationDetailPage />} />
          <Route path="campaigns" element={<CampaignsPage />} />
          <Route path="campaigns/:id" element={<CampaignDetailPage />} />
          <Route path="posts" element={<PostsPage />} />
          <Route path="posts/:id" element={<PostDetailPage />} />
          <Route path="approval" element={<ApprovalPage />} />
          <Route path="calendar" element={<CalendarPage />} />
          <Route
            path="assistant"
            element={
              <RequireRole roles={['operator', 'reviewer']}>
                <AssistantPage />
              </RequireRole>
            }
          />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route
            path="analytics"
            element={
              <RequireRole roles={['analyst']}>
                <AnalyticsPage />
              </RequireRole>
            }
          />
          <Route
            path="affiliate"
            element={
              <RequireRole roles={['analyst', 'editor']}>
                <AffiliatePage />
              </RequireRole>
            }
          />
          <Route
            path="users"
            element={
              <RequireRole roles={['admin']}>
                <UsersPage />
              </RequireRole>
            }
          />
          <Route
            path="audit"
            element={
              <RequireRole roles={['admin', 'analyst']}>
                <AuditPage />
              </RequireRole>
            }
          />
          <Route
            path="settings"
            element={
              <RequireRole roles={['admin']}>
                <SettingsPage />
              </RequireRole>
            }
          />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </AuthProvider>
  );
}
