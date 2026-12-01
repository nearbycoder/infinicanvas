import { useState } from "react";
import type { FormEvent } from "react";
import { api, errorMessage } from "./model";
import { ErrorText, Icon, Modal } from "./primitives";

export default function AccountSettings({
  email,
  onClose,
  onPasswordChanged,
}: {
  email: string;
  onClose: () => void;
  onPasswordChanged: () => void;
}) {
  const [tab, setTab] = useState<"password" | "recovery">("password");
  const [password, setPassword] = useState("");
  const [next, setNext] = useState("");
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const recovery = tab === "recovery";

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (recovery) {
        const result = await api<{ code: string }>(
          "/account/recovery-code",
          "POST",
          { password },
        );
        setCode(result.code);
        setPassword("");
      } else {
        await api("/account/password", "POST", {
          currentPassword: password,
          newPassword: next,
        });
        onPasswordChanged();
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  function changeTab(value: typeof tab) {
    setTab(value);
    setPassword("");
    setNext("");
    setError("");
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setError("Select and copy your recovery code from the field.");
    }
  }
  return (
    <Modal
      title="Account settings"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <p className="ic-dialog-subtitle">{email}</p>
      {code ? (
        <>
          <h3 className="ic-settings-title">Save your recovery code</h3>
          <p className="ic-dialog-copy">
            Store this code privately in your password manager. You’ll see it
            here only once.
          </p>
          <label className="ic-field ic-code-field">
            Recovery code
            <input
              readOnly
              spellCheck={false}
              value={code}
              onFocus={(e) => e.currentTarget.select()}
            />
          </label>
          <ErrorText message={error} />
          <div className="ic-dialog-actions">
            <button className="ic-btn ic-secondary" onClick={copy}>
              <Icon name={copied ? "check" : "copy"} size={15} />
              {copied ? "Copied" : "Copy code"}
            </button>
            <button className="ic-btn ic-primary" onClick={onClose}>
              Done
            </button>
          </div>
        </>
      ) : (
        <>
          <div
            className="ic-settings-tabs"
            aria-label="Account settings sections"
          >
            {(["password", "recovery"] as const).map((value) => (
              <button
                key={value}
                disabled={busy}
                aria-pressed={tab === value}
                onClick={() => changeTab(value)}
              >
                {value === "password" ? "Password" : "Recovery code"}
              </button>
            ))}
          </div>
          <form className="ic-settings-form" onSubmit={submit}>
            <p className="ic-dialog-copy">
              {recovery
                ? "A single-use recovery code lets you reset a forgotten password. Generating a new code replaces any previous code."
                : "Changing your password signs you out on all devices and invalidates your recovery code."}
            </p>
            <label className="ic-field">
              Current password
              <input
                type="password"
                autoComplete="current-password"
                maxLength={256}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </label>
            {!recovery && (
              <label className="ic-field">
                New password
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder="At least 10 characters"
                  minLength={10}
                  maxLength={256}
                  value={next}
                  onChange={(e) => setNext(e.target.value)}
                  required
                />
              </label>
            )}
            <ErrorText message={error} />
            <div className="ic-dialog-actions">
              <button
                className="ic-btn ic-secondary"
                type="button"
                disabled={busy}
                onClick={onClose}
              >
                Cancel
              </button>
              <button className="ic-btn ic-primary" disabled={busy}>
                {busy
                  ? "Saving…"
                  : recovery
                    ? "Generate recovery code"
                    : "Change password"}
              </button>
            </div>
          </form>
        </>
      )}
    </Modal>
  );
}
