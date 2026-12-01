import { DurableObject } from "cloudflare:workers";
import { handleClone, clearCloneExports } from "./clone";
import { renderThumbnail } from "./thumbnail";
import { Discussion } from "./discussion";
import { AgentScene, AgentSceneError } from "./agent-scene";
import { getLiveAgentRole } from "./agent-auth";
import { getLiveRole } from "./auth";
import { MAX_FRAME, record, Scene, SceneError } from "./scene";
import {
  beginSnapshot,
  snapshotPage,
  LEGACY_SCENE_BYTES,
  type SnapshotCursor,
} from "./snapshot";

interface Peer {
  peerId: string;
  paged?: boolean;
  snapshot?: { id: string; cursor: SnapshotCursor };
  userId: string;
  email: string;
  boardId: string;
  sessionHash: string;
  expires: number;
  role: "owner" | "editor" | "viewer";
}

function closeSocket(ws: WebSocket, code: number, reason: string) {
  if (ws.readyState === WebSocket.OPEN) ws.close(code, reason);
}

export class BoardRoom extends DurableObject<{ DB: D1Database }> {
  private scene: Scene;
  private discussion: Discussion;
  private agentScene: AgentScene;
  private lastTouched = 0;
  private lastAuthorized = new WeakMap<WebSocket, number>();
  private lastPointer = new WeakMap<WebSocket, number>();

  constructor(ctx: DurableObjectState, env: { DB: D1Database }) {
    super(ctx, env);
    this.scene = new Scene(ctx.storage);
    this.discussion = new Discussion(ctx.storage.sql);
    this.agentScene = new AgentScene(ctx.storage, this.scene);
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", "pong"),
    );
  }

  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const json = (body: unknown, status = 200) =>
      Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
    if (pathname === "/agent/scene" || pathname === "/agent/draw") {
      const write = pathname === "/agent/draw";
      if (request.method !== (write ? "POST" : "GET"))
        return json({ error: "Method not allowed." }, 405);
      const userId = request.headers.get("X-User-Id"),
        boardId = request.headers.get("X-Board-Id"),
        tokenId = request.headers.get("X-Agent-Token-Id");
      if (!userId || !boardId || !tokenId)
        return json({ error: "Agent authorization required." }, 403);
      try {
        const input = write
          ? await this.agentScene.prepare(await request.json())
          : null;
        const role = await getLiveAgentRole(
          this.env.DB,
          boardId,
          tokenId,
          userId,
          write,
        );
        if (!role || (write && role === "viewer"))
          return json({ error: "Board access denied." }, 403);
        if (!input)
          return json(this.agentScene.read(new URL(request.url).searchParams));
        const { result, changes } = this.agentScene.apply(userId, input);
        if (changes.length) {
          this.broadcast({ type: "update", elements: changes, files: {} });
          this.touch(boardId);
        }
        return json(result);
      } catch (error) {
        if (error instanceof SceneError || error instanceof SyntaxError)
          return json(
            { error: error.message },
            error instanceof AgentSceneError ? error.status : 400,
          );
        throw error;
      }
    }
    if (pathname.startsWith("/clone/"))
      return handleClone(request, this.ctx.storage);
    if (pathname === "/thumbnail" && request.method === "GET")
      return renderThumbnail(this.ctx.storage.sql);
    if (pathname === "/comments" || /^\/comments\/[\w-]+$/.test(pathname)) {
      return this.discussion.handle(request, pathname.split("/")[2]);
    }
    if (
      pathname === "/versions" ||
      /^\/versions\/[\w-]+\/restore$/.test(pathname)
    ) {
      try {
        const author = request.headers.get("X-User-Email") ?? "";
        if (request.method === "GET" && pathname === "/versions")
          return json({ versions: this.scene.versions() });
        if (request.method !== "POST")
          return json({ error: "Method not allowed." }, 405);
        if (pathname === "/versions") {
          const body: unknown = await request.json();
          if (
            !record(body) ||
            typeof body.name !== "string" ||
            !body.name.trim() ||
            body.name.trim().length > 100
          )
            return json(
              { error: "Choose a version name of 1–100 characters." },
              400,
            );
          return json(
            { version: this.scene.saveVersion(body.name.trim(), author) },
            201,
          );
        }
        this.scene.restore(pathname.split("/")[2], author);
        for (const socket of this.ctx.getWebSockets()) {
          const peer = socket.deserializeAttachment() as Peer | null;
          if (
            peer &&
            peer.expires > Date.now() &&
            socket.readyState === WebSocket.OPEN
          )
            this.sendSnapshot(socket, peer);
        }
        this.touch(request.headers.get("X-Board-Id"));
        return json({ ok: true });
      } catch (error) {
        if (error instanceof SceneError || error instanceof SyntaxError)
          return json({ error: error.message }, 400);
        throw error;
      }
    }

    if (request.method === "POST") {
      if (pathname === "/delete") {
        for (const ws of this.ctx.getWebSockets())
          closeSocket(ws, 4403, "Board deleted");
        this.scene.clear();
        this.discussion.clear();
        this.agentScene.clear();
        clearCloneExports(this.ctx.storage.sql);
      } else if (
        pathname === "/access" ||
        pathname === "/session" ||
        pathname === "/logout"
      ) {
        const body: unknown = await request.json();
        if (!record(body)) return json({ error: "Invalid request" }, 400);
        const tag =
          pathname === "/access" ? "u:" + body.userId : "s:" + body.sessionHash;
        for (const ws of this.ctx.getWebSockets(tag)) {
          if (pathname === "/access" && body.role) {
            const peer = ws.deserializeAttachment() as Peer;
            if (peer.role === body.role) continue;
            closeSocket(
              ws,
              4410,
              "Board permission changed. Reopen the board.",
            );
          } else
            closeSocket(
              ws,
              pathname === "/access" ? 4403 : 4401,
              "Access ended",
            );
        }
      } else return json({ error: "Unknown room operation." }, 404);
      return json({ ok: true });
    }

    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
      return json({ error: "WebSocket required." }, 426);
    const peer: Peer = {
      peerId: crypto.randomUUID(),
      paged: request.headers.get("X-Snapshot-Protocol") === "2",
      userId: request.headers.get("X-User-Id") ?? "",
      email: request.headers.get("X-User-Email") ?? "",
      boardId: request.headers.get("X-Board-Id") ?? "",
      sessionHash: request.headers.get("X-Session-Hash") ?? "",
      expires: Number(request.headers.get("X-Session-Expires")),
      role: request.headers.get("X-Board-Role") as Peer["role"],
    };
    if (
      !peer.userId ||
      !peer.boardId ||
      !peer.sessionHash ||
      !peer.email ||
      !["owner", "viewer", "editor"].includes(peer.role) ||
      !(peer.expires > Date.now())
    ) {
      return json({ error: "Session required." }, 401);
    }
    const sockets = new WebSocketPair();
    const [client, server] = Object.values(sockets);
    this.ctx.acceptWebSocket(server, [
      "u:" + peer.userId,
      "s:" + peer.sessionHash,
    ]);
    server.serializeAttachment(peer);
    // Register before the final authorization read so concurrent revocation can
    // also close a socket while its handshake is in flight.
    const liveRole = await getLiveRole(
      this.env.DB,
      peer.boardId,
      peer.sessionHash,
      peer.userId,
    );
    if (server.readyState !== WebSocket.OPEN || liveRole !== peer.role) {
      closeSocket(server, 4403, "Access changed");
      return json({ error: "Board access changed." }, 403);
    }
    this.lastAuthorized.set(server, Date.now());
    this.sendSnapshot(server, peer);
    return new Response(null, { status: 101, webSocket: client });
  }

  private sendPage(ws: WebSocket, peer: Peer) {
    const snapshot = peer.snapshot;
    if (!snapshot) return;
    const page = snapshotPage(this.ctx.storage.sql, snapshot.cursor);
    if (!page.more) delete peer.snapshot;
    ws.serializeAttachment(peer);
    ws.send(
      JSON.stringify({ type: "snapshot", snapshotId: snapshot.id, ...page }),
    );
  }

  private sendSnapshot(ws: WebSocket, peer: Peer) {
    const sql = this.ctx.storage.sql;
    if (peer.paged) {
      peer.snapshot = { id: crypto.randomUUID(), cursor: beginSnapshot(sql) };
      ws.serializeAttachment(peer);
      ws.send(
        JSON.stringify({
          type: "snapshot",
          snapshotId: peer.snapshot.id,
          more: true,
          elements: [],
          files: {},
        }),
      );
      return;
    }
    // Old tabs understand snapshot followed by ordinary live updates but
    // have no paging handshake. Bound their outgoing queue to the largest
    // board that the previous release allowed; larger boards require reload.
    if (
      sql
        .exec<{ bytes: number }>("SELECT bytes FROM scene_size WHERE id=1")
        .one().bytes > LEGACY_SCENE_BYTES
    ) {
      ws.send(
        JSON.stringify({
          type: "error",
          message: "Reload this tab to open a large board.",
        }),
      );
      closeSocket(ws, 4410, "Reload for large-board support");
      return;
    }
    const cursor = beginSnapshot(sql);
    let first = true;
    do {
      const { elements, files, more } = snapshotPage(
        sql,
        cursor,
        3.5 * 1024 * 1024,
      );
      ws.send(
        JSON.stringify({
          type: first ? "snapshot" : "update",
          elements,
          files,
        }),
      );
      first = false;
      if (!more) break;
    } while (ws.readyState === WebSocket.OPEN);
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    const peer = ws.deserializeAttachment() as Peer | null;
    if (!peer || peer.expires <= Date.now())
      return closeSocket(ws, 4401, "Session expired");
    if (
      typeof data !== "string" ||
      data.length > MAX_FRAME ||
      new TextEncoder().encode(data).length > MAX_FRAME
    ) {
      return closeSocket(ws, 1009, "Message exceeds 4 MiB");
    }
    let requestId: string | undefined;
    try {
      const message: unknown = JSON.parse(data);
      if (!record(message)) throw new SceneError("Invalid message.");
      if (message.type === "snapshot-next") {
        if (
          peer.paged &&
          peer.snapshot &&
          message.snapshotId === peer.snapshot.id
        )
          this.sendPage(ws, peer);
        return;
      }
      if (message.type === "presence") {
        if (
          data.length > 16384 ||
          Date.now() - (this.lastPointer.get(ws) ?? 0) < 32
        )
          return;
        this.lastPointer.set(ws, Date.now());
        const point = message.pointer;
        if (
          !record(point) ||
          !Number.isFinite(point.x) ||
          !Number.isFinite(point.y)
        )
          return;
        const selected = record(message.selectedElementIds)
          ? Object.fromEntries(
              Object.keys(message.selectedElementIds)
                .slice(0, 100)
                .map((id) => [id, true]),
            )
          : {};
        this.broadcast(
          {
            type: "presence",
            peerId: peer.peerId,
            user: { id: peer.userId, email: peer.email },
            pointer: {
              x: point.x,
              y: point.y,
              tool: point.tool === "laser" ? "laser" : "pointer",
            },
            button: message.button === "down" ? "down" : "up",
            selectedElementIds: selected,
          },
          ws,
        );
        return;
      }
      if (message.type !== "update")
        throw new SceneError("Unknown message type.");
      requestId =
        typeof message.requestId === "string"
          ? message.requestId.slice(0, 160)
          : undefined;
      if (peer.role === "viewer")
        throw new SceneError("You have view access to this board.");
      // Changes to membership and logout invalidate live sockets directly.
      // Revalidate periodically as a backstop, without putting D1 on every stroke.
      if (Date.now() - (this.lastAuthorized.get(ws) ?? 0) >= 30_000) {
        const role = await getLiveRole(
          this.env.DB,
          peer.boardId,
          peer.sessionHash,
          peer.userId,
        );
        if (!role || role === "viewer")
          return closeSocket(ws, 4403, "Edit access ended");
        this.lastAuthorized.set(ws, Date.now());
      }
      if (ws.readyState !== WebSocket.OPEN) return;
      const changes = this.scene.apply(
        message.elements ?? [],
        message.files ?? {},
      );
      if (changes.elements.length || Object.keys(changes.files).length) {
        this.broadcast({ type: "update", ...changes });
        this.touch(peer.boardId);
      }
      if (requestId !== undefined)
        ws.send(JSON.stringify({ type: "ack", requestId }));
    } catch (error) {
      const expected =
        error instanceof SceneError || error instanceof SyntaxError;
      if (!expected)
        console.error(
          "Board update failed",
          error instanceof Error ? error.name : "error",
        );
      if (ws.readyState === WebSocket.OPEN)
        ws.send(
          JSON.stringify({
            type: "error",
            requestId,
            message: expected
              ? error.message
              : "Save failed. Reconnect and try again.",
          }),
        );
    }
  }

  private touch(boardId: string | null) {
    const now = Date.now();
    if (!boardId || now - this.lastTouched < 30_000) return;
    this.lastTouched = now;
    this.ctx.waitUntil(
      this.env.DB.prepare(
        "UPDATE boards SET updated_at=? WHERE id=? AND updated_at<?",
      )
        .bind(new Date(now).toISOString(), boardId, new Date(now).toISOString())
        .run()
        .catch(() => {
          this.lastTouched = 0;
        }),
    );
  }

  private broadcast(message: object, except?: WebSocket) {
    const frame = JSON.stringify(message);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === except || socket.readyState !== WebSocket.OPEN) continue;
      const peer = socket.deserializeAttachment() as Peer | null;
      if (!peer || peer.expires <= Date.now()) {
        closeSocket(socket, 4401, "Session expired");
        continue;
      }
      try {
        socket.send(frame);
      } catch {
        closeSocket(socket, 1011, "Reconnect");
      }
    }
  }

  webSocketClose(ws: WebSocket) {
    const peer = ws.deserializeAttachment() as Peer | null;
    if (peer) this.broadcast({ type: "leave", peerId: peer.peerId }, ws);
  }

  webSocketError(ws: WebSocket) {
    closeSocket(ws, 1011, "Reconnect");
    this.webSocketClose(ws);
  }
}
