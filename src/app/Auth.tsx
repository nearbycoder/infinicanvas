import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api, errorMessage } from "./model";
import type { User } from "./model";
import { Brand, ErrorText, Icon } from "./primitives";
import { DemoDiagram } from "./Diagrams";
import { AppearanceButton } from "../theme/AppearanceButton";
import "@fontsource/instrument-serif/latin-400.css";
import "@fontsource/instrument-serif/latin-400-italic.css";
import "./welcome.css";

const demos = [
  { id: "flowchart", tab: "Flowchart", title: "Product", subject: "launch" },
  { id: "mindmap", tab: "Mind map", title: "Product", subject: "discovery" },
  { id: "kanban", tab: "Kanban", title: "Launch", subject: "tasks" },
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
    <main className="ic-auth ic-front">
      <header className="ic-front-header">
        <Brand />
        <AppearanceButton />
      </header>
      <div className="ic-front-body">
        <section className="ic-auth-left" aria-labelledby="auth-heading">
          <div className="ic-auth-form-area">
            <div className="ic-auth-form">
              <h1 id="auth-heading">{text.title}</h1>
              <p className="ic-lede">
                {resetting
                  ? "Use the recovery code you saved in Account settings."
                  : invite
                    ? "Use the email address on your invitation to join this board."
                    : signup
                      ? "Create your workspace to start drawing and sharing boards."
                      : "Sign in to open your boards and pick up where you left off."}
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
                    placeholder="you@example.com"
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
                <div className="ic-field">
                  <div className="ic-password-label">
                    <label htmlFor="auth-password">
                      {resetting ? "New password" : "Password"}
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
                  </div>
                  <span className="ic-password">
                    <input
                      id="auth-password"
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
                </div>
                <ErrorText message={error} />
                <button
                  className="ic-btn ic-primary ic-auth-submit"
                  disabled={busy}
                >
                  {busy ? text.busy : text.submit}
                  <Icon name="arrowRight" size={16} />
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
              <p className="ic-switch-auth">
                <a
                  href="https://buymeacoffee.com/nearbycoder"
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: "inherit" }}
                >
                  Buy me a coffee
                </a>
              </p>
            </div>
          </div>
        </section>
        <section className="ic-sample-board" aria-label="Canvas examples">
          <div className="ic-sample-caption">
            <span className="ic-sample-kicker">
              <Icon name="boards" size={15} /> Example board
            </span>
            <h2>
              {demos[demo].title} <em>{demos[demo].subject}</em>
            </h2>
          </div>
          <div className="ic-sample-art" key={demo}>
            <DemoDiagram mode={demos[demo].id} />
          </div>
          <div
            className="ic-sample-switch"
            role="group"
            aria-label="Preview a diagram"
          >
            {demos.map((item, i) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={i === demo}
                onClick={() => setDemo(i)}
              >
                <Icon
                  name={
                    item.id === "flowchart"
                      ? "shape"
                      : item.id === "mindmap"
                        ? "network"
                        : "kanban"
                  }
                  size={16}
                />
                {item.tab}
              </button>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
