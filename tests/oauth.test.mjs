import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

test("MCP consent binds a single-use code to its client, callback, resource, and PKCE verifier; refresh rotation and revocation are enforced", async (t) => {
  const bundle = await build({
    entryPoints: ["worker/index.ts"],
    bundle: true,
    write: false,
    format: "esm",
    conditions: ["workerd", "browser"],
    external: ["cloudflare:workers"],
  });
  const origin = "https://canvas.test",
    resource = origin + "/mcp";
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: "2026-11-01",
      d1Databases: ["DB"],
      bindings: { PUBLIC_APP_ORIGIN: origin },
      durableObjects: {
        BOARD_ROOMS: { className: "BoardRoom", useSQLite: true },
      },
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  for (const f of (await readdir("migrations"))
    .filter((n) => n.endsWith(".sql"))
    .sort()) {
    await db.batch(
      (await readFile("migrations/" + f, "utf8"))
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => db.prepare(s)),
    );
  }
  const post = (p, body, cookie, extra) =>
    mf.dispatchFetch(origin + p, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        Cookie: cookie || "",
        ...extra,
      },
      body: JSON.stringify(body),
    });
  const exchange = (data, headers = {}) =>
    mf.dispatchFetch(origin + "/oauth/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        ...headers,
      },
      body: new URLSearchParams(data).toString(),
    });
  const redirect = "http://127.0.0.1:7123/callback";
  const reg = await post("/oauth/register", {
    client_name: "OAuth test",
    redirect_uris: [redirect],
    token_endpoint_auth_method: "client_secret_basic",
    grant_types: ["authorization_code", "refresh_token"],
  });
  assert.equal(reg.status, 201);
  const { client_id, client_secret, scope, grant_types } = await reg.json();
  assert.equal(scope, "boards:read boards:write");
  assert.deepEqual(grant_types, ["authorization_code", "refresh_token"]);
  const basic = {
    Authorization:
      "Basic " +
      Buffer.from(client_id + ":" + client_secret).toString("base64"),
  };
  assert.equal(
    (await post("/oauth/register", { redirect_uris: ["javascript:alert(1)"] }))
      .status,
    400,
  );
  const verifier = randomBytes(40).toString("base64url"),
    challenge = createHash("sha256").update(verifier).digest("base64url");
  const query = new URLSearchParams({
    client_id,
    redirect_uri: redirect,
    code_challenge: challenge,
    code_challenge_method: "S256",
    response_type: "code",
    scope: "boards:read boards:write",
    resource,
    state: "test-state",
  });
  const user = await post("/api/auth/signup", {
    email: "oauth@example.invalid",
    password: "test-password-123",
  });
  const cookie = user.headers.get("set-cookie").split(";")[0];
  const consent = (q, overrides = {}, headers = {}) =>
    post(
      "/api/mcp/authorization",
      { query: q.toString(), decision: "allow", write: false, ...overrides },
      cookie,
      headers,
    );
  await t.test(
    "registration rejects malformed or unsupported client metadata",
    async () => {
      for (const metadata of [
        { grant_types: "authorization_code" },
        { grant_types: [] },
        { grant_types: ["refresh_token"] },
        { grant_types: ["authorization_code", "client_credentials"] },
        { response_types: [] },
        { response_types: "code" },
        { response_types: ["code", "token"] },
        { scope: ["boards:read"] },
        { scope: "boards:read users:admin" },
        { scope: "boards:write" },
      ]) {
        const registered = await post("/oauth/register", {
          redirect_uris: [redirect],
          ...metadata,
        });
        assert.equal(registered.status, 400, JSON.stringify(metadata));
        assert.equal(
          (await registered.json()).error,
          "invalid_client_metadata",
        );
      }
    },
  );
  await t.test(
    "read-only registration caps consent and code-only registration omits refresh",
    async () => {
      const registered = await post("/oauth/register", {
        redirect_uris: [redirect],
        scope: "boards:read",
        token_endpoint_auth_method: "none",
      });
      assert.equal(registered.status, 201);
      const client = await registered.json();
      assert.equal(client.scope, "boards:read");
      assert.deepEqual(client.grant_types, ["authorization_code"]);
      assert.deepEqual(client.response_types, ["code"]);
      const requested = new URLSearchParams(query);
      requested.set("client_id", client.client_id);
      const inspect = () =>
        mf.dispatchFetch(origin + "/api/mcp/authorization?" + requested, {
          headers: { Cookie: cookie },
        });
      assert.equal((await inspect()).status, 400);
      assert.equal((await consent(requested, { write: true })).status, 400);
      requested.delete("scope");
      const view = await inspect();
      assert.equal(view.status, 200);
      assert.equal((await view.json()).write, false);
      const allowed = await consent(requested, { write: true });
      assert.equal(allowed.status, 200);
      const callback = new URL((await allowed.json()).redirect);
      const issued = await exchange({
        grant_type: "authorization_code",
        client_id: client.client_id,
        code: callback.searchParams.get("code"),
        code_verifier: verifier,
        redirect_uri: redirect,
        resource,
      });
      assert.equal(issued.status, 200);
      const token = await issued.json();
      assert.equal(token.scope, "boards:read");
      assert.ok(token.access_token);
      assert.equal(token.refresh_token, undefined);
      const refused = await exchange({
        grant_type: "refresh_token",
        client_id: client.client_id,
        refresh_token: "unissued",
        resource,
      });
      assert.equal(refused.status, 400);
      assert.equal((await refused.json()).error, "unauthorized_client");
    },
  );
  for (const [key, value] of [
    ["redirect_uri", "https://other.test/callback"],
    ["resource", "https://other.test/mcp"],
    ["code_challenge_method", "plain"],
  ]) {
    const bad = new URLSearchParams(query);
    bad.set(key, value);
    assert.equal((await consent(bad)).status, 400);
  }
  assert.equal(
    (await consent(query, {}, { Origin: "https://different.test" })).status,
    403,
  );
  const denied = new URL(
    (await (await consent(query, { decision: "deny" })).json()).redirect,
  );
  assert.equal(denied.searchParams.get("error"), "access_denied");
  assert.equal(denied.searchParams.get("state"), "test-state");
  const allowed = new URL((await (await consent(query)).json()).redirect);
  const data = {
    grant_type: "authorization_code",
    code: allowed.searchParams.get("code"),
    code_verifier: verifier,
    redirect_uri: redirect,
    resource,
  };
  assert.equal((await exchange(data)).status, 401);
  assert.equal(
    (await exchange({ ...data, code_verifier: verifier + "A" }, basic)).status,
    400,
  );
  assert.equal(
    (await exchange({ ...data, resource: "https://other.test/mcp" }, basic))
      .status,
    400,
  );
  assert.equal(
    (await exchange({ ...data, redirect_uri: redirect + "/other" }, basic))
      .status,
    400,
  );
  const issued = await exchange(data, basic);
  assert.equal(issued.status, 200);
  const tokens = await issued.json();
  assert.equal(tokens.scope, "boards:read");
  assert.equal((await exchange(data, basic)).status, 400);
  const refresh = {
    grant_type: "refresh_token",
    refresh_token: tokens.refresh_token,
    resource,
  };
  assert.equal(
    (await exchange({ ...refresh, scope: "boards:read boards:write" }, basic))
      .status,
    400,
  );
  const rotated = await exchange(refresh, basic);
  assert.equal(rotated.status, 200);
  const fresh = await rotated.json();
  assert.notEqual(fresh.access_token, tokens.access_token);
  assert.equal((await exchange(refresh, basic)).status, 400);
  assert.equal(
    (await exchange({ ...refresh, refresh_token: fresh.refresh_token }, basic))
      .status,
    400,
  );
  await t.test(
    "concurrent refresh exchanges invalidate the reused grant",
    async () => {
      const callback = new URL((await (await consent(query)).json()).redirect);
      const issued = await exchange(
        { ...data, code: callback.searchParams.get("code") },
        basic,
      );
      const first = await issued.json();
      const request = { ...refresh, refresh_token: first.refresh_token };
      const attempts = await Promise.all([
        exchange(request, basic),
        exchange(request, basic),
      ]);
      assert.deepEqual(
        attempts.map((response) => response.status).sort(),
        [200, 400],
      );
      const rotated = await attempts
        .find((response) => response.status === 200)
        .json();
      assert.equal(
        (
          await exchange(
            { ...request, refresh_token: rotated.refresh_token },
            basic,
          )
        ).status,
        400,
      );
    },
  );
});
