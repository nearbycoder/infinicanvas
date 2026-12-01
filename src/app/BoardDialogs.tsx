import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api, errorMessage, templates, templateFor, boardPath } from "./model";
import type { Board, Member, Role, TemplateId } from "./model";
import { Icon, Modal, ErrorText, Avatar } from "./primitives";
import { TemplateArt } from "./Diagrams";

export type DialogState =
  | { kind: "create"; template: TemplateId }
  | { kind: "rename" | "delete" | "share" | "duplicate"; board: Board };

export default function BoardDialog({
  state,
  onClose,
  onSaved,
  onDeleted,
}: {
  state: DialogState;
  onClose: () => void;
  onSaved: (board: Board) => void;
  onDeleted: (id: string) => void;
}) {
  const [template, setTemplate] = useState<TemplateId>(
    state.kind === "create" ? state.template : "blank",
  );
  const [title, setTitle] = useState(
    state.kind === "create"
      ? ""
      : state.kind === "duplicate"
        ? ("Copy of " + state.board.title).slice(0, 120)
        : state.board.title,
  );
  const [copyRequestId] = useState(() =>
    state.kind === "duplicate" ? crypto.randomUUID() : undefined,
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (state.kind === "share")
    return <ShareDialog board={state.board} onClose={onClose} />;
  const removing = state.kind === "delete";
  const creating = state.kind === "create";
  const actions = {
    create: { title: "Create a board", submit: "Create board" },
    rename: { title: "Rename board", submit: "Save name" },
    duplicate: { title: "Duplicate board", submit: "Create copy" },
    delete: { title: "Delete board?", submit: "Delete board" },
  };
  const action = actions[state.kind];
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (state.kind === "share" || busy) return;
    setBusy(true);
    setError("");
    try {
      if (state.kind === "delete") {
        await api(boardPath(state.board.id), "DELETE");
        onDeleted(state.board.id);
      } else if (state.kind === "create") {
        const result = await api<{ board: Board }>("/boards", "POST", {
          title: title.trim() || "Untitled " + templateFor(template).noun,
          template,
        });
        onSaved(result.board);
      } else {
        const result = await api<{ board: Board }>(
          boardPath(state.board.id) +
            (state.kind === "duplicate" ? "/duplicate" : ""),
          state.kind === "duplicate" ? "POST" : "PATCH",
          { title: title.trim(), requestId: copyRequestId },
        );
        onSaved(result.board);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={action.title}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit}>
        {removing ? (
          <p className="ic-dialog-copy">
            “{state.board.title}” and its drawing will be permanently deleted
            for everyone who has access.
          </p>
        ) : (
          <>
            <label className="ic-field">
              Board name
              <input
                autoFocus
                maxLength={120}
                required={!creating}
                value={title}
                placeholder={"Untitled " + templateFor(template).noun}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            {creating && (
              <fieldset className="ic-template-selection">
                <legend>Start with</legend>
                <div>
                  {templates.map((item) => (
                    <label
                      key={item.id}
                      className={item.id === template ? "is-selected" : ""}
                    >
                      <input
                        type="radio"
                        name="template"
                        value={item.id}
                        checked={item.id === template}
                        onChange={() => setTemplate(item.id)}
                      />
                      <TemplateArt type={item.id} />
                      <span>{item.title}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </>
        )}
        <ErrorText message={error} />
        <div className="ic-dialog-actions">
          <button
            type="button"
            className="ic-btn ic-secondary"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            className={"ic-btn " + (removing ? "ic-danger" : "ic-primary")}
            disabled={busy || (!creating && !removing && !title.trim())}
          >
            {busy ? "Working…" : action.submit}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CopyField({ url, label }: { url: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setCopied(false);
    setError("");
  }, [url]);
  const full = new URL(url, window.location.origin).href;
  async function copy() {
    try {
      await navigator.clipboard.writeText(full);
      setCopied(true);
    } catch {
      setError("Select and copy the link from the field.");
    }
  }
  return (
    <div className="ic-copy-field">
      <label className="ic-field">
        {label}
        <span>
          <input readOnly value={full} onFocus={(e) => e.target.select()} />
          <button className="ic-btn ic-secondary" type="button" onClick={copy}>
            <Icon name={copied ? "check" : "link"} size={15} />
            {copied ? "Copied" : "Copy"}
          </button>
        </span>
      </label>
      {error && (
        <p className="ic-hint" role="status">
          {error}
        </p>
      )}
    </div>
  );
}

function ShareDialog({
  board,
  onClose,
}: {
  board: Board;
  onClose: () => void;
}) {
  const [members, setMembers] = useState<
    (Member & { status: "active" | "invited" })[]
  >([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Exclude<Role, "owner">>("editor");
  const [link, setLink] = useState<{ url: string; email: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(board.role === "owner");
  const path = boardPath(board.id) + "/members";
  async function refresh() {
    const data = await api<{ members: typeof members }>(path);
    setMembers(data.members);
  }
  useEffect(() => {
    let alive = true;
    if (board.role === "owner")
      api<{ members: typeof members }>(path)
        .then((data) => {
          if (alive) setMembers(data.members);
        })
        .catch((err) => {
          if (alive) setError(errorMessage(err));
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
    return () => {
      alive = false;
    };
  }, [path, board.role]);
  async function change(
    address: string,
    value: "editor" | "viewer" | "remove",
  ) {
    setBusy(true);
    setError("");
    try {
      const data = await api<{ inviteUrl?: string }>(
        path,
        value === "remove" ? "DELETE" : "PUT",
        value === "remove"
          ? { email: address }
          : { email: address, role: value },
      );
      if (data.inviteUrl) setLink({ url: data.inviteUrl, email: address });
      else if (link?.email.toLowerCase() === address.toLowerCase())
        setLink(null);
      setEmail("");
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Share board" onClose={onClose}>
      <p className="ic-dialog-subtitle">{board.title}</p>
      {board.role === "owner" && (
        <>
          <form
            className="ic-share-form"
            onSubmit={(e) => {
              e.preventDefault();
              void change(email.trim(), role);
            }}
          >
            <label className="ic-field">
              Invite by email
              <input
                required
                type="email"
                maxLength={254}
                placeholder="name@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label className="ic-field">
              Role
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as typeof role)}
              >
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
              </select>
            </label>
            <button
              className="ic-btn ic-primary"
              disabled={busy || !email.trim()}
            >
              Create invite
            </button>
          </form>
          {link && (
            <div className="ic-invite-result">
              <CopyField
                url={link.url}
                label={`Private invite for ${link.email}`}
              />
              <p className="ic-hint">
                Send this link to the recipient so they can join the board.
              </p>
            </div>
          )}
          <h3 className="ic-list-title">People with access</h3>
          {loading && (
            <p className="ic-hint" role="status">
              Loading access…
            </p>
          )}
          <ul className="ic-members">
            {members.map((member) => (
              <li key={member.email}>
                <Avatar email={member.email} />
                <div className="ic-member-label">
                  <span title={member.email}>{member.email}</span>
                  {member.status === "invited" && <small>Invite pending</small>}
                </div>
                {member.role === "owner" ? (
                  <span className="ic-member-owner">Owner</span>
                ) : (
                  <>
                    <select
                      aria-label={`Role for ${member.email}`}
                      value={member.role}
                      disabled={busy}
                      onChange={(e) =>
                        void change(member.email, e.target.value as typeof role)
                      }
                    >
                      <option value="editor">Editor</option>
                      <option value="viewer">Viewer</option>
                    </select>
                    {member.status === "invited" && (
                      <button
                        disabled={busy}
                        type="button"
                        className="ic-icon-btn"
                        aria-label={`Generate a new invite link for ${member.email}`}
                        title="Generate new invite link"
                        onClick={() =>
                          void change(member.email, member.role as typeof role)
                        }
                      >
                        <Icon name="link" size={15} />
                      </button>
                    )}
                    <button
                      disabled={busy}
                      type="button"
                      className="ic-icon-btn"
                      aria-label={`Remove access for ${member.email}`}
                      title="Remove access"
                      onClick={() => void change(member.email, "remove")}
                    >
                      <Icon name="close" size={16} />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <ErrorText message={error} />
      <div className="ic-share-link">
        <CopyField label="Board link" url={boardPath(board.id)} />
        <p className="ic-hint">
          <Icon name="lock" size={13} /> Only people with access can open this
          link.
        </p>
      </div>
    </Modal>
  );
}
