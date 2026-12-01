import {
  ApiError,
  authClientIp,
  consumeAuthLimit,
  digest,
  hashPassword,
  json,
  normalizeEmail,
  passwordMatches,
  randomToken,
  readJson,
} from "./auth";
import type { Session } from "./auth";

type AccountRow = {
  id: string;
  password_hash: string;
  recovery_hash: string | null;
};
export type RoomSession = { board_id: string; session_hash: string };

export async function accountPassword(
  request: Request,
  db: D1Database,
  action: "recover" | "password" | "recovery-code",
  session: Session | null,
  proxySecret: string | undefined,
  invalidate: (rooms: RoomSession[]) => void,
) {
  const body = await readJson(request);
  const recovering = action === "recover";
  if (!recovering && !session) throw new ApiError(401, "Sign in to continue.");
  const email = recovering ? normalizeEmail(body.email) : session!.email;
  const ip = await authClientIp(request, proxySecret);
  await consumeAuthLimit(
    db,
    recovering ? "recover" : "account-password-" + session!.id,
    ip,
    email,
  );
  const row = await db
    .prepare("SELECT id,password_hash,recovery_hash FROM users WHERE email=?")
    .bind(email)
    .first<AccountRow>();
  const denied = () =>
    new ApiError(
      400,
      recovering
        ? "The email or recovery code is incorrect."
        : "The current password is incorrect.",
    );
  if (!row) throw denied();
  if (recovering) {
    const code =
      typeof body.code === "string" ? body.code.trim().toLowerCase() : "";
    if (
      !/^[0-9a-f]{40}$/.test(code) ||
      !row.recovery_hash ||
      (await digest(code)) !== row.recovery_hash
    )
      throw denied();
  } else {
    const current =
      action === "recovery-code" ? body.password : body.currentPassword;
    if (
      typeof current !== "string" ||
      current.length > 256 ||
      !(await passwordMatches(current, row.password_hash))
    )
      throw denied();
  }
  if (action === "recovery-code") {
    const code = randomToken(20);
    const updated = await db
      .prepare(
        `UPDATE users SET recovery_hash=? WHERE id=? AND password_hash=?
      AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=? AND expires_at>?)`,
      )
      .bind(
        await digest(code),
        row.id,
        row.password_hash,
        session!.sessionHash,
        Date.now(),
      )
      .run();
    if (!updated.meta.changes)
      throw new ApiError(409, "Your session changed. Sign in again.");
    return json({ code });
  }
  const password = body.newPassword;
  if (
    typeof password !== "string" ||
    password.length < 10 ||
    password.length > 256
  )
    throw new ApiError(400, "Use a new password with 10 to 256 characters.");
  const nextHash = await hashPassword(password);
  // Hash rotation, one-time code consumption, and revocation commit together.
  const change = recovering
    ? db
        .prepare(
          "UPDATE users SET password_hash=?,recovery_hash=NULL WHERE id=? AND password_hash=? AND recovery_hash=?",
        )
        .bind(nextHash, row.id, row.password_hash, row.recovery_hash)
    : db
        .prepare(
          `UPDATE users SET password_hash=?,recovery_hash=NULL WHERE id=? AND password_hash=?
      AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=? AND expires_at>?)`,
        )
        .bind(
          nextHash,
          row.id,
          row.password_hash,
          session!.sessionHash,
          Date.now(),
        );
  const results = await db.batch<RoomSession>([
    change,
    db
      .prepare(
        "DELETE FROM mcp_connections WHERE user_id IN (SELECT id FROM users WHERE id=? AND password_hash=?)",
      )
      .bind(row.id, nextHash),
    db
      .prepare(
        `SELECT sr.board_id,s.token_hash AS session_hash FROM sessions s JOIN session_rooms sr ON sr.token_hash=s.token_hash
      JOIN users u ON u.id=s.user_id WHERE u.id=? AND u.password_hash=?`,
      )
      .bind(row.id, nextHash),
    db
      .prepare(
        "DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE id=? AND password_hash=?)",
      )
      .bind(row.id, nextHash),
  ]);
  if (!results[0].meta.changes)
    throw new ApiError(
      409,
      "Account credentials changed. Try signing in again.",
    );
  invalidate(results[2].results);
  return json({ ok: true });
}
