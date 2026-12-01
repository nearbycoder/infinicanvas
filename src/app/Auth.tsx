import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api, errorMessage } from "./model";
import type { User } from "./model";
import { Brand, ErrorText, Icon } from "./primitives";
import { DemoDiagram } from "./Diagrams";

const demos = [
  { id: "flowchart", tab: "Flowchart", title: "Product launch" },
  { id: "mindmap", tab: "Mind map", title: "Product discovery" },
  { id: "kanban", tab: "Kanban", title: "Launch tasks" },
] as const;

export type AuthMode = "login" | "signup" | "reset";
const formText = {
  login: { title: "Welcome back", submit: "Sign in", busy: "Signing in…" },
  signup: {
    title: "Create an account",
    submit: "Create account",
    busy: "Creating account…",
  },
  reset: {
    title: "Reset password",
    submit: "Reset password",
    busy: "Resetting password…",
  },
};

export default function Auth({
  mode,
  notice,
  invite,
  onMode,
  onAuth,
  onRecovered,
}: {
  mode: AuthMode;
  notice: string;
  invite: boolean;
  onMode: (mode: AuthMode) => void;
  onAuth: (user: User) => void;
  onRecovered: () => void;
}) {
  const signup = mode === "signup";
  const resetting = mode === "reset";
  const text = formText[mode];
  const [code, setCode] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState(0);
  useEffect(() => {
    setError("");
    setPassword("");
    setVisible(false);
    setCode("");
  }, [mode]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (resetting) {
        await api("/auth/recover", "POST", {
          email: email.trim(),
          code: code.trim(),
          newPassword: password,
        });
        onRecovered();
        return;
      }
      const { user } = await api<{ user: User }>(
        "/auth/" + (signup ? "signup" : "login"),
        "POST",
        { email: email.trim(), password },
      );
      onAuth(user);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="ic-auth">
      <section className="ic-auth-left">
        <header className="ic-auth-brand">
          <Brand />
        </header>
        <div className="ic-auth-form-area">
          <div className="ic-auth-form">
            <div className="ic-intro-icon">
              <Icon name={invite ? "shared" : "canvas"} size={25} />
            </div>
            <h1>{text.title}</h1>
            <p className="ic-lede">
              {resetting
                ? "Use the recovery code you saved in Account settings."
                : invite
                  ? "Use the email address on your invitation to join this board."
                  : signup
                    ? "Create your workspace to start drawing and sharing boards."
                    : "Sign in to your InfiniCanvas workspace."}
            </p>
            {notice && (
              <p className="ic-auth-notice" role="status">
                {notice}
              </p>
            )}
            <form onSubmit={submit}>
              <label className="ic-field">
                Email address
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              {resetting && (
                <label className="ic-field">
                  Recovery code
                  <input
                    name="recovery-code"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    required
                    minLength={40}
                    maxLength={40}
                    pattern="[0-9a-fA-F]{40}"
                    placeholder="40-character recovery code"
                    value={code}
                    onChange={(e) => setCode(e.target.value.trim())}
                  />
                </label>
              )}
              <label className="ic-field">
                {resetting ? "New password" : "Password"}
                <span className="ic-password">
                  <input
                    name="password"
                    type={visible ? "text" : "password"}
                    autoComplete={
                      mode === "login" ? "current-password" : "new-password"
                    }
                    minLength={mode === "login" ? undefined : 10}
                    maxLength={256}
                    required
                    placeholder={
                      mode === "login"
                        ? "Enter your password"
                        : "At least 10 characters"
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    aria-label={visible ? "Hide password" : "Show password"}
                    aria-pressed={visible}
                    onClick={() => setVisible(!visible)}
                  >
                    <Icon name={visible ? "eyeOff" : "eye"} />
                  </button>
                </span>
              </label>
              {mode === "login" && (
                <button
                  className="ic-forgot"
                  type="button"
                  disabled={busy}
                  onClick={() => onMode("reset")}
                >
                  Reset password
                </button>
              )}
              <ErrorText message={error} />
              <button
                className="ic-btn ic-primary ic-auth-submit"
                disabled={busy}
              >
                {busy ? text.busy : text.submit}
              </button>
            </form>
            <p className="ic-switch-auth">
              {resetting
                ? "Remembered your password?"
                : signup
                  ? "Already have an account?"
                  : "New to InfiniCanvas?"}{" "}
              <button
                className="ic-text-link"
                onClick={() => onMode(mode === "login" ? "signup" : "login")}
                disabled={busy}
              >
                {mode === "login" ? "Create an account" : "Sign in"}
              </button>
            </p>
          </div>
        </div>
      </section>
      <section className="ic-showcase" aria-label="Canvas examples">
        <div className="ic-showcase-content">
          <h2>Explore the canvas</h2>
          <p>Try a preview of the diagrams you can build together.</p>
          <div className="ic-demo-window">
            <div className="ic-demo-title">
              <span className="ic-demo-doc">
                <Icon name="canvas" size={17} />
              </span>
              <strong>{demos[demo].title}</strong>
              <span className="ic-demo-preview">Preview</span>
            </div>
            <div className="ic-demo-surface">
              <DemoDiagram mode={demos[demo].id} />
            </div>
          </div>
          <div className="ic-demo-tabs" aria-label="Preview a diagram">
            {demos.map((item, i) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={i === demo}
                onClick={() => setDemo(i)}
              >
                {item.tab}
              </button>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}
