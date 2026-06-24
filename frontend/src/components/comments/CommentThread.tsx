import type { CommentDto } from '../../types';

export interface CommentThreadProps {
  comments: CommentDto[];
  onResolve?: (comment: CommentDto) => void;
  onDelete?: (comment: CommentDto) => void;
}

const getAuthorName = (comment: CommentDto): string =>
  comment.author.name ?? ([comment.author.firstName, comment.author.lastName].filter(Boolean).join(' ') || comment.author.email);

export function CommentThread({ comments, onResolve, onDelete }: CommentThreadProps) {
  return (
    <div className="entity-list">
      {comments.map((comment) => (
        <article key={comment.id} className="entity-row">
          <div>
            <p className="entity-title">{getAuthorName(comment)}</p>
            <p className="entity-subtitle">{comment.body}</p>
          </div>
          <div className="entity-actions">
            {comment.resolved ? <span className="badge badge-ready">Resolved</span> : <span className="badge badge-warning">Open</span>}
            {onResolve ? (
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => onResolve(comment)}>
                {comment.resolved ? 'Reopen' : 'Resolve'}
              </button>
            ) : null}
            {onDelete ? (
              <button type="button" className="btn btn-sm btn-danger" onClick={() => onDelete(comment)}>
                Delete
              </button>
            ) : null}
          </div>
        </article>
      ))}
    </div>
  );
}
