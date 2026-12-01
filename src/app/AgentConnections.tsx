import { useEffect, useState, type FormEvent } from "react";
import { api, errorMessage } from "./model";
import { ErrorText, Icon, Modal } from "./primitives";
import "./agents.css";

type Connection = {
  id: string;
  name: string;
  kind: "oauth" | "token";
  scopes: string;
  expiresAt: number;
};
const path = "/account/agent-connections";
function Copy({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  return (
    <div className="ic-agent-copy">
      <label className="ic-field">
        {label}
        <input
          aria-label={label}
          readOnly
          value={value}
          onFocus={(e) => e.currentTarget.select()}
        />
      </label>
      <button
        className="ic-btn ic-secondary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
          } catch {
            setManual(true);
          }
        }}
      >
        <Icon name="copy" size={15} />
        {copied ? "Copied" : "Copy"}
      </button>
      {manual && <small>Select the field and copy its contents.</small>}
    </div>
  );
}
export default function AgentConnections() {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const [creating, setCreating] = useState(false),
    [name, setName] = useState(""),
    [access, setAccess] = useState("edit"),
    [token, setToken] = useState("");
  const [revoking, setRevoking] = useState<Connection | null>(null),
    [busy, setBusy] = useState(false),
    [modalError, setModalError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api<{ connections: Connection[] }>(path)
      .then((r) => {
        if (active) setConnections(r.connections);
      })
      .catch((e) => {
        if (active) setError(errorMessage(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [retry]);
  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setModalError("");
    try {
      const result = await api<{ connection: Connection; token: string }>(
        path,
        "POST",
        { name: name.trim(), access },
      );
      setConnections((c) => [result.connection, ...c]);
      setToken(result.token);
    } catch (e) {
      setModalError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function revoke() {
    if (!revoking) return;
    setBusy(true);
    setModalError("");
    try {
      await api(path + "/" + revoking.id, "DELETE");
      setConnections((c) => c.filter((item) => item.id !== revoking.id));
      setRevoking(null);
    } catch (e) {
      setModalError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const url = window.location.origin + "/mcp";
  const close = () => {
    if (busy) return;
    setCreating(false);
    setToken("");
    setRevoking(null);
    setModalError("");
  };
  return (
    <div className="ic-agents">
      <section className="ic-agent-card">
        <h2>Connect an MCP client</h2>
        <p>
          Add a remote MCP server in your agent’s settings, choose Streamable
          HTTP, and enter this URL. Sign in to InfiniCanvas when the client
          opens the authorization page.
        </p>
        <Copy value={url} label="Server URL" />
        <p>
          For clients that use an Authorization header, create a personal token
          and send it as <code>Bearer &lt;token&gt;</code>.
        </p>
        <button
          className="ic-btn ic-secondary"
          onClick={() => {
            setName("");
            setAccess("edit");
            setToken("");
            setModalError("");
            setCreating(true);
          }}
        >
          Create personal token
        </button>
      </section>
      <section className="ic-agent-card">
        <h2>Connected agents</h2>
        <ErrorText message={error} />
        {loading ? (
          <p role="status">Loading connections…</p>
        ) : error ? (
          <button
            className="ic-btn ic-secondary"
            onClick={() => setRetry((n) => n + 1)}
          >
            Try again
          </button>
        ) : !connections.length ? (
          <p>
            Your agents will appear here after you authorize a client or create
            a token.
          </p>
        ) : (
          <ul className="ic-agent-list">
            {connections.map((c) => (
              <li key={c.id}>
                <div>
                  <strong>{c.name}</strong>
                  <small>
                    {c.kind === "oauth" ? "OAuth" : "Personal token"} ·{" "}
                    {c.scopes.includes("boards:write")
                      ? "Read and edit"
                      : "Read only"}{" "}
                    · Expires {new Date(c.expiresAt).toLocaleDateString()}
                  </small>
                </div>
                <button
                  className="ic-btn ic-secondary"
                  aria-label={"Revoke " + c.name}
                  onClick={() => {
                    setRevoking(c);
                    setModalError("");
                  }}
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {creating && (
        <Modal
          title={token ? "Save your personal token" : "Create personal token"}
          onClose={close}
        >
          {token ? (
            <>
              <p className="ic-dialog-copy">
                Copy this token into your agent’s secret settings. You can
                revoke it from this page.
              </p>
              <Copy value={token} label="Personal token" />
              <div className="ic-dialog-actions">
                <button className="ic-btn ic-primary" onClick={close}>
                  Done
                </button>
              </div>
            </>
          ) : (
            <form onSubmit={create}>
              <label className="ic-field">
                Connection name
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Design assistant"
                  required
                  maxLength={80}
                  autoFocus
                />
              </label>
              <label className="ic-field">
                Board access
                <select
                  value={access}
                  onChange={(e) => setAccess(e.target.value)}
                >
                  <option value="read">Read only</option>
                  <option value="edit">Read and edit</option>
                </select>
              </label>
              <p className="ic-dialog-copy">
                The token expires in 90 days. Your board permissions still
                apply.
              </p>
              <ErrorText message={modalError} />
              <div className="ic-dialog-actions">
                <button
                  type="button"
                  className="ic-btn ic-secondary"
                  onClick={close}
                >
                  Cancel
                </button>
                <button
                  className="ic-btn ic-primary"
                  disabled={busy || !name.trim()}
                >
                  Create token
                </button>
              </div>
            </form>
          )}
        </Modal>
      )}
      {revoking && (
        <Modal title="Revoke agent access?" onClose={close}>
          <p className="ic-dialog-copy">
            Disconnect {revoking.name} from your boards.
          </p>
          <ErrorText message={modalError} />
          <div className="ic-dialog-actions">
            <button className="ic-btn ic-secondary" onClick={close}>
              Cancel
            </button>
            <button
              className="ic-btn ic-danger"
              disabled={busy}
              onClick={revoke}
            >
              Revoke access
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
