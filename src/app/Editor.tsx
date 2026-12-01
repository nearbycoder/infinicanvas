import { Component, lazy, Suspense, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api, boardPath, errorMessage, navigate } from "./model";
import type { Board, User } from "./model";
import { Brand, ErrorText, Icon } from "./primitives";
import BoardDialog from "./BoardDialogs";
import type { DialogState } from "./BoardDialogs";
import HistoryDialog from "./HistoryDialog";
import BoardComments from "../comments/BoardComments";
import { AppearanceButton } from "../theme/AppearanceButton";

const Canvas = lazy(() => import("../editor/BoardCanvas"));

class CanvasErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <div className="ic-page-state">
          <h2>Couldn’t open the editor</h2>
          <button
            className="ic-btn ic-secondary"
            onClick={() => window.location.reload()}
          >
            Reload board
          </button>
        </div>
      );
    return this.props.children;
  }
}

export default function Editor({ id, user }: { id: string; user: User }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState("Connecting…");
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [history, setHistory] = useState(false);
  const [comments, setComments] = useState(false);
  useEffect(() => {
    let current = true;
    setError("");
    api<{ board: Board }>(boardPath(id))
      .then(({ board }) => {
        if (current) setBoard(board);
      })
      .catch((err) => {
        if (current) setError(errorMessage(err));
      });
    return () => {
      current = false;
    };
  }, [id, attempt]);
  useEffect(() => {
    if (board) document.title = board.title + " · InfiniCanvas";
  }, [board]);
  const writable = board && board.role !== "viewer";
  const connected =
    /^(synced|saved|online|connected|all changes saved|live|up to date|view only)/i.test(
      status,
    );
  return (
    <div className="ic-editor">
      <header className="ic-editor-bar">
        <button
          className="ic-editor-home"
          aria-label="Back to workspace"
          title="Back to workspace"
          onClick={() => navigate("/")}
        >
          <Brand compact />
        </button>
        <span className="ic-divider" />
        {board ? (
          <div className="ic-editor-title">
            {writable ? (
              <button
                title="Rename board"
                onClick={() => setDialog({ kind: "rename", board })}
              >
                {board.title}
                <Icon name="edit" size={13} />
              </button>
            ) : (
              <strong>{board.title}</strong>
            )}
            {board.role === "viewer" && (
              <span className="ic-role-tag">View only</span>
            )}
          </div>
        ) : (
          <strong>Board</strong>
        )}
        <div className="ic-editor-actions">
          {board && (
            <>
              <span
                role="status"
                title={status}
                className={"ic-sync" + (connected ? " is-online" : "")}
              >
                <i />
                {status}
              </span>
              <AppearanceButton compact />
              <button
                className="ic-btn ic-secondary ic-history-btn"
                title="Comments"
                aria-label="Comments"
                onClick={() => setComments(true)}
              >
                <Icon name="comment" size={16} />
                <span>Comments</span>
              </button>
              <button
                className="ic-btn ic-secondary ic-history-btn"
                title="Version history"
                aria-label="Version history"
                onClick={() => setHistory(true)}
              >
                <svg
                  width="17"
                  height="17"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  aria-hidden="true"
                >
                  <path
                    d="M3 10a9 9 0 1 1 1.2 7M3 4v6h6m3-4v6l4 2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>History</span>
              </button>
              <button
                className="ic-btn ic-primary"
                onClick={() => setDialog({ kind: "share", board })}
              >
                <Icon name="shared" size={16} />
                <span>Share</span>
              </button>
            </>
          )}
        </div>
      </header>
      {error ? (
        <div className="ic-page-state">
          <h2>Couldn’t open this board</h2>
          <ErrorText message={error} />
          <div className="ic-state-actions">
            <button
              className="ic-btn ic-secondary"
              onClick={() => navigate("/")}
            >
              Workspace
            </button>
            <button
              className="ic-btn ic-primary"
              onClick={() => setAttempt(attempt + 1)}
            >
              Try again
            </button>
          </div>
        </div>
      ) : board ? (
        <div className="ic-canvas-frame">
          <CanvasErrorBoundary>
            <Suspense
              fallback={
                <div className="ic-page-state" role="status">
                  Loading editor…
                </div>
              }
            >
              <Canvas
                boardId={board.id}
                boardTitle={board.title}
                readOnly={!writable}
                user={user}
                template={board.template ?? undefined}
                onStatus={setStatus}
              />
            </Suspense>
          </CanvasErrorBoundary>
        </div>
      ) : (
        <div className="ic-page-state" role="status">
          Opening board…
        </div>
      )}
      {dialog && (
        <BoardDialog
          state={dialog}
          onClose={() => setDialog(null)}
          onSaved={(value) => {
            setBoard(value);
            setDialog(null);
          }}
          onDeleted={() => navigate("/")}
        />
      )}
      {board && comments && (
        <BoardComments
          boardId={board.id}
          userId={user.id}
          role={board.role}
          onClose={() => setComments(false)}
        />
      )}
      {board && history && (
        <HistoryDialog
          board={board}
          connected={connected}
          onClose={() => setHistory(false)}
        />
      )}
    </div>
  );
}
