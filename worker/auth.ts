export type BoardRole = "owner" | "editor" | "viewer";
export interface User {
  id: string;
  email: string;
}
export interface Session extends User {
  sessionHash: string;
  expiresAt: number;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function json(
  value: unknown,
  status = 200,
  headers?: HeadersInit,
): Response {
  const outgoing = new Headers(headers);
  outgoing.set("Content-Type", "application/json; charset=utf-8");
  outgoing.set("Cache-Control", "no-store");
  outgoing.set("X-Content-Type-Options", "nosniff");
  outgoing.set("Referrer-Policy", "no-referrer");
  return new Response(JSON.stringify(value), { status, headers: outgoing });
}

export async function readJson(
  request: Request,
): Promise<Record<string, unknown>> {
  if (
    request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  ) {
    throw new ApiError(415, "Use a JSON request.");
  }
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, "The request body is required.");
  const decoder = new TextDecoder();
  let length = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 16_384) {
        await reader.cancel();
        throw new ApiError(413, "The request body is too large.");
      }
      body += decoder.decode(value, { stream: true });
    }
    const result: unknown = JSON.parse(body + decoder.decode());
    if (!result || typeof result !== "object" || Array.isArray(result))
      throw new Error();
    return result as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "Enter valid JSON.");
  } finally {
    reader.releaseLock();
  }
}

export function normalizeEmail(input: unknown): string {
  const email = typeof input === "string" ? input.toLowerCase().trim() : "";
  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    /[^\x21-\x7e]/.test(email)
  ) {
    throw new ApiError(400, "Enter a valid email address.");
  }
  return email;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

export function randomToken(bytes = 32): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(bytes)));
}

const encoder = new TextEncoder();
export async function digest(token: string): Promise<string> {
  return bytesToHex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(token)),
    ),
  );
}

const iterations = 100_000;
const dummyHash =
  "pbkdf2-sha512$100000$00000000000000000000000000000000$" + "0".repeat(64);

async function derivePassword(
  password: string,
  salt: string,
  cost: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const result = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-512",
      salt: encoder.encode(salt),
      iterations: cost,
    },
    key,
    256,
  );
  return new Uint8Array(result);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomToken(16);
  const key = await derivePassword(password, salt, iterations);
  return ["pbkdf2-sha512", iterations, salt, bytesToHex(key)].join("$");
}

export async function passwordMatches(
  password: string,
  stored: string,
): Promise<boolean> {
  const [scheme, cost, salt, hash] = stored.split("$");
  if (
    scheme !== "pbkdf2-sha512" ||
    !/^\d+$/.test(cost) ||
    !/^[0-9a-f]{32}$/.test(salt) ||
    !/^[0-9a-f]{64}$/.test(hash)
  ) {
    return false;
  }
  const calculated = await derivePassword(password, salt, Number(cost));
  const expected = Uint8Array.from(hash.match(/../g)!, (part) =>
    parseInt(part, 16),
  );
  return crypto.subtle.timingSafeEqual(calculated, expected);
}

// IPv6 subscribers commonly receive at least a /64. Count the network so changing
// an interface's host bits cannot create a fresh sign-in budget.
function clientNetwork(ip: string): string {
  if (!ip.includes(":")) return ip;
  try {
    const canonical = new URL("http://[" + ip + "]").hostname.slice(1, -1);
    const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(canonical);
    if (mapped) {
      const high = parseInt(mapped[1], 16);
      const low = parseInt(mapped[2], 16);
      return [high >>> 8, high & 255, low >>> 8, low & 255].join(".");
    }
    const halves = canonical.split("::");
    const left = halves[0] ? halves[0].split(":") : [];
    const right = halves[1] ? halves[1].split(":") : [];
    const expanded = [
      ...left,
      ...Array(8 - left.length - right.length).fill("0"),
      ...right,
    ];
    return expanded.slice(0, 4).join(":") + "::/64";
  } catch {
    return "unknown";
  }
}

export async function consumeAuthLimit(
  db: D1Database,
  action: string,
  ip: string,
  email: string,
): Promise<void> {
  const now = Date.now();
  const network = "ip:" + clientNetwork(ip);
  const windows =
    action === "signup"
      ? [{ key: network, limit: 15, ms: 3600_000 }]
      : [
          { key: network, limit: 75, ms: 600_000 },
          { key: "email:" + email, limit: 16, ms: 600_000 },
        ];
  // Check the IP first. A throttled source must not be able to allocate a fresh
  // D1 counter (or lock a recipient's account) merely by varying the address.
  for (const { key, ms, limit } of windows) {
    const bucket = await digest(action + ":" + key);
    const allowed = await db
      .prepare(
        `
      INSERT INTO auth_limits (bucket, attempts, expires_at) VALUES (?, 1, ?)
      ON CONFLICT(bucket) DO UPDATE SET
        attempts = CASE WHEN expires_at <= ? THEN 1 ELSE attempts + 1 END,
        expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END
      WHERE expires_at <= ? OR attempts < ?
      RETURNING attempts
    `,
      )
      .bind(bucket, now + ms, now, now, now, limit)
      .first<number>("attempts");
    if (allowed === null)
      throw new ApiError(429, "Too many attempts. Please try again later.");
  }
}

const sessionLifetime = 30 * 24 * 60 * 60;

function cookieName(request: Request): string {
  return new URL(request.url).protocol === "https:"
    ? "__Host-infinicanvas"
    : "infinicanvas-local";
}

function cookie(request: Request, token: string, age: number): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return (
    cookieName(request) +
    "=" +
    token +
    "; HttpOnly; SameSite=Lax; Path=/; Max-Age=" +
    age +
    secure
  );
}

export async function requestSessionHash(
  request: Request,
): Promise<string | null> {
  const prefix = cookieName(request) + "=";
  const segment = request.headers
    .get("Cookie")
    ?.split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(prefix));
  const token = segment?.slice(prefix.length);
  return token && /^[0-9a-f]{64}$/.test(token) ? digest(token) : null;
}

export async function sessionByHash(
  db: D1Database,
  hash: string | null,
): Promise<Session | null> {
  if (!hash) return null;
  return db
    .prepare(
      `
    SELECT users.id, users.email, s.token_hash AS sessionHash, s.expires_at AS expiresAt
    FROM sessions s JOIN users ON users.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `,
    )
    .bind(hash, Date.now())
    .first<Session>();
}

export async function getLiveRole(
  db: D1Database,
  boardId: string,
  sessionHash: string,
  userId: string,
): Promise<BoardRole | null> {
  return db
    .prepare(
      `
    SELECT CASE WHEN b.owner_id = s.user_id THEN 'owner' ELSE m.role END AS role
    FROM boards b JOIN sessions s ON s.token_hash = ? AND s.user_id = ? AND s.expires_at > ?
    LEFT JOIN board_members m ON m.board_id = b.id AND m.user_id = s.user_id
    WHERE b.id = ? AND b.deleting = 0
  `,
    )
    .bind(sessionHash, userId, Date.now(), boardId)
    .first<BoardRole>("role");
}

export function publicUser(session: User): User {
  return { id: session.id, email: session.email };
}

export async function authClientIp(
  request: Request,
  proxySecret?: string,
): Promise<string> {
  const supplied = request.headers.get("X-Infinicanvas-Proxy");
  const forwardedIp = request.headers.get("X-Infinicanvas-IP");
  if (
    proxySecret &&
    supplied &&
    supplied.length <= 256 &&
    forwardedIp &&
    /^[0-9a-f.:]{2,45}$/i.test(forwardedIp)
  ) {
    const hashes = await Promise.all(
      [proxySecret, supplied].map((s) =>
        crypto.subtle.digest("SHA-256", encoder.encode(s)),
      ),
    );
    if (crypto.subtle.timingSafeEqual(hashes[0], hashes[1]))
      return forwardedIp.toLowerCase();
  }
  return request.headers.get("CF-Connecting-IP") ?? "local";
}

export async function authenticate(
  request: Request,
  db: D1Database,
  action: "login" | "signup",
  proxySecret?: string,
): Promise<Response> {
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const password = body.password;
  if (
    typeof password !== "string" ||
    !password.length ||
    password.length > 256 ||
    (action === "signup" && password.length < 10)
  ) {
    throw new ApiError(
      400,
      action === "signup"
        ? "Use a password with 10 to 256 characters."
        : "Enter your email and password.",
    );
  }
  await consumeAuthLimit(
    db,
    action,
    await authClientIp(request, proxySecret),
    email,
  );
  const token = randomToken();
  const hash = await digest(token);
  const expiresAt = Date.now() + sessionLifetime * 1000;
  let user: User;
  if (action === "signup") {
    user = { id: crypto.randomUUID(), email };
    const stored = await hashPassword(password);
    // Insert the session only when this request created the account.
    const result = await db.batch([
      db
        .prepare(
          "INSERT INTO users (id,email,password_hash) VALUES (?,?,?) ON CONFLICT(email) DO NOTHING",
        )
        .bind(user.id, email, stored),
      db
        .prepare(
          "INSERT INTO sessions (token_hash,user_id,expires_at) SELECT ?,id,? FROM users WHERE id=?",
        )
        .bind(hash, expiresAt, user.id),
    ]);
    if (!result[0].meta.changes)
      throw new ApiError(409, "An account already uses this email.");
  } else {
    const record = await db
      .prepare(
        "SELECT id, email, password_hash AS passwordHash FROM users WHERE email = ?",
      )
      .bind(email)
      .first<User & { passwordHash: string }>();
    const matches = await passwordMatches(
      password,
      record?.passwordHash ?? dummyHash,
    );
    if (!record || !matches)
      throw new ApiError(401, "The email or password is incorrect.");
    user = publicUser(record);
    const created = await db
      .prepare(
        `
      INSERT INTO sessions(token_hash,user_id,expires_at)
      SELECT ?,id,? FROM users WHERE id=? AND password_hash=?
    `,
      )
      .bind(hash, expiresAt, user.id, record.passwordHash)
      .run();
    if (!created.meta.changes)
      throw new ApiError(401, "The email or password is incorrect.");
  }
  return json({ user }, action === "signup" ? 201 : 200, {
    "Set-Cookie": cookie(request, token, sessionLifetime),
  });
}

export async function logout(
  request: Request,
  db: D1Database,
  invalidate: (boardIds: string[], sessionHash: string) => void,
): Promise<Response> {
  const hash = await requestSessionHash(request);
  if (hash) {
    const results = await db.batch<{ board_id: string }>([
      db
        .prepare("SELECT board_id FROM session_rooms WHERE token_hash = ?")
        .bind(hash),
      db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash),
    ]);
    invalidate(
      results[0].results.map((row) => row.board_id),
      hash,
    );
  }
  return json({ ok: true }, 200, { "Set-Cookie": cookie(request, "", 0) });
}
