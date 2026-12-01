import DateTime from './DateTime.jsx';
import { useEffect, useRef, useState } from 'react';
import ManagementEmptyState from './ManagementEmptyState.jsx';
import { Panel } from './ui/Layout.jsx';
import useArrivalHighlight from '../hooks/useArrivalHighlight.js';
import { titleCase } from './statusUtils.js';

export function initials(name) {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

// Messages are the persisted case comments, loaded through the authorized case
// endpoint. Nothing here is optimistic: a sent message appears after reload.
export default function CaseDiscussion({ comments = [], canComment = false, busy = false, onSubmit, currentUserId = null, live = false, threadKey = '' }) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState(null);
  const list = useRef(null);
  const ids = comments.map((comment) => String(comment.id));
  const arrived = useArrivalHighlight(ids, { ready: true, scopeKey: threadKey });
  const lastId = ids[ids.length - 1] ?? '';
  useEffect(() => {
    const node = list.current;
    if (node && typeof node.scrollTo === 'function') node.scrollTo({ top: node.scrollHeight });
  }, [lastId]);
  const submit = async (event) => {
    event?.preventDefault();
    if (!message.trim() || busy) return;
    setError(null);
    try { if (await onSubmit?.(message.trim()) !== false) setMessage(''); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Message could not be sent.'); }
  };
  const description = `Shared with everyone on this case and kept permanently in the case record.${live ? ' New messages appear automatically.' : ''}`;
  return <Panel id="case-discussion-heading" title="Discussion" description={description}>
    {comments.length === 0
      ? <ManagementEmptyState title="No messages yet." description="Start the discussion with what you checked or what you need from the team." />
      : <ol className="case-thread" ref={list} aria-label="Case messages">{comments.map((comment) => {
        const own = currentUserId && comment.authorId === currentUserId;
        return <li key={comment.id} className={`case-message${own ? ' is-own' : ''}${arrived.has(String(comment.id)) ? ' is-arrived' : ''}`}>
          <span className="activity-avatar" aria-hidden="true">{initials(comment.authorName)}</span>
          <div className="case-message-body">
            <header>
              <strong>{comment.authorName ?? 'Team member'}{own && <span className="case-message-you"> (you)</span>}</strong>
              {comment.authorRole && <span className="case-role-tag">{titleCase(comment.authorRole)}</span>}
              <DateTime value={comment.createdAt} />
            </header>
            <p>{comment.message}</p>
          </div>
        </li>;
      })}</ol>}
    {canComment && <form className="comment-form case-composer" onSubmit={submit}>
      <label className="sr-only" htmlFor="case-comment-input">Message</label>
      <textarea id="case-comment-input" className="input" rows="2" disabled={busy} value={message} maxLength={4000}
        onChange={(event) => setMessage(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit(event); }}
        placeholder="Write a message to the case team" />
      {error && <p className="inline-alert" role="alert">{error}</p>}
      <div className="case-composer-actions">
        <span className="field-hint">Ctrl/⌘ + Enter to send</span>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !message.trim()}>{busy ? 'Sending…' : 'Send message'}</button>
      </div>
    </form>}
  </Panel>;
}
