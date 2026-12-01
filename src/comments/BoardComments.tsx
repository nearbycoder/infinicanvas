import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api, boardPath, errorMessage } from "../app/model";
import type { Role } from "../app/model";
import { Avatar, ErrorText, Modal } from "../app/primitives";
import "./comments.css";

type Comment = {
  id: string;
  parentId: string | null;
  authorId: string;
  author: string;
  body: string;
  createdAt: string;
  resolved: number;
};
type Props = {
  boardId: string;
  userId: string;
  role: Role;
  onClose: () => void;
};
const when = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export default function BoardComments({
  boardId,
  userId,
  role,
  onClose,
}: Props) {
  const path = boardPath(boardId) + "/comments";
  const [comments, setComments] = useState<Comment[]>([]);
  const [text, setText] = useState("");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [resolved, setResolved] = useState(false);
  const [working, setWorking] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    const result = await api<{ comments: Comment[] }>(path);
    setComments(result.comments);
  }, [path]);
  useEffect(() => {
    let active = true;
    async function poll() {
      try {
        await refresh();
      } catch (e) {
        if (active) setError(errorMessage(e));
      } finally {
        if (active) setLoading(false);
      }
    }
    void poll();
    const pollVisible = () => {
      if (!document.hidden) void poll();
    };
    const timer = window.setInterval(pollVisible, 5000);
    document.addEventListener("visibilitychange", pollVisible);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", pollVisible);
    };
  }, [refresh]);

  async function mutate(
    action: () => Promise<unknown>,
    completed?: () => void,
  ) {
    if (working) return;
    setWorking(true);
    setError("");
    try {
      await action();
      completed?.();
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setWorking(false);
    }
  }
  function send(event: FormEvent) {
    event.preventDefault();
    if (!text.trim()) return;
    void mutate(
      () => api(path, "POST", { body: text.trim(), parentId: replyTo }),
      () => {
        setText("");
        setReplyTo(null);
        setResolved(false);
      },
    );
  }
  const threads = comments.filter(
    (c) => !c.parentId && Boolean(c.resolved) === resolved,
  );
  function entry(c: Comment) {
    return (
      <div className="ic-comment-entry">
        <Avatar email={c.author} />
        <div>
          <strong>{c.author}</strong>
          <time dateTime={c.createdAt}>
            {when.format(new Date(c.createdAt))}
          </time>
          <p>{c.body}</p>
        </div>
      </div>
    );
  }
  const parent = comments.find((c) => c.id === replyTo);
  return (
    <Modal title="Comments" onClose={onClose}>
      <div className="ic-comment-tabs" aria-label="Thread status">
        {[false, true].map((value) => (
          <button
            key={String(value)}
            type="button"
            aria-pressed={resolved === value}
            onClick={() => {
              setResolved(value);
              setReplyTo(null);
            }}
          >
            {value ? "Resolved" : "Open"}{" "}
            <span>
              {
                comments.filter(
                  (c) => !c.parentId && Boolean(c.resolved) === value,
                ).length
              }
            </span>
          </button>
        ))}
      </div>
      <div className="ic-comment-list">
        {loading ? (
          <p>Loading comments…</p>
        ) : !threads.length ? (
          <p>
            {resolved
              ? "No resolved threads."
              : "No open threads. Start a discussion about this board."}
          </p>
        ) : (
          threads.map((c) => (
            <article key={c.id}>
              {entry(c)}
              {comments
                .filter((r) => r.parentId === c.id)
                .map((r) => (
                  <div className="ic-comment-reply" key={r.id}>
                    {entry(r)}
                  </div>
                ))}
              <div className="ic-comment-actions">
                {!resolved && (
                  <button onClick={() => setReplyTo(c.id)}>Reply</button>
                )}
                {(role !== "viewer" || userId === c.authorId) && (
                  <button
                    disabled={working}
                    onClick={() =>
                      void mutate(
                        () =>
                          api(path + "/" + c.id, "PATCH", {
                            resolved: !resolved,
                          }),
                        () => {
                          if (replyTo === c.id) setReplyTo(null);
                        },
                      )
                    }
                  >
                    {resolved ? "Reopen" : "Resolve"}
                  </button>
                )}
              </div>
            </article>
          ))
        )}
      </div>
      <form className="ic-comment-compose" onSubmit={send}>
        <label className="ic-field">
          {parent ? "Reply to " + parent.author : "New comment"}
          <textarea
            required
            maxLength={2000}
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Write a comment…"
          />
        </label>
        <ErrorText message={error} />
        <div className="ic-dialog-actions">
          {parent && (
            <button
              className="ic-btn ic-secondary"
              type="button"
              onClick={() => setReplyTo(null)}
            >
              Cancel reply
            </button>
          )}
          <button
            className="ic-btn ic-primary"
            disabled={working || !text.trim()}
          >
            {working ? "Saving…" : parent ? "Post reply" : "Post comment"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
