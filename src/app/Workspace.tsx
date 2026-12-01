import { useEffect, useRef, useState } from "react";
import { api, boardPath, errorMessage, navigate, templates } from "./model";
import type { Board, User } from "./model";
import { Avatar, Brand, ErrorText, Icon } from "./primitives";
import { TemplateArt } from "./Diagrams";
import BoardThumbnail from "./BoardThumbnail";
import BoardDialog from "./BoardDialogs";
import AgentConnections from "./AgentConnections";
import AccountSettings from "./AccountSettings";
import type { DialogState } from "./BoardDialogs";
import { AppearanceButton } from "../theme/AppearanceButton";

const sections = [
  {
    id: "all",
    title: "My workspace",
    nav: "All boards",
    icon: "boards",
    path: "/",
  },
  {
    id: "shared",
    title: "Shared with me",
    nav: "Shared with me",
    icon: "shared",
    path: "/shared",
  },
  {
    id: "templates",
    title: "Templates",
    nav: "Templates",
    icon: "templates",
    path: "/templates",
  },
  {
    id: "agents",
    title: "Agent connections",
    nav: "Agent connections",
    icon: "link",
    path: "/agents",
  },
] as const;
const lastEdited = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});
function edited(date: string) {
  const d = new Date(date);
  return Number.isNaN(d.valueOf()) ? "" : lastEdited.format(d);
}

function PaperStudy() {
  return (
    <div className="ic-paper-study" aria-hidden="true">
      <div className="ic-study-sheet ic-study-under" />
      <div className="ic-study-sheet ic-study-plan">
        <i className="ic-study-branch" />
        <i className="ic-study-node ic-study-node-start" />
        <i className="ic-study-node ic-study-node-left" />
        <i className="ic-study-node ic-study-node-right" />
      </div>
      <div className="ic-study-note">
        <i />
        <i />
        <i />
      </div>
      <span className="ic-study-pointer" />
    </div>
  );
}

function BoardCard({
  board,
  onAction,
}: {
  board: Board;
  onAction: (value: DialogState) => void;
}) {
  const [menu, setMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setMenu(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenu(false);
        ref.current?.querySelector("button")?.focus();
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);
  const actions = [
    { kind: "share", label: "Share", icon: "shared", enabled: true },
    { kind: "duplicate", label: "Duplicate", icon: "copy", enabled: true },
    {
      kind: "rename",
      label: "Rename",
      icon: "edit",
      enabled: board.role !== "viewer",
    },
    {
      kind: "delete",
      label: "Delete",
      icon: "trash",
      enabled: board.role === "owner",
    },
  ] as const;
  return (
    <article className="ic-board-card">
      <a
        className="ic-board-open"
        href={boardPath(board.id)}
        onClick={(e) => {
          if (
            e.button === 0 &&
            !e.ctrlKey &&
            !e.metaKey &&
            !e.shiftKey &&
            !e.altKey
          ) {
            e.preventDefault();
            navigate(boardPath(board.id));
          }
        }}
      >
        <BoardThumbnail board={board} />
        <div className="ic-board-info">
          <h3>{board.title}</h3>
          <p>
            {board.role === "owner"
              ? "Edited " + edited(board.updatedAt)
              : (board.role === "editor" ? "Can edit" : "Can view") +
                " · " +
                board.ownerEmail}
          </p>
        </div>
      </a>
      <div className="ic-board-menu" ref={ref}>
        <button
          type="button"
          className="ic-icon-btn"
          aria-label={`Actions for ${board.title}`}
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          <Icon name="dots" />
        </button>
        {menu && (
          <div className="ic-popover">
            {actions
              .filter((a) => a.enabled)
              .map((action) => (
                <button
                  className={action.kind === "delete" ? "ic-red-text" : ""}
                  key={action.kind}
                  onClick={() => {
                    setMenu(false);
                    onAction({ kind: action.kind, board });
                  }}
                >
                  <Icon name={action.icon} size={16} />
                  {action.label}
                </button>
              ))}
          </div>
        )}
      </div>
    </article>
  );
}

export default function Workspace({
  path,
  user,
  onLogout,
  onPasswordChanged,
}: {
  path: string;
  user: User;
  onLogout: () => Promise<void>;
  onPasswordChanged: () => void;
}) {
  const section = sections.find((s) => s.path === path) ?? sections[0];
  const [boards, setBoards] = useState<Board[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("updated");
  const [list, setList] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [settings, setSettings] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    api<{ boards: Board[] }>("/boards")
      .then((data) => {
        if (alive) setBoards(data.boards);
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
  }, [retry]);
  useEffect(() => {
    setDrawer(false);
    setQuery("");
  }, [path]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (
        e.key === "/" &&
        !(
          e.target instanceof HTMLElement &&
          (e.target.isContentEditable ||
            ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName))
        )
      ) {
        if (inputRef.current) {
          e.preventDefault();
          inputRef.current.focus();
        }
      }
      if (e.key === "Escape" && drawer) {
        setDrawer(false);
        menuButton.current?.focus();
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [drawer]);
  async function logout() {
    setSigningOut(true);
    try {
      await onLogout();
    } catch (err) {
      setError(errorMessage(err));
      setSigningOut(false);
    }
  }
  const available = boards.filter(
    (board) => section.id !== "shared" || board.role !== "owner",
  );
  const filtered = available
    .filter((board) =>
      board.title.toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort((a, b) =>
      sort === "name"
        ? a.title.localeCompare(b.title)
        : b.updatedAt.localeCompare(a.updatedAt),
    );
  const isGallery = section.id === "templates";
  const agents = section.id === "agents";
  const showTemplates = section.id !== "shared" && !agents;
  const home = section.id === "all";
  return (
    <div className="ic-workspace">
      {drawer && (
        <button
          className="ic-drawer-scrim"
          aria-label="Close navigation"
          onClick={() => {
            setDrawer(false);
            menuButton.current?.focus();
          }}
        />
      )}
      <aside ref={navRef} className={"ic-sidebar " + (drawer ? "is-open" : "")}>
        <div className="ic-sidebar-brand">
          <Brand />
        </div>
        <nav aria-label="Workspace">
          <div className="ic-nav-caption">Workspace</div>
          {sections.map((s) => (
            <a
              key={s.id}
              href={s.path}
              aria-current={s === section ? "page" : undefined}
              onClick={(e) => {
                if (
                  e.button === 0 &&
                  !e.metaKey &&
                  !e.ctrlKey &&
                  !e.shiftKey &&
                  !e.altKey
                ) {
                  e.preventDefault();
                  navigate(s.path);
                  setDrawer(false);
                }
              }}
            >
              <Icon name={s.icon} />
              {s.nav}
            </a>
          ))}
        </nav>
        <div className="ic-account">
          <div>
            <Avatar email={user.email} />
            <span>
              <strong>Personal account</strong>
              <small title={user.email}>{user.email}</small>
            </span>
          </div>
          <button
            className="ic-logout"
            onClick={() => {
              setDrawer(false);
              setSettings(true);
            }}
          >
            <Icon name="lock" size={16} />
            Account settings
          </button>
          <button className="ic-logout" onClick={logout} disabled={signingOut}>
            <Icon name="logout" size={16} />
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </aside>
      <main className="ic-library">
        <div className="ic-studio-topbar">
          <div className="ic-mobile-bar">
            <button
              ref={menuButton}
              className="ic-icon-btn"
              aria-label="Open navigation"
              aria-expanded={drawer}
              onClick={() => {
                setDrawer(true);
                requestAnimationFrame(() =>
                  navRef.current?.querySelector("a")?.focus(),
                );
              }}
            >
              <Icon name="menu" />
            </button>
            <Brand />
          </div>
          <div className="ic-location" aria-label="Current location">
            <Icon name="boards" size={16} />
            <span>Workspace</span>
            <i aria-hidden="true">/</i>
            <strong>{section.nav}</strong>
          </div>
          <AppearanceButton />
        </div>
        <header
          className={"ic-library-header" + (home ? " ic-workspace-cover" : "")}
        >
          <div>
            <h1>
              {home ? (
                <>
                  My <em>workspace</em>
                </>
              ) : (
                section.title
              )}
            </h1>
            {!home && (
              <p>
                {agents
                  ? "Give your agents access to your boards."
                  : isGallery
                    ? "Choose a starting point for your next board."
                    : "Boards other people have shared with you."}
              </p>
            )}
            {home && (
              <button
                className="ic-btn ic-primary"
                onClick={() => setDialog({ kind: "create", template: "blank" })}
              >
                <Icon name="plus" size={17} />
                New board
              </button>
            )}
          </div>
          {home && <PaperStudy />}
          {!home && !agents && (
            <button
              className="ic-btn ic-primary"
              onClick={() => setDialog({ kind: "create", template: "blank" })}
            >
              <Icon name="plus" size={17} />
              New board
            </button>
          )}
        </header>
        {agents && <AgentConnections />}
        {showTemplates && (
          <section
            className={"ic-template-section" + (isGallery ? " ic-gallery" : "")}
            aria-label="Board templates"
          >
            {!isGallery && (
              <div className="ic-shelf-heading">
                <h2>Start a board</h2>
                <a
                  href="/templates"
                  onClick={(e) => {
                    if (
                      e.button === 0 &&
                      !e.metaKey &&
                      !e.ctrlKey &&
                      !e.shiftKey &&
                      !e.altKey
                    ) {
                      e.preventDefault();
                      navigate("/templates");
                    }
                  }}
                >
                  Browse templates <Icon name="open" size={13} />
                </a>
              </div>
            )}
            <div className="ic-template-grid">
              {templates.map((item) => (
                <button
                  className="ic-template-card"
                  key={item.id}
                  onClick={() =>
                    setDialog({ kind: "create", template: item.id })
                  }
                >
                  <TemplateArt type={item.id} />
                  <strong>{item.title}</strong>
                  {isGallery && <span>{item.description}</span>}
                </button>
              ))}
            </div>
          </section>
        )}
        {!isGallery && !agents && (
          <section className="ic-boards-section" aria-label="Board library">
            <div className="ic-boards-heading">
              <h2>
                {section.id === "shared" ? "Shared boards" : "All boards"}
                {!loading && <span>{available.length}</span>}
              </h2>
              <div className="ic-library-controls">
                <label className="ic-search">
                  <Icon name="search" size={17} />
                  <input
                    ref={inputRef}
                    aria-label="Search boards"
                    type="search"
                    value={query}
                    placeholder="Search boards"
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <kbd>/</kbd>
                </label>
                <select
                  aria-label="Sort boards"
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                >
                  <option value="updated">Last edited</option>
                  <option value="name">Name A–Z</option>
                </select>
                <div
                  className="ic-view-toggle"
                  role="group"
                  aria-label="Board layout"
                >
                  <button
                    type="button"
                    className="ic-icon-btn"
                    aria-label="Grid view"
                    aria-pressed={!list}
                    onClick={() => setList(false)}
                  >
                    <Icon name="grid" size={16} />
                  </button>
                  <button
                    type="button"
                    className="ic-icon-btn"
                    aria-label="List view"
                    aria-pressed={list}
                    onClick={() => setList(true)}
                  >
                    <Icon name="list" size={17} />
                  </button>
                </div>
              </div>
            </div>
            <ErrorText message={error} />
            {error && (
              <button
                className="ic-text-link"
                onClick={() => setRetry(retry + 1)}
              >
                Try again
              </button>
            )}
            {loading ? (
              <div className="ic-loading" role="status">
                Loading your boards…
              </div>
            ) : filtered.length > 0 ? (
              <div className={"ic-board-grid" + (list ? " ic-board-list" : "")}>
                {filtered.map((board) => (
                  <BoardCard
                    board={board}
                    key={board.id}
                    onAction={setDialog}
                  />
                ))}
              </div>
            ) : (
              !error && (
                <div className="ic-empty">
                  <span className="ic-empty-icon">
                    <Icon
                      name={
                        query
                          ? "search"
                          : section.id === "shared"
                            ? "shared"
                            : "canvas"
                      }
                      size={27}
                    />
                  </span>
                  <h3>
                    {query
                      ? "No matching boards"
                      : section.id === "shared"
                        ? "No shared boards yet"
                        : "Create your first board"}
                  </h3>
                  <p>
                    {query
                      ? "Try a different board name."
                      : section.id === "shared"
                        ? "Accept an invitation to see a shared board here."
                        : "Start with a blank canvas or pick a template above."}
                  </p>
                  {!query && section.id !== "shared" && (
                    <button
                      className="ic-btn ic-secondary"
                      onClick={() =>
                        setDialog({ kind: "create", template: "blank" })
                      }
                    >
                      <Icon name="plus" size={16} />
                      Create board
                    </button>
                  )}
                </div>
              )
            )}
          </section>
        )}
        {isGallery && <ErrorText message={error} />}
      </main>
      {settings && (
        <AccountSettings
          email={user.email}
          onClose={() => setSettings(false)}
          onPasswordChanged={onPasswordChanged}
        />
      )}
      {dialog && (
        <BoardDialog
          state={dialog}
          onClose={() => setDialog(null)}
          onSaved={(board) => {
            if (dialog.kind === "create" || dialog.kind === "duplicate") {
              setDialog(null);
              navigate(boardPath(board.id));
            } else {
              setBoards((prev) =>
                prev.map((b) => (b.id === board.id ? board : b)),
              );
              setDialog(null);
            }
          }}
          onDeleted={(id) => {
            setBoards((prev) => prev.filter((b) => b.id !== id));
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}
