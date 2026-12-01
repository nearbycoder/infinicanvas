import { useEffect, useState } from "react";
import { api, errorMessage, navigate, type User } from "./model";
import { Brand, ErrorText } from "./primitives";
import "./agents.css";

type GrantInfo = { name: string; redirectOrigin: string; write: boolean };
export default function AgentConsent({
  query,
  user,
}: {
  query: string;
  user: User;
}) {
  const [info, setInfo] = useState<GrantInfo | null>(null),
    [write, setWrite] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setInfo(null);
    setError("");
    api<GrantInfo>("/mcp/authorization" + query)
      .then((data) => {
        if (active) {
          setInfo(data);
          setWrite(data.write);
        }
      })
      .catch((e) => {
        if (active) setError(errorMessage(e));
      });
    return () => {
      active = false;
    };
  }, [query]);
  async function decide(decision: "allow" | "deny") {
    setBusy(true);
    setError("");
    try {
      const { redirect } = await api<{ redirect: string }>(
        "/mcp/authorization",
        "POST",
        { query, decision, write },
      );
      window.location.assign(redirect);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <main className="ic-welcome-page">
      <Brand />
      <section className="ic-agent-consent">
        <h1>Connect an agent</h1>
        {info ? (
          <>
            <p>
              <strong>{info.name}</strong> is asking to use InfiniCanvas as{" "}
              <strong>{user.email}</strong>.
            </p>
            <p className="ic-agent-callback">
              The authorization response will go to{" "}
              <strong>{info.redirectOrigin}</strong>.
            </p>
            <ul>
              <li>List and read boards you own or can access.</li>
            </ul>
            {info.write && (
              <label className="ic-agent-permission">
                <input
                  type="checkbox"
                  checked={write}
                  onChange={(e) => setWrite(e.target.checked)}
                />{" "}
                Allow this agent to create boards, rename them, and edit
                drawings where you have edit access.
              </label>
            )}
            <ErrorText message={error} />
            <div className="ic-dialog-actions">
              <button
                className="ic-btn ic-secondary"
                onClick={() => decide("deny")}
                disabled={busy}
              >
                Deny
              </button>
              <button
                className="ic-btn ic-primary"
                onClick={() => decide("allow")}
                disabled={busy}
              >
                Authorize agent
              </button>
            </div>
          </>
        ) : error ? (
          <>
            <ErrorText message={error} />
            <button
              className="ic-btn ic-secondary"
              onClick={() => navigate("/agents")}
            >
              Agent connections
            </button>
          </>
        ) : (
          <p>Loading authorization request…</p>
        )}
      </section>
    </main>
  );
}
