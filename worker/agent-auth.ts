import {
  ApiError,
  digest,
  json,
  randomToken,
  readJson,
  type Session,
  type BoardRole,
} from "./auth";

export const READ = "boards:read";
export const WRITE = "boards:write";
export const BOTH = READ + " " + WRITE;
export const DAY = 86400_000;

export interface AgentPrincipal {
  id: string;
  email: string;
  scopes: string[];
  tokenId: string;
  clientId: string | null;
  redirectUri: string | null;
}
export async function authenticateAgent(
  request: Request,
  db: D1Database,
  resource?: string,
): Promise<AgentPrincipal | null> {
  const match = /^Bearer (ic[ap]_[a-f0-9]{64})$/i.exec(
    request.headers.get("Authorization") ?? "",
  );
  if (!match) return null;
  const hash = await digest(match[1]);
  const row = await db
    .prepare(
      `SELECT u.id,u.email,c.scopes,c.client_id AS clientId,c.redirect_uri AS redirectUri FROM mcp_connections c JOIN users u ON u.id=c.user_id
    WHERE c.access_hash=?1 AND c.access_until>?2 AND c.expires_at>?2 AND (?3 IS NULL OR c.resource=?3)`,
    )
    .bind(hash, Date.now(), resource ?? null)
    .first<{
      id: string;
      email: string;
      scopes: string;
      clientId: string | null;
      redirectUri: string | null;
    }>();
  return row ? { ...row, scopes: row.scopes.split(" "), tokenId: hash } : null;
}

export async function getLiveAgentRole(
  db: D1Database,
  boardId: string,
  tokenId: string,
  userId: string,
  write: boolean,
): Promise<BoardRole | null> {
  return db
    .prepare(
      `SELECT CASE WHEN b.owner_id=c.user_id THEN 'owner' ELSE m.role END AS role
    FROM boards b JOIN mcp_connections c ON c.user_id=?1 AND c.access_hash=?2 AND c.access_until>?3 AND c.expires_at>?3
    LEFT JOIN board_members m ON m.board_id=b.id AND m.user_id=c.user_id
    WHERE b.id=?4 AND b.deleting=0 AND (b.owner_id=c.user_id OR m.role IS NOT NULL)
    AND (?5=0 OR (instr(' '||c.scopes||' ',' boards:write ')>0 AND (b.owner_id=c.user_id OR m.role='editor')))`,
    )
    .bind(userId, tokenId, Date.now(), boardId, write ? 1 : 0)
    .first<BoardRole>("role");
}

export async function isAgentOriginAllowed(
  request: Request,
  principal: AgentPrincipal | null,
  canonicalOrigin: string,
  db: D1Database,
): Promise<boolean> {
  const origin = request.headers.get("Origin");
  if (
    !origin ||
    origin === canonicalOrigin ||
    origin === new URL(request.url).origin
  )
    return true;
  if (!principal) {
    // Cross-origin preflights and discovery challenges contain no account data.
    // A request carrying a valid token is checked against its registered client.
    try {
      const u = new URL(origin);
      return (
        u.origin === origin &&
        (u.protocol === "https:" ||
          (u.protocol === "http:" &&
            ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)))
      );
    } catch {
      return false;
    }
  }
  if (!principal.clientId) return false;
  if (principal.redirectUri && new URL(principal.redirectUri).origin === origin)
    return true;
  const redirects = await db
    .prepare("SELECT redirect_uris FROM mcp_clients WHERE id=?")
    .bind(principal.clientId)
    .first<string>("redirect_uris");
  return (
    !!redirects &&
    (JSON.parse(redirects) as string[]).some(
      (uri) => new URL(uri).origin === origin,
    )
  );
}

export async function accountConnections(
  request: Request,
  db: D1Database,
  session: Session,
  resource: string,
  id?: string,
) {
  if (id && request.method === "DELETE") {
    await db
      .prepare("DELETE FROM mcp_connections WHERE id=? AND user_id=?")
      .bind(id, session.id)
      .run();
    return json({ ok: true });
  }
  if (!id && request.method === "GET") {
    const { results } = await db
      .prepare(
        `SELECT id,name,scopes,created_at AS createdAt,expires_at AS expiresAt,
      CASE WHEN client_id IS NULL THEN 'token' ELSE 'oauth' END AS kind FROM mcp_connections
      WHERE user_id=? AND expires_at>? AND code_hash IS NULL ORDER BY created_at DESC`,
      )
      .bind(session.id, Date.now())
      .all();
    return json({ connections: results });
  }
  if (id || request.method !== "POST")
    throw new ApiError(405, "Unsupported connection action.");
  const body = await readJson(request);
  if (
    typeof body.name !== "string" ||
    !body.name.trim() ||
    body.name.trim().length > 80 ||
    !["read", "edit"].includes(String(body.access))
  )
    throw new ApiError(400, "Enter a connection name and choose its access.");
  const token = "icp_" + randomToken(),
    now = Date.now(),
    expiresAt = now + 90 * DAY;
  const connection = {
    id: crypto.randomUUID(),
    name: body.name.trim(),
    scopes: body.access === "edit" ? BOTH : READ,
    createdAt: now,
    expiresAt,
    kind: "token",
  };
  const inserted = await db
    .prepare(
      `INSERT INTO mcp_connections(id,user_id,name,scopes,resource,created_at,expires_at,access_hash,access_until)
    SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM sessions WHERE token_hash=? AND expires_at>?)`,
    )
    .bind(
      connection.id,
      session.id,
      connection.name,
      connection.scopes,
      resource,
      now,
      expiresAt,
      await digest(token),
      expiresAt,
      session.sessionHash,
      now,
    )
    .run();
  if (!inserted.meta.changes)
    throw new ApiError(401, "Sign in to connect an agent.");
  return json({ connection, token }, 201);
}
