import { accountPassword, type RoomSession } from "./account";
import {
  ApiError,
  authenticate,
  digest,
  getLiveRole,
  json,
  logout,
  normalizeEmail,
  publicUser,
  randomToken,
  readJson,
  requestSessionHash,
  sessionByHash,
} from "./auth";
import type { BoardRole, Session } from "./auth";
export { BoardRoom } from "./room";

export interface Env {
  DB: D1Database;
  BOARD_ROOMS: DurableObjectNamespace;
  ASSETS: Fetcher;
  PUBLIC_APP_ORIGIN?: string;
  PUBLIC_SOCKET_ORIGIN?: string;
  AUTH_PROXY_SECRET?: string;
}

interface Board {
  id: string;
  title: string;
  template: string | null;
  role: BoardRole;
  ownerEmail: string;
  createdAt: string;
  updatedAt: string;
}

const boardProjection = `
  b.id AS id, b.title, b.template, u.email AS ownerEmail,
  b.created_at AS createdAt, b.updated_at AS updatedAt
`;

async function getBoard(
  db: D1Database,
  id: string,
  userId: string,
): Promise<Board> {
  const board = await db
    .prepare(
      `
    SELECT ${boardProjection}, CASE WHEN b.owner_id = ?1 THEN 'owner' ELSE m.role END AS role
    FROM boards b JOIN users u ON b.owner_id = u.id
    LEFT JOIN board_members m ON m.board_id = b.id AND m.user_id = ?1
    WHERE b.id = ?2 AND b.deleting = 0 AND (b.owner_id = ?1 OR m.role IS NOT NULL)
  `,
    )
    .bind(userId, id)
    .first<Board>();
  if (!board) throw new ApiError(404, "This board is unavailable.");
  return board;
}

function titleFrom(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 120) {
    throw new ApiError(400, "Use a board title between 1 and 120 characters.");
  }
  return value.trim();
}

function room(env: Env, boardId: string): DurableObjectStub {
  return env.BOARD_ROOMS.get(env.BOARD_ROOMS.idFromName(boardId));
}

async function notifyRoom(
  env: Env,
  boardId: string,
  path: string,
  payload: unknown,
): Promise<void> {
  const response = await room(env, boardId).fetch(
    "https://room.internal" + path,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  if (!response.ok)
    throw new ApiError(503, "The live board is busy. Please try again.");
}

function forbidden(): never {
  throw new ApiError(403, "You do not have permission to perform this action.");
}

function methodNotAllowed(): never {
  throw new ApiError(405, "This action is unavailable.");
}

function requestOrigin(request: Request, env: Env): string {
  return env.PUBLIC_APP_ORIGIN
    ? new URL(env.PUBLIC_APP_ORIGIN).origin
    : new URL(request.url).origin;
}

function verifyOrigin(request: Request, env: Env): void {
  const origin = request.headers.get("Origin");
  if (
    origin &&
    origin !== new URL(request.url).origin &&
    origin !== requestOrigin(request, env)
  )
    forbidden();
  if (!origin && request.headers.get("Sec-Fetch-Site") === "cross-site")
    forbidden();
}

async function boards(
  request: Request,
  db: D1Database,
  session: Session,
): Promise<Response> {
  if (request.method === "GET") {
    const { results } = await db
      .prepare(
        `
      SELECT ${boardProjection}, 'owner' AS role FROM boards b JOIN users u ON u.id = b.owner_id
      WHERE b.owner_id = ?1 AND b.deleting = 0
      UNION ALL
      SELECT ${boardProjection}, m.role FROM board_members m JOIN boards b ON b.id = m.board_id
      JOIN users u ON u.id = b.owner_id WHERE m.user_id = ?1 AND b.deleting = 0
      ORDER BY updatedAt DESC, id
    `,
      )
      .bind(session.id)
      .all<Board>();
    return json({ boards: results });
  }
  if (request.method !== "POST") methodNotAllowed();
  const body = await readJson(request);
  const title = titleFrom(body.title);
  const template = body.template ?? null;
  if (
    template !== null &&
    (typeof template !== "string" || !/^[a-z0-9_-]{1,60}$/i.test(template))
  ) {
    throw new ApiError(400, "Choose a valid board template.");
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db
    .prepare(
      "INSERT INTO boards (id,owner_id,title,template,created_at,updated_at) VALUES (?,?,?,?,?,?)",
    )
    .bind(id, session.id, title, template, now, now)
    .run();
  return json({ board: await getBoard(db, id, session.id) }, 201);
}

type CopyJob = {
  id: string;
  source_id: string;
  started_at: number;
  state: "copying" | "cleaning" | "complete";
};

async function discardCopy(
  env: Env,
  job: Pick<CopyJob, "id" | "source_id">,
): Promise<void> {
  const claimed = await env.DB.prepare(
    "UPDATE board_copies SET state='cleaning' WHERE id=? AND state!='complete'",
  )
    .bind(job.id)
    .run();
  if (!claimed.meta.changes) return;
  const discarded = await room(env, job.source_id).fetch(
    "https://room.internal/clone/discard",
    {
      method: "POST",
      headers: { "X-Copy-Job": job.id },
    },
  );
  if (!discarded.ok) throw new Error("Copy snapshot cleanup failed.");
  await notifyRoom(env, job.id, "/delete", {});
  await env.DB.prepare(
    "DELETE FROM board_copies WHERE id=? AND state='cleaning'",
  )
    .bind(job.id)
    .run();
}

async function duplicate(
  request: Request,
  env: Env,
  board: Board,
  session: Session,
): Promise<Response> {
  const body = request.body ? await readJson(request) : {};
  const title =
    body.title === undefined
      ? ("Copy of " + board.title).slice(0, 120)
      : titleFrom(body.title);
  const requestId = body.requestId ?? crypto.randomUUID();
  if (
    typeof requestId !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
      requestId,
    )
  ) {
    throw new ApiError(400, "Invalid copy request ID.");
  }
  const id = crypto.randomUUID();
  const now = Date.now();
  const reserved = await env.DB.prepare(
    `
    INSERT INTO board_copies (id,owner_id,request_id,source_id,started_at,state)
    VALUES (?,?,?,?,?,'copying') ON CONFLICT(owner_id,request_id) DO NOTHING
  `,
  )
    .bind(id, session.id, requestId, board.id, now)
    .run();
  if (!reserved.meta.changes) {
    const job = await env.DB.prepare(
      "SELECT * FROM board_copies WHERE owner_id=? AND request_id=?",
    )
      .bind(session.id, requestId)
      .first<CopyJob>();
    if (!job || job.source_id !== board.id)
      throw new ApiError(409, "Use a new copy request.");
    if (job.state === "complete")
      return json({ board: await getBoard(env.DB, job.id, session.id) });
    if (job.state === "cleaning" || job.started_at < now - 3600_000)
      await discardCopy(env, job);
    throw new ApiError(409, "The copy is being prepared. Try again shortly.");
  }
  try {
    const headers = { "X-Copy-Job": id };
    const source = await room(env, board.id).fetch(
      "https://room.internal/clone/export",
      { method: "POST", headers },
    );
    if (!source.ok || !source.body)
      throw new ApiError(
        source.status === 429 ? 429 : 503,
        "The board is busy. Try copying it again shortly.",
      );
    const target = await room(env, id).fetch(
      "https://room.internal/clone/import",
      { method: "POST", headers, body: source.body },
    );
    if (!target.ok)
      throw new ApiError(503, "The board could not be copied. Try again.");
    const date = new Date().toISOString();
    // Publish only after the last element and image part are committed. Recheck
    // access inside the write so a mid-copy membership or session revocation wins.
    const published = await env.DB.batch([
      env.DB.prepare(
        `
        INSERT INTO boards (id,owner_id,title,template,created_at,updated_at)
        SELECT j.id,j.owner_id,?1,b.template,?2,?2 FROM board_copies j
        JOIN boards b ON b.id=j.source_id AND b.deleting=0
        JOIN sessions s ON s.token_hash=?3 AND s.user_id=j.owner_id AND s.expires_at>?4
        LEFT JOIN board_members m ON m.board_id=b.id AND m.user_id=j.owner_id
        WHERE j.id=?5 AND j.state='copying' AND (b.owner_id=j.owner_id OR m.user_id IS NOT NULL)
      `,
      ).bind(title, date, session.sessionHash, Date.now(), id),
      env.DB.prepare(
        "UPDATE board_copies SET state='complete' WHERE id=?1 AND EXISTS(SELECT 1 FROM boards WHERE id=?1)",
      ).bind(id),
    ]);
    if (!published[1].meta.changes) forbidden();
    return json({ board: await getBoard(env.DB, id, session.id) }, 201);
  } catch (error) {
    // An uncertain publish may already have committed. The state guard keeps
    // that independent copy intact and lets the same request ID recover it.
    await discardCopy(env, { id, source_id: board.id }).catch(() => {});
    throw error;
  }
}

async function listMembers(db: D1Database, board: Board): Promise<Response> {
  const { results } = await db
    .prepare(
      `
    SELECT email, 'owner' AS role, 'active' AS status FROM users WHERE email = ?1
    UNION ALL
    SELECT u.email, m.role, 'active' FROM board_members m JOIN users u ON u.id = m.user_id WHERE m.board_id = ?2
    UNION ALL
    SELECT email, role, 'invited' FROM board_invites WHERE board_id = ?2 AND expires_at > ?3
    ORDER BY email
  `,
    )
    .bind(board.ownerEmail, board.id, Date.now())
    .all();
  return json({ members: results });
}

async function changeMembers(
  request: Request,
  env: Env,
  board: Board,
): Promise<Response> {
  if (board.role !== "owner") forbidden();
  if (request.method === "GET") return listMembers(env.DB, board);
  if (request.method !== "PUT" && request.method !== "DELETE")
    methodNotAllowed();
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  if (email === board.ownerEmail)
    throw new ApiError(400, "The board owner already has full access.");
  const targetId = await env.DB.prepare("SELECT id FROM users WHERE email = ?")
    .bind(email)
    .first<string>("id");
  if (request.method === "DELETE") {
    await env.DB.batch([
      env.DB.prepare(
        "DELETE FROM board_invites WHERE board_id=? AND email=?",
      ).bind(board.id, email),
      env.DB.prepare(
        "DELETE FROM board_members WHERE board_id=? AND user_id=?",
      ).bind(board.id, targetId),
    ]);
    if (targetId)
      await notifyRoom(env, board.id, "/access", {
        userId: targetId,
        role: null,
      });
    return json({ ok: true });
  }
  const role = body.role;
  if (role !== "viewer" && role !== "editor")
    throw new ApiError(400, "Choose editor or viewer access.");
  const token = randomToken();
  // A recipient becomes a member only after proving possession of the private link.
  const result = await env.DB.batch([
    env.DB.prepare(
      "UPDATE board_members SET role=? WHERE board_id=? AND user_id=?",
    ).bind(role, board.id, targetId),
    env.DB.prepare(
      `
      INSERT INTO board_invites (board_id,email,role,token_hash,expires_at)
      SELECT ?1,?2,?3,?4,?5 WHERE NOT EXISTS
        (SELECT 1 FROM board_members WHERE board_id=?1 AND user_id=?6)
      ON CONFLICT(board_id,email) DO UPDATE SET role=excluded.role,token_hash=excluded.token_hash,expires_at=excluded.expires_at
    `,
    ).bind(
      board.id,
      email,
      role,
      await digest(token),
      Date.now() + 7 * 86400_000,
      targetId,
    ),
  ]);
  if (result[0].meta.changes) {
    await notifyRoom(env, board.id, "/access", { userId: targetId, role });
    return json({ ok: true });
  }
  return json({
    ok: true,
    inviteUrl: requestOrigin(request, env) + "/invite#" + token,
  });
}

async function acceptInvite(
  request: Request,
  db: D1Database,
  session: Session,
): Promise<Response> {
  const { token } = await readJson(request);
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token))
    throw new ApiError(400, "Invalid invite link.");
  // Both operations run in one transaction; replay cannot re-grant an expired or revoked invitation.
  const hash = await digest(token);
  const now = Date.now();
  const result = await db.batch<{ board_id: string }>([
    db
      .prepare(
        `
      INSERT INTO board_members (board_id,user_id,role)
      SELECT i.board_id,?1,i.role FROM board_invites i JOIN boards b ON b.id=i.board_id AND b.deleting=0
      WHERE i.token_hash=?2 AND i.email=?3 AND i.expires_at>?4
      ON CONFLICT(board_id,user_id) DO UPDATE SET role=excluded.role RETURNING board_id
    `,
      )
      .bind(session.id, hash, session.email, now),
    db
      .prepare(
        "DELETE FROM board_invites WHERE token_hash=? AND email=? AND expires_at>?",
      )
      .bind(hash, session.email, now),
  ]);
  const id = result[0].results[0]?.board_id;
  if (!id)
    throw new ApiError(
      403,
      "Use the invited email and a current invitation link.",
    );
  return json({ board: await getBoard(db, id, session.id) });
}

async function socketTicket(
  request: Request,
  env: Env,
  board: Board,
  session: Session,
): Promise<Response> {
  const token = randomToken();
  await env.DB.prepare(
    `
    INSERT INTO socket_tickets (ticket_hash,session_hash,board_id,expires_at) VALUES (?,?,?,?)
  `,
  )
    .bind(
      await digest(token),
      session.sessionHash,
      board.id,
      Date.now() + 60_000,
    )
    .run();
  const target = new URL(
    "/api/boards/" + board.id + "/socket",
    env.PUBLIC_SOCKET_ORIGIN || request.url,
  );
  target.protocol = ["https:", "wss:"].includes(target.protocol)
    ? "wss:"
    : "ws:";
  target.searchParams.set("ticket", token);
  return json({ url: target.href });
}

async function upgrade(
  request: Request,
  env: Env,
  boardId: string,
): Promise<Response> {
  if (request.method !== "GET") methodNotAllowed();
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
    throw new ApiError(426, "A WebSocket connection is required.");
  const token = new URL(request.url).searchParams.get("ticket");
  let sessionHash: string | null = null;
  if (token !== null) {
    if (!/^[a-f0-9]{64}$/.test(token))
      throw new ApiError(401, "Request a new connection ticket.");
    sessionHash = await env.DB.prepare(
      `
      DELETE FROM socket_tickets WHERE ticket_hash=? AND board_id=? AND expires_at>? RETURNING session_hash
    `,
    )
      .bind(await digest(token), boardId, Date.now())
      .first<string>("session_hash");
  } else {
    sessionHash = await requestSessionHash(request);
  }
  const session = await sessionByHash(env.DB, sessionHash);
  if (!session) throw new ApiError(401, "Sign in to open this board.");
  const board = await getBoard(env.DB, boardId, session.id);
  await env.DB.prepare(
    `
    INSERT INTO session_rooms (token_hash,board_id)
    SELECT token_hash,? FROM sessions WHERE token_hash=? AND expires_at>?
    ON CONFLICT DO NOTHING
  `,
  )
    .bind(boardId, session.sessionHash, Date.now())
    .run();
  const headers = new Headers({
    Upgrade: "websocket",
    "X-Board-Id": boardId,
    "X-User-Id": session.id,
    "X-User-Email": session.email,
    "X-Board-Role": board.role,
    "X-Session-Hash": session.sessionHash,
    "X-Session-Expires": String(session.expiresAt),
  });
  return room(env, boardId).fetch("https://room.internal/socket", { headers });
}

async function deleteBoard(
  env: Env,
  id: string,
  session: Session,
): Promise<Response> {
  // Retain an owner-only tombstone until the room confirms destruction, so a failed deletion can be retried.
  const marked = await env.DB.prepare(
    "UPDATE boards SET deleting=1 WHERE id=? AND owner_id=?",
  )
    .bind(id, session.id)
    .run();
  if (!marked.meta.changes) {
    await getBoard(env.DB, id, session.id);
    forbidden();
  }
  await notifyRoom(env, id, "/delete", {});
  await env.DB.prepare("DELETE FROM boards WHERE id=? AND deleting=1")
    .bind(id)
    .run();
  return json({ ok: true });
}

async function roomResource(
  request: Request,
  env: Env,
  board: Board,
  path: string,
  session: Session,
): Promise<Response> {
  const allowed =
    path === "/versions" || path === "/comments"
      ? ["GET", "POST"]
      : path.startsWith("/comments/")
        ? ["PATCH", "DELETE"]
        : ["POST"];
  if (!allowed.includes(request.method)) methodNotAllowed();
  const needsBody =
    request.method === "PATCH" ||
    (request.method === "POST" && !path.endsWith("/restore"));
  const payload = needsBody ? await readJson(request) : null;
  const role = needsBody
    ? await getLiveRole(env.DB, board.id, session.sessionHash, session.id)
    : board.role;
  if (
    !role ||
    (path.startsWith("/versions") &&
      request.method === "POST" &&
      role === "viewer")
  )
    forbidden();
  const response = await room(env, board.id).fetch(
    "https://room.internal" + path,
    {
      method: request.method,
      headers: {
        "Content-Type": "application/json",
        "X-User-Email": session.email,
        "X-Board-Id": board.id,
        "X-Board-Role": role,
        "X-User-Id": session.id,
        "X-Session-Hash": session.sessionHash,
        "X-Session-Expires": String(session.expiresAt),
      },
      body: payload ? JSON.stringify(payload) : undefined,
    },
  );
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, headers });
}

async function api(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  path: string,
): Promise<Response> {
  verifyOrigin(request, env);
  if (path === "/api/auth/signup" || path === "/api/auth/login") {
    if (request.method !== "POST") methodNotAllowed();
    return authenticate(
      request,
      env.DB,
      path === "/api/auth/login" ? "login" : "signup",
      env.AUTH_PROXY_SECRET,
    );
  }
  const revokeSessions = (rooms: RoomSession[]) =>
    ctx.waitUntil(
      (async () => {
        for (let i = 0; i < rooms.length; i += 8) {
          await Promise.allSettled(
            rooms
              .slice(i, i + 8)
              .map((row) =>
                notifyRoom(env, row.board_id, "/session", {
                  sessionHash: row.session_hash,
                }),
              ),
          );
        }
      })(),
    );
  if (path === "/api/auth/recover") {
    if (request.method !== "POST") methodNotAllowed();
    return accountPassword(
      request,
      env.DB,
      "recover",
      null,
      env.AUTH_PROXY_SECRET,
      revokeSessions,
    );
  }
  if (path === "/api/auth/logout") {
    if (request.method !== "POST") methodNotAllowed();
    return logout(request, env.DB, (ids, hash) =>
      revokeSessions(ids.map((id) => ({ board_id: id, session_hash: hash }))),
    );
  }
  const match =
    /^\/api\/boards\/([0-9a-f-]{36})(?:\/(members|socket|socket-ticket|thumbnail|duplicate|comments(?:\/[0-9a-f-]{36})?|versions(?:\/[0-9a-f-]{36}\/restore)?))?$/.exec(
      path,
    );
  if (match?.[2] === "socket") return upgrade(request, env, match[1]);
  const session = await sessionByHash(
    env.DB,
    await requestSessionHash(request),
  );
  if (path === "/api/session" && request.method === "GET")
    return json({ user: session && publicUser(session) });
  if (!session) throw new ApiError(401, "Sign in to continue.");
  if (
    path === "/api/account/password" ||
    path === "/api/account/recovery-code"
  ) {
    if (request.method !== "POST") methodNotAllowed();
    return accountPassword(
      request,
      env.DB,
      path.endsWith("recovery-code") ? "recovery-code" : "password",
      session,
      env.AUTH_PROXY_SECRET,
      revokeSessions,
    );
  }
  if (path === "/api/boards") return boards(request, env.DB, session);
  if (path === "/api/invites/accept" && request.method === "POST")
    return acceptInvite(request, env.DB, session);
  if (!match) throw new ApiError(404, "This endpoint is unavailable.");
  const [, id, resource] = match;
  if (!resource && request.method === "DELETE")
    return deleteBoard(env, id, session);
  const board = await getBoard(env.DB, id, session.id);
  if (resource === "thumbnail" && request.method === "GET")
    return room(env, id).fetch("https://room.internal/thumbnail");
  if (resource === "duplicate" && request.method === "POST")
    return duplicate(request, env, board, session);
  if (resource === "members") return changeMembers(request, env, board);
  if (resource === "socket-ticket" && request.method === "POST")
    return socketTicket(request, env, board, session);
  if (resource?.startsWith("versions") || resource?.startsWith("comments"))
    return roomResource(request, env, board, "/" + resource, session);
  if (!resource && request.method === "GET") return json({ board });
  if (!resource && request.method === "PATCH") {
    if (board.role === "viewer") forbidden();
    const title = titleFrom((await readJson(request)).title);
    // Recheck membership in the write in case the owner revoked this editor while the body was being read.
    const result = await env.DB.prepare(
      `
      UPDATE boards SET title=?1,updated_at=?2 WHERE id=?3 AND deleting=0 AND
        (owner_id=?4 OR EXISTS(SELECT 1 FROM board_members WHERE board_id=?3 AND user_id=?4 AND role='editor'))
    `,
    )
      .bind(title, new Date().toISOString(), id, session.id)
      .run();
    if (!result.meta.changes) forbidden();
    return json({ board: await getBoard(env.DB, id, session.id) });
  }
  methodNotAllowed();
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (!path.startsWith("/api/") && path !== "/api")
      return env.ASSETS.fetch(request);
    try {
      return await api(request, env, ctx, path);
    } catch (error) {
      if (error instanceof ApiError)
        return json({ error: error.message }, error.status);
      console.error(
        "Request failed",
        error instanceof Error ? error.message : "unknown error",
      );
      return json(
        { error: "Unable to complete this request. Please try again." },
        500,
      );
    }
  },
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        "DELETE FROM board_copies WHERE state='complete' AND started_at<?",
      ).bind(now - 7 * 86400_000),
      env.DB.prepare("DELETE FROM sessions WHERE expires_at<=?").bind(now),
      env.DB.prepare("DELETE FROM auth_limits WHERE expires_at<=?").bind(now),
      env.DB.prepare("DELETE FROM board_invites WHERE expires_at<=?").bind(now),
      env.DB.prepare("DELETE FROM socket_tickets WHERE expires_at<=?").bind(
        now,
      ),
    ]);
    const pending = await env.DB.prepare(
      `
      SELECT id,source_id FROM board_copies WHERE state='cleaning' OR (state='copying' AND started_at<?)
      ORDER BY started_at LIMIT 12
    `,
    )
      .bind(now - 3600_000)
      .all<CopyJob>();
    for (const job of pending.results) {
      try {
        await discardCopy(env, job);
      } catch {
        console.error("Board copy cleanup will retry", job.id);
      }
    }
  },
} satisfies ExportedHandler<Env>;
