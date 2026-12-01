import { isMode, isPaletteId } from "../src/theme/palettes";
import { ApiError, json, readJson, type Session } from "./auth";

export async function accountAppearance(
  request: Request,
  db: D1Database,
  session: Session,
): Promise<Response> {
  const account = request.headers.get("X-InfiniCanvas-Account");
  if (account !== null && account !== session.id)
    throw new ApiError(409, "The signed-in account changed. Reload this tab.");
  if (request.method === "GET") {
    const appearance = await db
      .prepare("SELECT palette, mode FROM account_appearance WHERE user_id = ?")
      .bind(session.id)
      .first();
    return json({ appearance });
  }
  if (request.method !== "PUT")
    throw new ApiError(405, "Read or update your appearance preferences.");

  const { palette, mode } = await readJson(request);
  if (!isPaletteId(palette) || !isMode(mode))
    throw new ApiError(400, "Choose an available palette and appearance mode.");
  const saved = await db
    .prepare(
      `INSERT INTO account_appearance (user_id, palette, mode)
     SELECT user_id, ?, ? FROM sessions WHERE token_hash = ? AND user_id = ? AND expires_at > ?
     ON CONFLICT(user_id) DO UPDATE SET palette = excluded.palette, mode = excluded.mode`,
    )
    .bind(palette, mode, session.sessionHash, session.id, Date.now())
    .run();
  if (!saved.meta.changes)
    throw new ApiError(401, "Sign in to save your appearance.");
  return json({ appearance: { palette, mode } });
}
