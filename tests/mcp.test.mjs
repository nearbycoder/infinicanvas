import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const origin = "https://canvas.test";

test(
  "MCP clients discover, draw and edit live private boards through the public Worker entry point",
  { timeout: 60_000 },
  async (t) => {
    const bundle = await build({
      entryPoints: ["worker/index.ts"],
      bundle: true,
      write: false,
      format: "esm",
      target: "es2022",
      conditions: ["workerd", "browser"],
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
        serviceBindings: {
          ASSETS: () => new Response("Asset fallback", { status: 404 }),
        },
        bindings: {
          PUBLIC_APP_ORIGIN: origin,
          PUBLIC_SOCKET_ORIGIN: "https://rooms.test",
        },
      }),
    );
    t.after(() => mf.dispose());
    const db = await mf.getD1Database("DB");
    const path = new URL("../migrations/", import.meta.url);
    for (const filename of (await readdir(path))
      .filter((name) => name.endsWith(".sql"))
      .sort()) {
      const sql = await readFile(new URL(filename, path), "utf8");
      await db.batch(
        sql
          .split(";")
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => db.prepare(s)),
      );
    }
    const app = (
      path,
      { method = "GET", body, cookie, headers: extra = {} } = {},
    ) =>
      mf.dispatchFetch(origin + path, {
        method,
        headers: {
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(cookie ? { Cookie: cookie } : {}),
          ...extra,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    async function json(response, expected) {
      const value = await response.json();
      assert.equal(response.status, expected, JSON.stringify(value));
      return value;
    }
    async function signup(email) {
      const response = await app("/api/auth/signup", {
        method: "POST",
        body: { email, password: "my-canvas-passphrase" },
      });
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      const { user } = await json(response, 201);
      return { user, cookie };
    }
    async function issue(cookie, access) {
      return json(
        await app("/api/account/agent-connections", {
          method: "POST",
          cookie,
          body: { name: "Test connection", access },
        }),
        201,
      );
    }
    const unauthorized = await app("/mcp");
    assert.equal(unauthorized.status, 401);
    assert.match(
      unauthorized.headers.get("WWW-Authenticate"),
      /resource_metadata="https:\/\/canvas.test\/\.well-known\/oauth-protected-resource\/mcp"/,
    );
    const owner = await signup("owner@example.com");
    const visitor = await signup("visitor@example.com");
    const editor = await issue(owner.cookie, "edit");
    const reader = await issue(owner.cookie, "read");
    const outsider = await issue(visitor.cookie, "edit");
    assert.equal((await app("/mcp", { cookie: owner.cookie })).status, 401);
    assert.equal(
      (
        await app("/mcp", {
          headers: {
            Authorization: "Bearer " + editor.token,
            Origin: "https://unrelated.test",
          },
        })
      ).status,
      403,
    );

    async function connect(token, modern = false) {
      const client = new Client(
        { name: "canvas-test", version: "1.0" },
        {
          versionNegotiation: {
            mode: modern ? { pin: "2026-07-28" } : "legacy",
          },
        },
      );
      const transport = new StreamableHTTPClientTransport(
        new URL(origin + "/mcp"),
        {
          requestInit: { headers: { Authorization: "Bearer " + token } },
          fetch: async (url, init) => mf.dispatchFetch(String(url), init),
        },
      );
      await client.connect(transport);
      t.after(() => client.close());
      return client;
    }
    const agent = await connect(editor.token, true);
    const readOnlyAgent = await connect(reader.token);
    assert.equal(agent.getProtocolEra(), "modern");
    assert.equal(readOnlyAgent.getProtocolEra(), "legacy");
    const discovered = await readOnlyAgent.listTools();
    assert.deepEqual(discovered.tools.map((tool) => tool.name).sort(), [
      "create_board",
      "draw_elements",
      "list_boards",
      "read_board",
      "rename_board",
    ]);
    const call = (client, name, args = {}) =>
      client.callTool({ name, arguments: args });
    async function ok(client, name, args = {}) {
      const output = await call(client, name, args);
      assert.ok(!output.isError, JSON.stringify(output.content));
      return output.structuredContent ?? JSON.parse(output.content[0].text);
    }
    const { board } = await ok(agent, "create_board", {
      title: "Agent sketch",
    });
    assert.equal(board.role, "owner");
    assert.equal(board.url, origin + "/boards/" + board.id);
    assert.deepEqual(
      (await ok(readOnlyAgent, "list_boards", { query: "sketch" })).boards.map(
        (b) => b.id,
      ),
      [board.id],
    );

    // A real live editor socket must receive agent edits, including bound labels.
    const ticket = await json(
      await app("/api/boards/" + board.id + "/socket-ticket", {
        method: "POST",
        cookie: owner.cookie,
      }),
      200,
    );
    const local = await mf.ready;
    const destination = new URL(ticket.url);
    const ws = new WebSocket(
      "ws://" + local.host + destination.pathname + destination.search,
    );
    t.after(() => ws.close());
    function nextFrame(type) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          ws.removeEventListener("message", listener);
          reject(Error("No " + type + " frame"));
        }, 10_000);
        const listener = (event) => {
          const frame = JSON.parse(event.data);
          if (frame.type === type) {
            clearTimeout(timer);
            ws.removeEventListener("message", listener);
            resolve(frame);
          }
        };
        ws.addEventListener("message", listener);
      });
    }
    await nextFrame("snapshot");
    const drawing = {
      boardId: board.id,
      requestId: "first-drawing",
      operations: [
        {
          op: "create",
          id: "start",
          type: "rectangle",
          x: -2_000_000,
          y: 1_500_000,
          label: "Start",
        },
        {
          op: "create",
          id: "end",
          type: "diamond",
          x: -1_999_600,
          y: 1_500_000,
          label: "Done?",
        },
        {
          op: "create",
          id: "edge",
          type: "arrow",
          fromId: "start",
          toId: "end",
        },
      ],
    };
    const broadcast = nextFrame("update");
    const saved = await ok(agent, "draw_elements", drawing);
    assert.equal(saved.replayed, false);
    const live = await broadcast;
    assert.ok(
      live.elements.some((e) => e.id === "start" && e.x === -2_000_000),
    );
    assert.ok(
      live.elements.some((e) => e.type === "text" && e.text === "Start"),
    );
    const arrow = live.elements.find((e) => e.id === "edge");
    assert.equal(arrow.startBinding.elementId, "start");
    assert.equal(arrow.endBinding.elementId, "end");
    assert.equal((await ok(agent, "draw_elements", drawing)).replayed, true);
    assert.ok(
      (
        await call(agent, "draw_elements", {
          ...drawing,
          operations: [{ op: "delete", id: "end" }],
        })
      ).isError,
    );

    const first = await ok(readOnlyAgent, "read_board", {
      boardId: board.id,
      limit: 1,
    });
    assert.equal(first.elements.length, 1);
    assert.notEqual(first.nextCursor, null);
    const second = await ok(agent, "read_board", {
      boardId: board.id,
      limit: 1,
      cursor: first.nextCursor,
    });
    assert.notEqual(first.elements[0].id, second.elements[0].id);
    const shape = (
      await ok(agent, "read_board", { boardId: board.id })
    ).elements.find((e) => e.id === "start");
    const edit = {
      boardId: board.id,
      requestId: "shift",
      operations: [
        {
          op: "update",
          id: "start",
          x: 222_222,
          expectedVersion: shape.version,
          expectedVersionNonce: shape.versionNonce,
        },
      ],
    };
    await ok(agent, "draw_elements", edit);
    assert.ok(
      (
        await call(agent, "draw_elements", {
          ...edit,
          requestId: "stale-shift",
        })
      ).isError,
    );
    await ok(agent, "draw_elements", {
      boardId: board.id,
      requestId: "remove-arrow",
      operations: [{ op: "delete", id: "edge" }],
    });
    assert.ok(
      !(await ok(agent, "read_board", { boardId: board.id })).elements.some(
        (e) => e.id === "edge",
      ),
    );
    assert.equal(
      (await ok(agent, "rename_board", { boardId: board.id, title: "Mapped" }))
        .board.title,
      "Mapped",
    );

    const forbidden = await app("/mcp", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + reader.token,
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-11-25",
      },
      body: {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "create_board", arguments: { title: "Forbidden" } },
      },
    });
    assert.equal(forbidden.status, 403);
    assert.match(
      forbidden.headers.get("WWW-Authenticate"),
      /insufficient_scope/,
    );
    const visitorAgent = await connect(outsider.token);
    assert.equal((await ok(visitorAgent, "list_boards")).boards.length, 0);
    assert.ok(
      (await call(visitorAgent, "read_board", { boardId: board.id })).isError,
    );
    await db
      .prepare(
        "INSERT INTO board_members (board_id,user_id,role) VALUES (?,?,'viewer')",
      )
      .bind(board.id, visitor.user.id)
      .run();
    assert.equal(
      (await ok(visitorAgent, "read_board", { boardId: board.id })).board.role,
      "viewer",
    );
    assert.ok((await call(visitorAgent, "draw_elements", drawing)).isError);
    await json(
      await app("/api/account/agent-connections/" + editor.connection.id, {
        method: "DELETE",
        cookie: owner.cookie,
      }),
      200,
    );
    assert.equal(
      (
        await app("/mcp", {
          headers: { Authorization: "Bearer " + editor.token },
        })
      ).status,
      401,
    );
  },
);
