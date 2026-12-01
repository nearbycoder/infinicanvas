import type { Env } from "./index";
import { ApiError, json, readJson, type BoardRole, type Session } from "./auth";

export interface Board {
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

export async function getBoard(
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

export function titleFrom(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 120) {
    throw new ApiError(400, "Use a board title between 1 and 120 characters.");
  }
  return value.trim();
}

export function room(env: Env, boardId: string): DurableObjectStub {
  return env.BOARD_ROOMS.get(env.BOARD_ROOMS.idFromName(boardId));
}

export async function listBoards(
  db: D1Database,
  userId: string,
  { query = "", offset = 0, limit = -1 } = {},
): Promise<Board[]> {
  const { results } = await db
    .prepare(
      `
    SELECT * FROM (
      SELECT ${boardProjection}, 'owner' AS role FROM boards b JOIN users u ON u.id=b.owner_id
      WHERE b.owner_id=?1 AND b.deleting=0
      UNION ALL
      SELECT ${boardProjection}, m.role FROM board_members m JOIN boards b ON b.id=m.board_id
      JOIN users u ON u.id=b.owner_id WHERE m.user_id=?1 AND b.deleting=0
    ) WHERE (?2='' OR instr(lower(title),lower(?2))>0)
    ORDER BY updatedAt DESC, id LIMIT ?3 OFFSET ?4
  `,
    )
    .bind(userId, query, limit, offset)
    .all<Board>();
  return results;
}

export async function createBoard(
  db: D1Database,
  userId: string,
  titleInput: unknown,
  template: unknown = null,
): Promise<Board> {
  const title = titleFrom(titleInput);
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
    .bind(id, userId, title, template, now, now)
    .run();
  return getBoard(db, id, userId);
}

export async function boards(
  request: Request,
  db: D1Database,
  session: Pick<Session, "id">,
): Promise<Response> {
  if (request.method === "GET")
    return json({ boards: await listBoards(db, session.id) });
  if (request.method !== "POST")
    throw new ApiError(405, "This action is unavailable.");
  const body = await readJson(request);
  return json(
    {
      board: await createBoard(
        db,
        session.id,
        body.title,
        body.template ?? null,
      ),
    },
    201,
  );
}

export async function renameBoard(
  db: D1Database,
  id: string,
  userId: string,
  value: unknown,
): Promise<Board> {
  const title = titleFrom(value);
  const result = await db
    .prepare(
      `UPDATE boards SET title=?1,updated_at=?2 WHERE id=?3 AND deleting=0 AND
    (owner_id=?4 OR EXISTS(SELECT 1 FROM board_members WHERE board_id=?3 AND user_id=?4 AND role='editor'))`,
    )
    .bind(title, new Date().toISOString(), id, userId)
    .run();
  if (!result.meta.changes)
    throw new ApiError(403, "You do not have permission to rename this board.");
  return getBoard(db, id, userId);
}
