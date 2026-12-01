import {
  ApiError,
  authClientIp,
  consumeAuthLimit,
  digest,
  json,
  randomToken,
  readJson,
  type Session,
} from "./auth";
import { READ, WRITE, BOTH, DAY } from "./agent-auth";
import type { Env } from "./index";

type Client = {
  id: string;
  name: string;
  redirect_uris: string;
  auth_method: string;
  scopes: string;
  allow_refresh: number;
  secret_hash: string | null;
};
class OAuthError extends Error {
  constructor(
    readonly kind: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
const publicHeaders = {
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
const response = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: publicHeaders });
const encoder = new TextEncoder();
const safeEqual = (a: string, b: string) =>
  a.length === b.length &&
  crypto.subtle.timingSafeEqual(encoder.encode(a), encoder.encode(b));
const canonical = (request: Request, env: Env) =>
  new URL(env.PUBLIC_APP_ORIGIN || request.url).origin;
const invalid = (message: string) => new OAuthError("invalid_request", message);
const invalidGrant = () =>
  new OAuthError(
    "invalid_grant",
    "The code or refresh token is expired, invalid, or already used.",
  );
function scopes(input: unknown, error = "invalid_scope") {
  const items = new Set(typeof input === "string" ? input.split(" ") : []);
  if (!items.has(READ) || [...items].some((s) => s !== READ && s !== WRITE))
    throw new OAuthError(
      error,
      "Request boards:read, optionally with boards:write for editing.",
    );
  return items.has(WRITE) ? BOTH : READ;
}
function target(params: URLSearchParams, origin: string) {
  const resource = origin + "/mcp";
  if (params.getAll("resource").some((v) => v !== resource))
    throw new OAuthError(
      "invalid_target",
      "The resource must be the InfiniCanvas MCP endpoint.",
    );
  return resource;
}
function loopback(url: URL) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}
function redirectValue(raw: unknown): string {
  if (
    typeof raw !== "string" ||
    raw.length > 1800 ||
    /[\x00-\x20\\*#]/.test(raw)
  )
    throw invalid("Invalid redirect URI.");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw invalid("Invalid redirect URI.");
  }
  if (
    url.username ||
    url.password ||
    !(url.protocol === "https:" || (url.protocol === "http:" && loopback(url)))
  )
    throw invalid("Redirects must use HTTPS or HTTP on loopback.");
  return raw;
}
function registeredRedirect(actual: string, registered: string[]) {
  if (registered.includes(actual)) return true;
  const url = new URL(actual);
  if (!loopback(url) || url.protocol !== "http:") return false;
  return registered.some((entry) => {
    const other = new URL(entry);
    if (other.protocol !== url.protocol || other.hostname !== url.hostname)
      return false;
    other.port = url.port;
    return other.href === url.href;
  });
}
async function clientById(db: D1Database, id: string | null) {
  if (!id || id.length > 128) return null;
  return db
    .prepare("SELECT * FROM mcp_clients WHERE id=?")
    .bind(id)
    .first<Client>();
}
async function register(request: Request, env: Env) {
  const body = await readJson(request);
  if (
    !Array.isArray(body.redirect_uris) ||
    !body.redirect_uris.length ||
    body.redirect_uris.length > 12
  )
    throw invalid("Supply one to twelve redirect URIs.");
  const redirects = [...new Set(body.redirect_uris.map(redirectValue))];
  const scope = scopes(
    body.scope === undefined ? BOTH : body.scope,
    "invalid_client_metadata",
  );
  const grants =
    body.grant_types === undefined ? ["authorization_code"] : body.grant_types;
  if (
    !Array.isArray(grants) ||
    !grants.includes("authorization_code") ||
    !grants.every((g) => g === "authorization_code" || g === "refresh_token")
  )
    throw new OAuthError(
      "invalid_client_metadata",
      "grant_types must include authorization_code and may include refresh_token.",
    );
  const allowRefresh = grants.includes("refresh_token");
  if (
    body.response_types !== undefined &&
    (!Array.isArray(body.response_types) ||
      body.response_types.length !== 1 ||
      body.response_types[0] !== "code")
  )
    throw new OAuthError(
      "invalid_client_metadata",
      'The supported response_types value is ["code"].',
    );
  const method = body.token_endpoint_auth_method ?? "client_secret_basic";
  if (
    typeof method !== "string" ||
    !["none", "client_secret_post", "client_secret_basic"].includes(method)
  )
    throw new OAuthError(
      "invalid_client_metadata",
      "Unsupported client authentication method.",
    );
  const ip = await authClientIp(request, env.AUTH_PROXY_SECRET);
  await consumeAuthLimit(env.DB, "mcp-registration", ip, ip);
  const name =
    typeof body.client_name === "string" && body.client_name.trim()
      ? body.client_name.trim().slice(0, 100)
      : "MCP client";
  const id = crypto.randomUUID(),
    secret = method === "none" ? null : randomToken();
  await env.DB.prepare(
    "INSERT INTO mcp_clients(id,name,redirect_uris,auth_method,scopes,allow_refresh,secret_hash,created_at) VALUES(?,?,?,?,?,?,?,?)",
  )
    .bind(
      id,
      name,
      JSON.stringify(redirects),
      method,
      scope,
      allowRefresh ? 1 : 0,
      secret ? await digest(secret) : null,
      Date.now(),
    )
    .run();
  return response(
    {
      client_id: id,
      client_name: name,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      redirect_uris: redirects,
      scope,
      grant_types: allowRefresh
        ? ["authorization_code", "refresh_token"]
        : ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: method,
      ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
    },
    201,
  );
}

async function authorization(query: string, origin: string, db: D1Database) {
  if (query.length > 12_000) throw invalid("Authorization request too large.");
  const p = new URLSearchParams(query);
  const client = await clientById(db, p.get("client_id"));
  if (!client)
    throw invalid(
      "Unknown OAuth client. Register the client before connecting.",
    );
  const uri = redirectValue(p.get("redirect_uri"));
  if (!registeredRedirect(uri, JSON.parse(client.redirect_uris)))
    throw invalid("The callback does not match the registered client.");
  if (p.get("response_type") !== "code")
    throw invalid("Only authorization codes are supported.");
  const challenge = p.get("code_challenge") ?? "";
  if (
    p.get("code_challenge_method") !== "S256" ||
    !/^[A-Za-z0-9_-]{43}$/.test(challenge)
  )
    throw invalid("Use PKCE with S256.");
  const state = p.get("state");
  if (state && state.length > 2048) throw invalid("State parameter too long.");
  const requested = scopes(p.get("scope") ?? client.scopes);
  if (requested === BOTH && client.scopes !== BOTH)
    throw new OAuthError(
      "invalid_scope",
      "This client is registered for read-only board access.",
    );
  return {
    client,
    uri,
    challenge,
    state,
    requested,
    resource: target(p, origin),
  };
}
export async function consent(request: Request, env: Env, session: Session) {
  try {
    const body = request.method === "POST" ? await readJson(request) : null;
    const query = body ? body.query : new URL(request.url).search;
    if (typeof query !== "string")
      throw invalid("Missing authorization request.");
    const { client, uri, challenge, state, requested, resource } =
      await authorization(query, canonical(request, env), env.DB);
    if (request.method === "GET")
      return json({
        name: client.name,
        redirectOrigin: new URL(uri).origin,
        write: requested === BOTH,
      });
    if (!body || !["allow", "deny"].includes(String(body.decision)))
      throw invalid("Choose whether to authorize this connection.");
    const callback = new URL(uri);
    callback.searchParams.delete("code");
    callback.searchParams.delete("error");
    callback.searchParams.delete("state");
    if (state !== null) callback.searchParams.set("state", state);
    if (body.decision === "deny")
      callback.searchParams.set("error", "access_denied");
    else {
      const code = "icc_" + randomToken(),
        now = Date.now();
      const grantScopes =
        requested === BOTH && body.write === true ? BOTH : READ;
      const inserted = await env.DB.prepare(
        `INSERT INTO mcp_connections(id,user_id,client_id,name,scopes,resource,created_at,expires_at,code_hash,code_until,redirect_uri,challenge)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM sessions WHERE token_hash=? AND expires_at>?)`,
      )
        .bind(
          crypto.randomUUID(),
          session.id,
          client.id,
          client.name,
          grantScopes,
          resource,
          now,
          now + 30 * DAY,
          await digest(code),
          now + 300000,
          uri,
          challenge,
          session.sessionHash,
          now,
        )
        .run();
      if (!inserted.meta.changes)
        throw new ApiError(401, "Sign in to authorize this connection.");
      callback.searchParams.set("code", code);
    }
    callback.searchParams.set("iss", canonical(request, env));
    return json({ redirect: callback.href });
  } catch (e) {
    if (e instanceof OAuthError) throw new ApiError(e.status, e.message);
    throw e;
  }
}

async function form(request: Request) {
  if (
    request.headers.get("Content-Type")?.split(";")[0].trim() !==
    "application/x-www-form-urlencoded"
  )
    throw invalid("Use URL-encoded form data.");
  const reader = request.body?.getReader();
  if (!reader) throw invalid("Missing request body.");
  const decoder = new TextDecoder();
  let size = 0,
    body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16384) {
        await reader.cancel();
        throw invalid("Request is too large.");
      }
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return new URLSearchParams(body + decoder.decode());
}
async function tokenClient(
  request: Request,
  params: URLSearchParams,
  db: D1Database,
) {
  let id = params.get("client_id"),
    secret = params.get("client_secret");
  const basic = request.headers.get("Authorization");
  const fail = () =>
    new OAuthError("invalid_client", "Invalid client credentials.", 401);
  if (basic) {
    if (!basic.startsWith("Basic ") || secret) throw fail();
    try {
      const value = atob(basic.slice(6)),
        idx = value.indexOf(":");
      if (idx < 0) throw fail();
      const supplied = decodeURIComponent(value.slice(0, idx));
      if (id && id !== supplied) throw fail();
      id = supplied;
      secret = decodeURIComponent(value.slice(idx + 1));
    } catch {
      throw fail();
    }
  }
  const client = await clientById(db, id);
  const method = basic
    ? "client_secret_basic"
    : secret
      ? "client_secret_post"
      : "none";
  if (
    !client ||
    client.auth_method !== method ||
    (client.secret_hash &&
      (!secret || !safeEqual(await digest(secret), client.secret_hash)))
  )
    throw fail();
  return client;
}
async function token(request: Request, env: Env, revoke: boolean) {
  const p = await form(request),
    db = env.DB,
    client = await tokenClient(request, p, db);
  if (revoke) {
    const hash = await digest(p.get("token") ?? "");
    await db
      .prepare(
        "DELETE FROM mcp_connections WHERE client_id=?1 AND (access_hash=?2 OR refresh_hash=?2)",
      )
      .bind(client.id, hash)
      .run();
    return new Response(null, { status: 200, headers: publicHeaders });
  }
  const resource = target(p, canonical(request, env)),
    now = Date.now(),
    access = "ica_" + randomToken(),
    refresh = client.allow_refresh ? "icr_" + randomToken() : null;
  const accessHash = await digest(access),
    refreshHash = refresh ? await digest(refresh) : null,
    until = now + 3600_000;
  let grant: { scopes: string; access_until: number } | null;
  if (p.get("grant_type") === "authorization_code") {
    const verifier = p.get("code_verifier") ?? "";
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw invalidGrant();
    const bytes = new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(verifier)),
    );
    const challenge = btoa(String.fromCharCode(...bytes))
      .replace(/=/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
    grant = await db
      .prepare(
        `UPDATE mcp_connections SET access_hash=?1,refresh_hash=?2,access_until=min(?3,expires_at),
        expires_at=CASE WHEN ?2 IS NULL THEN min(?3,expires_at) ELSE expires_at END,code_hash=NULL,challenge=NULL,code_until=NULL
      WHERE code_hash=?4 AND client_id=?5 AND redirect_uri=?6 AND challenge=?7 AND resource=?8 AND code_until>?9 AND expires_at>?9 RETURNING scopes,access_until`,
      )
      .bind(
        accessHash,
        refreshHash,
        until,
        await digest(p.get("code") ?? ""),
        client.id,
        p.get("redirect_uri"),
        challenge,
        resource,
        now,
      )
      .first();
  } else if (p.get("grant_type") === "refresh_token") {
    if (!client.allow_refresh)
      throw new OAuthError(
        "unauthorized_client",
        "This client is not registered for refresh tokens.",
      );
    const hash = await digest(p.get("refresh_token") ?? "");
    const invalidateReused = () =>
      db
        .prepare(
          "DELETE FROM mcp_connections WHERE client_id=? AND id IN (SELECT connection_id FROM mcp_used_refresh WHERE hash=?)",
        )
        .bind(client.id, hash)
        .run();
    const connection = await db
      .prepare(
        "SELECT id,scopes FROM mcp_connections WHERE refresh_hash=? AND client_id=? AND resource=? AND expires_at>?",
      )
      .bind(hash, client.id, resource, now)
      .first<{ id: string; scopes: string }>();
    if (
      connection &&
      p.has("scope") &&
      scopes(p.get("scope")) !== connection.scopes
    )
      throw new OAuthError(
        "invalid_scope",
        "Keep the original scope when refreshing.",
      );
    if (!connection) {
      await invalidateReused();
      throw invalidGrant();
    }
    const results = await db.batch<{ scopes: string; access_until: number }>([
      db
        .prepare(
          "INSERT OR IGNORE INTO mcp_used_refresh SELECT refresh_hash,id FROM mcp_connections WHERE id=? AND refresh_hash=?",
        )
        .bind(connection.id, hash),
      db
        .prepare(
          "UPDATE mcp_connections SET access_hash=?,refresh_hash=?,access_until=min(?,expires_at) WHERE id=? AND refresh_hash=? AND expires_at>? RETURNING scopes,access_until",
        )
        .bind(accessHash, refreshHash, until, connection.id, hash, now),
    ]);
    grant = results[1].results[0] ?? null;
    if (!grant) await invalidateReused();
  } else
    throw new OAuthError(
      "unsupported_grant_type",
      "Use an authorization code or refresh token.",
    );
  if (!grant) throw invalidGrant();
  return response({
    access_token: access,
    token_type: "Bearer",
    ...(refresh ? { refresh_token: refresh } : {}),
    expires_in: Math.floor((grant.access_until - now) / 1000),
    scope: grant.scopes,
  });
}
export async function oauth(request: Request, env: Env, path: string) {
  const origin = canonical(request, env);
  try {
    if (request.method === "OPTIONS")
      return new Response(null, {
        status: 204,
        headers: {
          ...publicHeaders,
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
        },
      });
    if (
      request.method === "GET" &&
      [
        "/.well-known/oauth-protected-resource",
        "/.well-known/oauth-protected-resource/mcp",
      ].includes(path)
    )
      return response({
        resource: origin + "/mcp",
        resource_name: "InfiniCanvas",
        authorization_servers: [origin],
        scopes_supported: [READ, WRITE],
        bearer_methods_supported: ["header"],
      });
    if (
      request.method === "GET" &&
      path === "/.well-known/oauth-authorization-server"
    )
      return response({
        issuer: origin,
        authorization_endpoint: origin + "/oauth/authorize",
        token_endpoint: origin + "/oauth/token",
        registration_endpoint: origin + "/oauth/register",
        revocation_endpoint: origin + "/oauth/revoke",
        scopes_supported: [READ, WRITE],
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: [
          "none",
          "client_secret_basic",
          "client_secret_post",
        ],
        authorization_response_iss_parameter_supported: true,
      });
    if (request.method === "POST") {
      if (path === "/oauth/register") return await register(request, env);
      if (path === "/oauth/token" || path === "/oauth/revoke")
        return await token(request, env, path === "/oauth/revoke");
    }
    return response({ error: "invalid_request" }, 405);
  } catch (e) {
    if (e instanceof OAuthError) {
      const result = response(
        { error: e.kind, error_description: e.message },
        e.status,
      );
      if (e.status === 401 && request.headers.has("Authorization"))
        result.headers.set(
          "WWW-Authenticate",
          'Basic realm="InfiniCanvas OAuth"',
        );
      return result;
    }
    if (e instanceof ApiError)
      return response(
        { error: "invalid_request", error_description: e.message },
        e.status,
      );
    throw e;
  }
}
