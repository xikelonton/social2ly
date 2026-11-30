import { Link } from 'react-router-dom';
import { formatVN } from '../lib/datetime';
import type { Destination, Post, Website } from '../types/api';
import { PostStatusBadge, ReasonList } from './content';

export function PostsTable({
  posts,
  destById,
  siteById,
  loading = false,
}: {
  posts: Post[];
  destById: Map<number, Destination>;
  siteById: Map<number, Website>;
  loading?: boolean;
}) {
  return (
    <div className={loading ? 'table-wrap is-loading' : 'table-wrap'} aria-busy={loading}>
      <table>
        <thead>
          <tr>
            <th scope="col">Bài</th>
            <th scope="col">Nhóm/kênh</th>
            <th scope="col">Website</th>
            <th scope="col">Trạng thái</th>
            <th scope="col">Lịch đăng</th>
            <th scope="col">Cảnh báo</th>
          </tr>
        </thead>
        <tbody>
          {posts.map((p) => (
            <tr key={p.id}>
              <td>
                <Link to={`/posts/${p.id}`}>#{p.id}</Link> <span className="truncate-inline">{p.headline || p.body.slice(0, 60)}</span>
              </td>
              <td>{destById.get(p.destination_id)?.name ?? `#${p.destination_id}`}</td>
              <td>{siteById.get(p.website_id)?.domain ?? `#${p.website_id}`}</td>
              <td>
                <PostStatusBadge status={p.status} />
              </td>
              <td className="nowrap">{formatVN(p.scheduled_at)}</td>
              <td>
                <ReasonList reasons={p.guard} compact />
                {p.last_error && <div className="small error-text">{p.last_error}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
