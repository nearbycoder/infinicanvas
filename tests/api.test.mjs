import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

test("account sessions, private invitations, roles and realtime access", async (t) => {
  const bundle = await build({
    entryPoints: ["worker/index.ts"],
    bundle: true,
    write: false,
    format: "esm",
    target: "es2022",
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
      serviceBindings: { ASSETS: () => new Response("Static content") },
      bindings: {
        PUBLIC_APP_ORIGIN: "https://canvas.test",
        PUBLIC_SOCKET_ORIGIN: "https://rooms.test",
        AUTH_PROXY_SECRET: "local-test-proxy-key",
      },
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  const migrations = new URL("../migrations/", import.meta.url);
  for (const filename of (await readdir(migrations))
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    const migration = await readFile(new URL(filename, migrations), "utf8");
    await db.batch(
      migration
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => db.prepare(s)),
    );
  }

  function api(
    path,
    method = "GET",
    body,
    cookie,
    origin = "https://canvas.test",
  ) {
    const headers = new Headers({ Origin: origin });
    if (body !== undefined) headers.set("Content-Type", "application/json");
    if (cookie) headers.set("Cookie", cookie);
    return mf.dispatchFetch("https://rooms.test" + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  async function check(response, status) {
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }
  const password = "two-persimmons-on-a-page";
  async function signup(email) {
    const response = await api("/api/auth/signup", "POST", { email, password });
    const cookie = response.headers.get("set-cookie");
    await check(response, 201);
    assert.match(cookie, /__Host-infinicanvas=/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Secure/);
    return cookie.split(";")[0];
  }

  assert.deepEqual(await check(await api("/api/session"), 200), { user: null });
  await check(await api("/api/boards"), 401);
  const bucket = (name) =>
    createHash("sha256")
      .update("login:" + name)
      .digest("hex");
  const network = bucket("ip:2001:db8:1234:beef::/64");
  await db
    .prepare(
      "INSERT INTO auth_limits (bucket,attempts,expires_at) VALUES (?,75,?)",
    )
    .bind(network, Date.now() + 600_000)
    .run();
  const email = "new-counter@example.test";
  async function forwardedLogin(proxyKey, ip) {
    return mf.dispatchFetch("https://rooms.test/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Infinicanvas-Proxy": proxyKey,
        "X-Infinicanvas-IP": ip,
      },
      body: JSON.stringify({ email, password }),
    });
  }
  await check(
    await forwardedLogin("local-test-proxy-key", "2001:db8:1234:beef::99"),
    429,
  );
  assert.equal(
    await db
      .prepare("SELECT attempts FROM auth_limits WHERE bucket=?")
      .bind(bucket("email:" + email))
      .first("attempts"),
    null,
  );
  await check(await forwardedLogin("spoofed", "2001:db8:1234:beef::99"), 401);
  await check(
    await forwardedLogin("local-test-proxy-key", "2001:db8:1234:aa::1"),
    401,
  );
  const ownerEmail = "owner@example.test";
  const owner = await signup(ownerEmail);
  await check(
    await api("/api/auth/signup", "POST", { email: ownerEmail, password }),
    409,
  );
  await check(
    await api("/api/auth/login", "POST", {
      email: ownerEmail,
      password: "wrong",
    }),
    401,
  );
  const login = await check(
    await api("/api/auth/login", "POST", {
      email: ownerEmail.toUpperCase(),
      password,
    }),
    200,
  );
  assert.equal(login.user.email, ownerEmail);
  assert.deepEqual(
    await check(await api("/api/session", "GET", undefined, owner), 200),
    login,
  );
  await check(
    await api(
      "/api/boards",
      "POST",
      { title: "Blocked cross-origin" },
      owner,
      "https://other.test",
    ),
    403,
  );
  const { board } = await check(
    await api(
      "/api/boards",
      "POST",
      { title: "Roadmap", template: "flowchart" },
      owner,
    ),
    201,
  );
  const path = "/api/boards/" + board.id;
  assert.equal(board.role, "owner");
  const { boards } = await check(
    await api("/api/boards", "GET", undefined, owner),
    200,
  );
  assert.deepEqual(boards, [board]);

  const recipientEmail = "teammate@example.test";
  const invitation = await check(
    await api(
      path + "/members",
      "PUT",
      { email: recipientEmail, role: "viewer" },
      owner,
    ),
    200,
  );
  const link = new URL(invitation.inviteUrl);
  assert.equal(link.origin, "https://canvas.test");
  const token = link.hash.slice(1);
  const recipient = await signup(recipientEmail);
  await check(await api(path, "GET", undefined, recipient), 404);
  await check(await api("/api/invites/accept", "POST", { token }, owner), 403);
  const accepted = await check(
    await api("/api/invites/accept", "POST", { token }, recipient),
    200,
  );
  assert.equal(accepted.board.role, "viewer");
  await check(
    await api("/api/invites/accept", "POST", { token }, recipient),
    403,
  );
  await check(await api(path, "PATCH", { title: "Forbidden" }, recipient), 403);
  await check(await api(path, "DELETE", undefined, recipient), 403);
  await check(await api(path + "/members", "GET", undefined, recipient), 403);
  await check(
    await api(path + "/versions", "POST", { name: "Forbidden" }, recipient),
    403,
  );

  const memberList = await check(
    await api(path + "/members", "GET", undefined, owner),
    200,
  );
  assert.ok(
    memberList.members.some(
      (member) => member.email === recipientEmail && member.status === "active",
    ),
  );

  const { comment } = await check(
    await api(path + "/comments", "POST", { body: "Review shape" }, owner),
    201,
  );
  await check(
    await api(path + "/comments/" + comment.id, "DELETE", undefined, recipient),
    403,
  );
  await check(
    await api(
      path + "/comments/" + comment.id,
      "PATCH",
      { resolved: true },
      recipient,
    ),
    403,
  );
  await check(
    await api(
      path + "/comments",
      "POST",
      { body: "Reviewed", parentId: comment.id },
      recipient,
    ),
    201,
  );
  await check(
    await api(
      path + "/comments/" + comment.id,
      "PATCH",
      { resolved: true },
      owner,
    ),
    200,
  );
  const discussion = await check(
    await api(path + "/comments", "GET", undefined, recipient),
    200,
  );
  assert.equal(discussion.comments[0].resolved, 1);

  function nextFrame(ws, type) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        ws.removeEventListener("message", receive);
        reject(new Error("Timed out waiting for " + type));
      }, 3000);
      function receive(event) {
        const frame = JSON.parse(event.data);
        if (frame.type !== type) return;
        ws.removeEventListener("message", receive);
        clearTimeout(timer);
        resolve(frame);
      }
      ws.addEventListener("message", receive);
    });
  }
  async function openBoard(cookie, targetPath = path) {
    const { url } = await check(
      await api(targetPath + "/socket-ticket", "POST", undefined, cookie),
      200,
    );
    const target = new URL(url);
    assert.equal(target.origin, "wss://rooms.test");
    const local = new URL(await mf.ready);
    const ws = new WebSocket(
      "ws://" + local.host + target.pathname + target.search,
    );
    const snapshot = await nextFrame(ws, "snapshot");
    return { ws, snapshot, url };
  }
  const ownerSocket = (await openBoard(owner)).ws;
  const viewer = await openBoard(recipient);
  assert.deepEqual(viewer.snapshot.elements, []);
  await check(
    await mf.dispatchFetch(viewer.url.replace(/^wss:/, "https:"), {
      headers: { Origin: "https://canvas.test", Upgrade: "websocket" },
    }),
    401,
  );
  const element = {
    type: "rectangle",
    id: "box",
    version: 1,
    versionNonce: 10,
    x: 20,
    y: 10,
  };
  const update = {
    type: "update",
    requestId: "paint",
    elements: [element],
    files: {},
  };
  const denied = nextFrame(viewer.ws, "error");
  viewer.ws.send(JSON.stringify(update));
  assert.match((await denied).message, /view access/);
  const seen = nextFrame(viewer.ws, "update");
  const confirmed = nextFrame(ownerSocket, "ack");
  ownerSocket.send(JSON.stringify(update));
  assert.deepEqual((await seen).elements, [element]);
  assert.equal((await confirmed).requestId, "paint");
  const fileId = "board-image";
  const file = {
    id: fileId,
    mimeType: "image/png",
    created: 999,
    dataURL:
      "data:image/png;base64," + Buffer.alloc(1_150_000, 7).toString("base64"),
  };
  const photo = { ...element, type: "image", id: "photo", fileId };
  const storedImage = nextFrame(ownerSocket, "ack");
  ownerSocket.send(
    JSON.stringify({
      type: "update",
      requestId: "image",
      elements: [photo],
      files: { [fileId]: file },
    }),
  );
  await storedImage;
  // Simulate losing the final publish race after the destination received its
  // last image part. The room and reservation are cleaned before the same ID retries.
  const interrupted = {
    title: "Interrupted copy",
    requestId: crypto.randomUUID(),
  };
  await db.prepare("CREATE TABLE failed_copy_test (id TEXT)").run();
  await db
    .prepare(
      `CREATE TRIGGER skip_copy BEFORE INSERT ON boards WHEN NEW.title='Interrupted copy' BEGIN
    INSERT INTO failed_copy_test VALUES (NEW.id); SELECT RAISE(IGNORE); END`,
    )
    .run();
  await check(
    await api(path + "/duplicate", "POST", interrupted, recipient),
    403,
  );
  const discardedId = await db
    .prepare("SELECT id FROM failed_copy_test")
    .first("id");
  assert.ok(discardedId);
  await check(
    await api("/api/boards/" + discardedId, "GET", undefined, recipient),
    404,
  );
  assert.equal(
    await db
      .prepare("SELECT id FROM board_copies WHERE request_id=?")
      .bind(interrupted.requestId)
      .first("id"),
    null,
  );
  const namespace = await mf.getDurableObjectNamespace("BOARD_ROOMS");
  const discarded = namespace.get(namespace.idFromName(discardedId));
  const exportDiscarded = await discarded.fetch(
    "https://room.internal/clone/export",
    {
      method: "POST",
      headers: { "X-Copy-Job": crypto.randomUUID() },
    },
  );
  assert.deepEqual(JSON.parse((await exportDiscarded.text()).trim()), [
    "end",
    0,
    0,
    0,
  ]);
  await db.prepare("DROP TRIGGER skip_copy").run();
  const duplicate = { ...interrupted, title: "My private copy" };
  const { board: copy } = await check(
    await api(path + "/duplicate", "POST", duplicate, recipient),
    201,
  );
  const copiedPath = "/api/boards/" + copy.id;
  assert.equal(copy.role, "owner");
  assert.equal(copy.ownerEmail, recipientEmail);
  assert.equal(copy.title, duplicate.title);
  assert.deepEqual(
    (
      await check(
        await api(path + "/duplicate", "POST", duplicate, recipient),
        200,
      )
    ).board,
    copy,
  );
  await check(await api(copiedPath, "GET", undefined, owner), 404);
  assert.deepEqual(
    (
      await check(
        await api(copiedPath + "/comments", "GET", undefined, recipient),
        200,
      )
    ).comments,
    [],
  );
  assert.deepEqual(
    (
      await check(
        await api(copiedPath + "/versions", "GET", undefined, recipient),
        200,
      )
    ).versions,
    [],
  );
  const copiedMembers = await check(
    await api(copiedPath + "/members", "GET", undefined, recipient),
    200,
  );
  assert.deepEqual(
    copiedMembers.members.map((member) => member.email),
    [recipientEmail],
  );
  const copied = await openBoard(recipient, copiedPath);
  assert.deepEqual(copied.snapshot.elements, [element, photo]);
  assert.deepEqual(copied.snapshot.files[fileId], file);
  const departed = nextFrame(ownerSocket, "leave");
  await check(
    await api(
      path + "/members",
      "PUT",
      { email: recipientEmail, role: "editor" },
      owner,
    ),
    200,
  );
  await departed;
  const renamed = await check(
    await api(path, "PATCH", { title: "Updated roadmap" }, recipient),
    200,
  );
  assert.equal(renamed.board.title, "Updated roadmap");
  assert.equal(renamed.board.role, "editor");
  const saved = await check(
    await api(path + "/versions", "POST", { name: "Start" }, recipient),
    201,
  );
  const history = await check(
    await api(path + "/versions", "GET", undefined, owner),
    200,
  );
  assert.equal(history.versions[0].id, saved.version.id);
  const editor = await openBoard(recipient);
  assert.deepEqual(editor.snapshot.elements, [element, photo]);
  const moved = nextFrame(ownerSocket, "update");
  editor.ws.send(
    JSON.stringify({
      ...update,
      elements: [{ ...element, version: 2, x: 100 }],
    }),
  );
  assert.equal((await moved).elements[0].x, 100);
  const restored = nextFrame(ownerSocket, "snapshot");
  await check(
    await api(
      path + "/versions/" + saved.version.id + "/restore",
      "POST",
      undefined,
      owner,
    ),
    200,
  );
  const restoredElement = (await restored).elements[0];
  assert.equal(restoredElement.x, 20);
  assert.ok(restoredElement.version > 2);
  const revoked = nextFrame(ownerSocket, "leave");
  await check(
    await api(path + "/members", "DELETE", { email: recipientEmail }, owner),
    200,
  );
  await revoked;
  await check(await api(path + "/duplicate", "POST", {}, recipient), 404);
  const independent = await openBoard(recipient, copiedPath);
  assert.deepEqual(independent.snapshot.elements, [element, photo]);
  await check(await api(copiedPath, "DELETE", undefined, recipient), 200);
  await check(await api(path + "/versions", "GET", undefined, recipient), 404);
  await check(
    await api(path + "/socket-ticket", "POST", undefined, recipient),
    404,
  );
  const logout = await api("/api/auth/logout", "POST", undefined, owner);
  assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
  await check(logout, 200);
  await check(await api(path, "GET", undefined, owner), 401);
});
