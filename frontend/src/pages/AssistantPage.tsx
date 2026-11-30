import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/endpoints';
import { useAuth } from '../components/AuthProvider';
import { downloadMedia, ReasonList } from '../components/content';
import { Empty, ErrorBox, Field, Loading, PageHeader } from '../components/ui';
import { formatVN } from '../lib/datetime';
import { permalinkHint } from '../lib/format';
import { OUTCOME_LABELS } from '../lib/labels';
import { hasRole } from '../lib/roles';
import { useAsync } from '../lib/useAsync';
import type { AssistantItem, ManualOutcome, Post } from '../types/api';

const OUTCOMES: ManualOutcome[] = ['posted', 'pending_admin', 'failed'];

function isHttpUrl(u: string): boolean {
  return /^https?:\/\//i.test(u);
}

export function AssistantCard({
  item,
  canConfirm,
  onConfirmed,
}: {
  item: AssistantItem;
  canConfirm: boolean;
  onConfirmed: (p: Post) => void;
}) {
  const { post, destination, blocked_reasons, can_post } = item;
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const [dlError, setDlError] = useState<unknown>(null);
  const [outcome, setOutcome] = useState<ManualOutcome>('posted');
  const [permalink, setPermalink] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const needsPermalink = outcome === 'posted' || outcome === 'pending_admin';
  const idp = `as-${post.id}`;
  const hint = permalinkHint(destination.channel, destination.external_id);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(post.body);
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
  };

  const download = async () => {
    if (!post.media_id) return;
    setDlError(null);
    try {
      await downloadMedia(post.media_id);
    } catch (e) {
      setDlError(e);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const link = permalink.trim();
    if (needsPermalink && !link) {
      setLocalError('Cần dán permalink bài đã đăng (hoặc bài chờ admin duyệt).');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const p = await api.manualConfirm(post.id, {
        version: post.version,
        outcome,
        permalink: needsPermalink ? link : link || null,
        note: note.trim() || null,
      });
      onConfirmed(p);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <article className={can_post ? 'card assist-card' : 'card assist-card is-blocked'} aria-labelledby={`${idp}-title`}>
      <header>
        <h2 id={`${idp}-title`}>{destination.name}</h2>
        <div className="muted small">
          <Link to={`/posts/${post.id}`}>Bài #{post.id}</Link> · Lịch {formatVN(post.scheduled_at)}
        </div>
      </header>
      {destination.rules_text && (
        <details className="assist-rules">
          <summary>Nội quy nhóm</summary>
          <p className="pre-line small">{destination.rules_text}</p>
        </details>
      )}
      {!can_post ? (
        <div className="alert alert-error" role="alert">
          <strong>Không được đăng bài này.</strong>
          <ReasonList reasons={blocked_reasons} />
        </div>
      ) : (
        <>
          <pre className="post-body">{post.body}</pre>
          <div className="assist-actions">
            <button type="button" className="btn btn-primary" onClick={() => void copy()}>
              Copy nội dung
            </button>
            {post.media_id && (
              <button type="button" className="btn" onClick={() => void download()}>
                Tải banner
              </button>
            )}
            {isHttpUrl(destination.url) && (
              <a className="btn" href={destination.url} target="_blank" rel="noopener noreferrer">
                Mở nhóm
              </a>
            )}
            <span role="status" className="small">
              {copied === 'ok' && 'Đã copy ✓'}
              {copied === 'fail' && <span className="error-text">Không copy được — hãy chọn và copy thủ công.</span>}
            </span>
          </div>
          <ErrorBox error={dlError} title="Không tải được banner" />
          {canConfirm && (
            <form className="assist-confirm" onSubmit={submit} aria-label={`Ghi nhận kết quả bài #${post.id}`}>
              <fieldset className="role-set">
                <legend>Kết quả sau khi bạn tự đăng</legend>
                {OUTCOMES.map((o) => (
                  <label key={o}>
                    <input type="radio" name={`${idp}-outcome`} value={o} checked={outcome === o} onChange={() => setOutcome(o)} />
                    {OUTCOME_LABELS[o]}
                  </label>
                ))}
              </fieldset>
              <Field
                label="Permalink bài đăng"
                htmlFor={`${idp}-permalink`}
                required={needsPermalink}
                error={localError ?? undefined}
                hint={`Dạng ${hint}`}
              >
                <input
                  id={`${idp}-permalink`}
                  type="url"
                  inputMode="url"
                  value={permalink}
                  onChange={(e) => setPermalink(e.target.value)}
                  placeholder={hint}
                  maxLength={1000}
                  required={needsPermalink}
                />
              </Field>
              <Field label="Ghi chú" htmlFor={`${idp}-note`}>
                <input id={`${idp}-note`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
              </Field>
              <ErrorBox error={error} />
              <div className="form-actions">
                <button type="submit" className="btn btn-primary btn-block-mobile" disabled={busy}>
                  {busy ? 'Đang lưu…' : 'Ghi nhận kết quả'}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </article>
  );
}

export function AssistantPage() {
  const { user } = useAuth();
  const queue = useAsync(() => api.assistantQueue(), []);
  const [flash, setFlash] = useState<string | null>(null);
  const canConfirm = hasRole(user, 'operator');
  const items = queue.data?.items ?? [];

  return (
    <div className="assistant">
      <PageHeader
        title="Publish Queue — Group Assistant"
        actions={
          <button type="button" className="btn" onClick={queue.reload} disabled={queue.loading}>
            Làm mới
          </button>
        }
      >
        <div className="alert alert-warn" role="note">
          <strong>Bạn tự đăng; hệ thống không tự đăng vào nhóm.</strong> Copy nội dung, tải banner, mở nhóm, tự đăng theo nội quy
          rồi dán permalink để ghi nhận.
        </div>
      </PageHeader>
      {flash && (
        <div className="alert alert-success" role="status">
          {flash}
        </div>
      )}
      {queue.loading && !queue.data && <Loading />}
      <ErrorBox error={queue.error} onRetry={queue.reload} />
      {queue.data && items.length === 0 && <Empty>Không có bài nào đến lượt đăng thủ công.</Empty>}
      <div className="assist-list">
        {items.map((it) => (
          <AssistantCard
            key={it.post.id}
            item={it}
            canConfirm={canConfirm}
            onConfirmed={(p) => {
              setFlash(`Đã ghi nhận kết quả bài #${p.id}.`);
              queue.reload();
            }}
          />
        ))}
      </div>
    </div>
  );
}
