import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

test("changing a password revokes sessions and recovery codes are single use", async (t) => {
  const bundle = await build({
    entryPoints: ["worker/index.ts"],
    bundle: true,
    format: "esm",
    write: false,
    external: ["cloudflare:workers"],
  });
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: "2026-11-01",
      d1Databases: ["DB"],
      durableObjects: {
        BOARD_ROOMS: { className: "BoardRoom", useSQLite: true },
      },
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  for (const path of (await readdir("migrations"))
    .filter((p) => p.endsWith(".sql"))
    .sort()) {
    const sql = await readFile("migrations/" + path, "utf8");
    await db.batch(
      sql
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => db.prepare(s)),
    );
  }
  const origin = "https://test.invalid";
  const req = (path, body, cookie) =>
    mf.dispatchFetch(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        Cookie: cookie || "",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const email = "owner@example.invalid";
  const old = "initial password",
    changed = "changed password",
    replacement = "recovered password";
  const signup = await req("/api/auth/signup", { email, password: old });
  assert.equal(signup.status, 201);
  const cookie = signup.headers.get("Set-Cookie").split(";")[0];
  assert.equal(
    (await req("/api/account/recovery-code", { password: "wrong" }, cookie))
      .status,
    400,
  );
  const generate = async (password, session) => {
    const res = await req("/api/account/recovery-code", { password }, session);
    assert.equal(res.status, 200);
    return (await res.json()).code;
  };
  const first = await generate(old, cookie);
  const second = await generate(old, cookie);
  assert.match(second, /^[a-f0-9]{40}$/);
  assert.notEqual(first, second);
  const recover = (code) =>
    req("/api/auth/recover", { email, code, newPassword: replacement });
  assert.equal((await recover(first)).status, 400);
  assert.equal(
    (
      await req(
        "/api/account/password",
        { currentPassword: old, newPassword: changed },
        cookie,
      )
    ).status,
    200,
  );
  assert.equal((await recover(second)).status, 400);
  assert.deepEqual(
    await (await req("/api/session", undefined, cookie)).json(),
    { user: null },
  );
  const login = (password) => req("/api/auth/login", { email, password });
  assert.equal((await login(old)).status, 401);
  const next = await login(changed);
  assert.equal(next.status, 200);
  const newCookie = next.headers.get("Set-Cookie").split(";")[0];
  const third = await generate(changed, newCookie);
  const attempts = await Promise.all([recover(third), recover(third)]);
  assert.equal(attempts.filter((r) => r.status === 200).length, 1);
  assert.equal((await recover(third)).status, 400);
  assert.deepEqual(
    await (await req("/api/session", undefined, newCookie)).json(),
    { user: null },
  );
  assert.equal((await login(changed)).status, 401);
  assert.equal((await login(replacement)).status, 200);
});
