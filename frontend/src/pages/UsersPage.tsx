import { useState, type FormEvent } from 'react';
import { fieldErrors } from '../api/client';
import { api } from '../api/endpoints';
import { useAuth } from '../components/AuthProvider';
import { Badge, ConfirmDialog, Empty, ErrorBox, Field, Loading, Modal, PageHeader, Pagination } from '../components/ui';
import { formatVN } from '../lib/datetime';
import { ROLE_LABELS } from '../lib/labels';
import { useAsync } from '../lib/useAsync';
import { ROLES, type Role, type User, type UserPatch } from '../types/api';

const PAGE_SIZE = 50;
const MIN_PASSWORD = 12;

function RoleCheckboxes({ value, onChange, idPrefix }: { value: Role[]; onChange: (r: Role[]) => void; idPrefix: string }) {
  return (
    <fieldset className="role-set">
      <legend>
        Vai trò <span className="required" aria-hidden="true">*</span>
      </legend>
      {ROLES.map((r) => (
        <label key={r} htmlFor={`${idPrefix}-${r}`}>
          <input
            id={`${idPrefix}-${r}`}
            type="checkbox"
            checked={value.includes(r)}
            onChange={(e) => onChange(e.target.checked ? [...value, r] : value.filter((x) => x !== r))}
          />{' '}
          {ROLE_LABELS[r]} <span className="muted small">({r})</span>
        </label>
      ))}
    </fieldset>
  );
}

function UserForm({ target, me, onDone }: { target?: User; me: User | null; onDone: (changed: boolean) => void }) {
  const [email, setEmail] = useState(target?.email ?? '');
  const [fullName, setFullName] = useState(target?.full_name ?? '');
  const [roles, setRoles] = useState<Role[]>((target?.roles as Role[]) ?? []);
  const [active, setActive] = useState(target?.active ?? true);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const errs = fieldErrors(error);
  const isSelf = !!target && target.id === me?.id;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (roles.length === 0) throw new Error('Cần chọn ít nhất một vai trò');
      if ((!target || password) && password.length < MIN_PASSWORD) {
        throw new Error(`Mật khẩu tối thiểu ${MIN_PASSWORD} ký tự`);
      }
      if (!target) {
        await api.createUser({ email: email.trim(), full_name: fullName.trim(), password, roles });
      } else {
        const body: UserPatch = { version: target.version };
        if (fullName.trim() !== target.full_name) body.full_name = fullName.trim();
        const sortedNew = [...roles].sort().join(',');
        if (sortedNew !== [...target.roles].sort().join(',')) body.roles = roles;
        if (active !== target.active) body.active = active;
        if (password) body.password = password;
        if (Object.keys(body).length > 1) await api.patchUser(target.id, body);
      }
      onDone(true);
    } catch (e) {
      setError(e);
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const deactivating = !!target && target.active && !active;
    if (deactivating || (target && password)) setConfirm(true);
    else void save();
  };

  return (
    <Modal title={target ? `Sửa người dùng ${target.email}` : 'Thêm người dùng'} onClose={() => onDone(false)}>
      <form onSubmit={onSubmit}>
        <ErrorBox error={error} />
        <Field label="Email" htmlFor="u-email" required error={errs.email}>
          <input id="u-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={!!target} autoComplete="off" />
        </Field>
        <Field label="Họ tên" htmlFor="u-name" error={errs.full_name}>
          <input id="u-name" value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={255} />
        </Field>
        <RoleCheckboxes value={roles} onChange={setRoles} idPrefix="u-role" />
        {errs.roles && <div className="field-error">{errs.roles}</div>}
        {target && (
          <div className="field field-check">
            <label>
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} disabled={isSelf} /> Đang hoạt
              động
            </label>
            {isSelf && <div className="field-hint">Không thể tự vô hiệu hóa tài khoản của mình.</div>}
          </div>
        )}
        <Field
          label={target ? 'Đặt lại mật khẩu' : 'Mật khẩu'}
          htmlFor="u-password"
          required={!target}
          error={errs.password}
          hint={target ? `Để trống nếu không đổi. Tối thiểu ${MIN_PASSWORD} ký tự; đổi mật khẩu sẽ đăng xuất mọi phiên.` : `Tối thiểu ${MIN_PASSWORD} ký tự`}
        >
          <input
            id="u-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required={!target}
            minLength={MIN_PASSWORD}
            autoComplete="new-password"
          />
        </Field>
        <div className="form-actions">
          <button type="button" className="btn" onClick={() => onDone(false)} disabled={busy}>
            Hủy
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Đang lưu…' : 'Lưu'}
          </button>
        </div>
      </form>
      {confirm && target && (
        <ConfirmDialog
          title="Xác nhận thay đổi"
          danger
          busy={busy}
          message={
            <ul>
              {target.active && !active && (
                <li>
                  Vô hiệu hóa <strong>{target.email}</strong>: người dùng bị đăng xuất và không thể đăng nhập.
                </li>
              )}
              {password && <li>Đặt lại mật khẩu: mọi phiên đăng nhập hiện tại của người dùng sẽ bị thu hồi.</li>}
            </ul>
          }
          onConfirm={() => void save()}
          onCancel={() => setConfirm(false)}
        />
      )}
    </Modal>
  );
}

export function UsersPage() {
  const { user: me } = useAuth();
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useAsync(() => api.users(page, PAGE_SIZE), [page]);
  const [editing, setEditing] = useState<User | 'new' | null>(null);

  return (
    <>
      <PageHeader
        title="Người dùng"
        actions={
          <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
            + Thêm người dùng
          </button>
        }
      />
      {loading && !data && <Loading />}
      <ErrorBox error={error} onRetry={reload} />
      {data && data.items.length === 0 && <Empty>Chưa có người dùng.</Empty>}
      {data && data.items.length > 0 && (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Email</th>
                  <th scope="col">Họ tên</th>
                  <th scope="col">Vai trò</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Đăng nhập gần nhất</th>
                  <th scope="col">
                    <span className="sr-only">Thao tác</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((u) => (
                  <tr key={u.id}>
                    <td>
                      {u.email} {u.id === me?.id && <Badge tone="badge-blue">bạn</Badge>}
                    </td>
                    <td>{u.full_name || '—'}</td>
                    <td>{u.roles.map((r) => ROLE_LABELS[r] ?? r).join(', ')}</td>
                    <td>{u.active ? <Badge tone="badge-green">Hoạt động</Badge> : <Badge tone="badge-red">Vô hiệu</Badge>}</td>
                    <td>{formatVN(u.last_login_at)}</td>
                    <td className="actions">
                      <button type="button" className="btn btn-small" onClick={() => setEditing(u)}>
                        Sửa
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={setPage} />
        </>
      )}
      {editing && (
        <UserForm
          target={editing === 'new' ? undefined : editing}
          me={me}
          onDone={(changed) => {
            setEditing(null);
            if (changed) reload();
          }}
        />
      )}
    </>
  );
}
