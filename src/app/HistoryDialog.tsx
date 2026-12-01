import { useEffect, useState } from "react";
import { api, boardPath, errorMessage } from "./model";
import type { Board } from "./model";
import { ErrorText, Modal } from "./primitives";

type Version = { id: string; name: string; createdAt: string; author: string };
const timestamp = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export default function HistoryDialog({
  board,
  connected,
  onClose,
}: {
  board: Board;
  connected: boolean;
  onClose: () => void;
}) {
  const [versions, setVersions] = useState<Version[]>([]);
  const [name, setName] = useState("");
  const [restoring, setRestoring] = useState<Version | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const path = boardPath(board.id) + "/versions";
  const writable = board.role !== "viewer";
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    api<{ versions: Version[] }>(path)
      .then((d) => {
        if (alive) setVersions(d.versions);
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
  }, [path, loadAttempt]);
  async function mutate(version?: Version) {
    if (busy || !connected) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      if (version)
        await api(
          path + "/" + encodeURIComponent(version.id) + "/restore",
          "POST",
          {},
        );
      else await api(path, "POST", { name: name.trim() });
      setRestoring(null);
      setName("");
      setNotice(version ? "Version restored." : "Version saved.");
      setLoadAttempt((n) => n + 1);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Version history"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <p className="ic-dialog-subtitle">{board.title}</p>
      {restoring ? (
        <>
          <p className="ic-dialog-copy">
            Restore “{restoring.name}” for everyone on this board? The current
            drawing will be saved as a backup before restoring.
          </p>
          <ErrorText message={error} />
          <div className="ic-dialog-actions">
            <button
              disabled={busy}
              onClick={() => setRestoring(null)}
              className="ic-btn ic-secondary"
            >
              Cancel
            </button>
            <button
              disabled={busy || !connected}
              onClick={() => void mutate(restoring)}
              className="ic-btn ic-primary"
            >
              {busy ? "Restoring…" : "Restore version"}
            </button>
          </div>
        </>
      ) : (
        <>
          {writable && (
            <form
              className="ic-version-form"
              onSubmit={(e) => {
                e.preventDefault();
                void mutate();
              }}
            >
              <label className="ic-field">
                Version name
                <input
                  value={name}
                  maxLength={100}
                  placeholder="e.g. Before review"
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </label>
              <button
                className="ic-btn ic-primary"
                disabled={!name.trim() || busy || !connected}
              >
                Save version
              </button>
            </form>
          )}
          {writable && !connected && (
            <p className="ic-hint">
              Version changes are available when the board is synced.
            </p>
          )}
          <ErrorText message={error} />
          {error && (
            <button
              onClick={() => setLoadAttempt((n) => n + 1)}
              className="ic-text-link"
            >
              Refresh history
            </button>
          )}
          {notice && (
            <p className="ic-notice" role="status">
              {notice}
            </p>
          )}
          {loading ? (
            <p className="ic-hint">Loading versions…</p>
          ) : !versions.length ? (
            <div className="ic-versions-empty">No saved versions yet.</div>
          ) : (
            <ul className="ic-versions">
              {versions.map((v) => (
                <li key={v.id}>
                  <div>
                    <strong>{v.name}</strong>
                    <small>
                      {Number.isNaN(Date.parse(v.createdAt))
                        ? ""
                        : timestamp.format(new Date(v.createdAt))}
                      {v.author ? " · " + v.author : ""}
                    </small>
                  </div>
                  {writable && (
                    <button
                      className="ic-btn ic-secondary"
                      disabled={busy || !connected}
                      onClick={() => setRestoring(v)}
                    >
                      Restore
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Modal>
  );
}
