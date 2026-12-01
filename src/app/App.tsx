import "./app.css";
import { useEffect, useState } from "react";
import { api, boardPath, errorMessage, navigate } from "./model";
import type { Board, User } from "./model";
import { Brand, ErrorText, Icon } from "./primitives";
import Auth from "./Auth";
import type { AuthMode } from "./Auth";
import AgentConsent from "./AgentConsent";
import Editor from "./Editor";
import Workspace from "./Workspace";
import { useAppearanceAccount } from "../theme/ThemeProvider";
import "./studio.css";

function Invite({
  user,
  onLogout,
}: {
  user: User;
  onLogout: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const token = window.location.hash.slice(1);
  async function accept() {
    if (!token) {
      setError(
        "This invitation is missing its private link. Open the full link from the board owner.",
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { board } = await api<{ board: Board }>("/invites/accept", "POST", {
        token,
      });
      window.history.replaceState(null, "", boardPath(board.id));
      window.dispatchEvent(new PopStateEvent("popstate"));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="ic-welcome-page">
      <Brand />
      <section className="ic-invitation">
        <span className="ic-intro-icon">
          <Icon name="shared" size={24} />
        </span>
        <h1>Join a shared board</h1>
        <p>
          You’re signed in as <strong>{user.email}</strong>. Accept the
          invitation to open the board.
        </p>
        <ErrorText message={error} />
        <div className="ic-state-actions">
          <button
            className="ic-btn ic-primary"
            onClick={accept}
            disabled={busy}
          >
            {busy ? "Opening…" : "Accept invitation"}
          </button>
          <button className="ic-btn ic-secondary" onClick={() => navigate("/")}>
            Workspace
          </button>
        </div>
        <button
          className="ic-text-link"
          onClick={() => {
            onLogout().catch((err) => setError(errorMessage(err)));
          }}
        >
          Use a different account
        </button>
      </section>
    </main>
  );
}

function currentRoute() {
  return (
    window.location.pathname + window.location.search + window.location.hash
  );
}

export default function App() {
  const [route, setRoute] = useState(currentRoute);
  const [user, setUser] = useState<User | null | undefined>(undefined);
  useAppearanceAccount(user ? user.id : user);
  const [notice, setNotice] = useState("");
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const url = new URL(route, window.location.origin);
  const path = url.pathname.replace(/\/$/, "") || "/";
  const invite = path === "/invite";
  const authorizing = path === "/oauth/authorize";
  const agents = path === "/agents";
  const boardMatch = /^\/boards\/([^/]+)$/.exec(path);
  const mode =
    boardMatch || invite || authorizing || agents
      ? authMode
      : path === "/signup"
        ? "signup"
        : path === "/reset"
          ? "reset"
          : "login";
  function selectAuth(value: AuthMode) {
    setNotice("");
    if (boardMatch || invite || authorizing || agents) setAuthMode(value);
    else navigate("/" + value);
  }
  function showPasswordChanged() {
    setUser(null);
    selectAuth("login");
    setNotice(
      "Password updated. Sign in with your new password. You can generate a fresh recovery code in Account settings.",
    );
  }
  useEffect(() => {
    const onLocation = () => setRoute(currentRoute());
    const expired = () => setUser(null);
    window.addEventListener("popstate", onLocation);
    window.addEventListener("hashchange", onLocation);
    window.addEventListener("infinicanvas:session-expired", expired);
    return () => {
      window.removeEventListener("popstate", onLocation);
      window.removeEventListener("hashchange", onLocation);
      window.removeEventListener("infinicanvas:session-expired", expired);
    };
  }, []);
  useEffect(() => {
    let alive = true;
    setError("");
    api<{ user: User | null }>("/session")
      .then((data) => {
        if (alive) setUser(data.user);
      })
      .catch((err) => {
        if (alive) setError(errorMessage(err));
      });
    return () => {
      alive = false;
    };
  }, [retry]);
  useEffect(() => {
    if (!boardMatch || !user)
      document.title =
        (invite
          ? "Invitation"
          : !user
            ? {
                signup: "Create account",
                reset: "Reset password",
                login: "Sign in",
              }[mode]
            : authorizing
              ? "Connect an agent"
              : agents
                ? "Agent connections"
                : path === "/templates"
                  ? "Templates"
                  : path === "/shared"
                    ? "Shared with me"
                    : "Workspace") + " · InfiniCanvas";
  }, [route, user, authMode]);
  async function logout() {
    await api("/auth/logout", "POST", {});
    setNotice("");
    setAuthMode("login");
    setUser(null);
    if (!invite && !authorizing) navigate("/login");
  }
  if (user === undefined)
    return (
      <div className="ic-welcome-page">
        <Brand />
        <div className="ic-page-state">
          {error ? (
            <>
              <h1>Couldn’t load your workspace</h1>
              <ErrorText message={error} />
              <button
                className="ic-btn ic-secondary"
                onClick={() => setRetry(retry + 1)}
              >
                Try again
              </button>
            </>
          ) : (
            <span role="status">Opening workspace…</span>
          )}
        </div>
      </div>
    );
  if (!user)
    return (
      <Auth
        mode={mode}
        invite={invite}
        notice={notice}
        onMode={selectAuth}
        onRecovered={showPasswordChanged}
        onAuth={(value) => {
          setUser(value);
          setNotice("");
          if (path === "/signup" || path === "/login") navigate("/");
        }}
      />
    );
  if (authorizing) return <AgentConsent query={url.search} user={user} />;
  if (invite) return <Invite user={user} onLogout={logout} />;
  if (boardMatch)
    return (
      <Editor key={user.id + boardMatch[1]} id={boardMatch[1]} user={user} />
    );
  return (
    <Workspace
      key={user.id}
      path={path}
      user={user}
      onLogout={logout}
      onPasswordChanged={showPasswordChanged}
    />
  );
}
