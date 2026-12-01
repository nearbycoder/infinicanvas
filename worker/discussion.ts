import { record } from "./scene";

const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
type Comment = {
  id: string;
  parentId: string | null;
  authorId: string;
  author: string;
  body: string;
  createdAt: string;
  resolved: number;
};

export class Discussion {
  constructor(private sql: SqlStorage) {
    sql.exec(`CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY, parentId TEXT, authorId TEXT NOT NULL, author TEXT NOT NULL,
      body TEXT NOT NULL, createdAt TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0
    ); CREATE INDEX IF NOT EXISTS comment_parent ON comments(parentId);`);
  }

  clear() {
    this.sql.exec("DELETE FROM comments");
  }

  async handle(request: Request, id?: string): Promise<Response> {
    const userId = request.headers.get("X-User-Id");
    const role = request.headers.get("X-Board-Role");
    const author = request.headers.get("X-User-Email");
    if (
      !userId ||
      !author ||
      !["owner", "editor", "viewer"].includes(role ?? "")
    )
      return reply({ error: "Board access required." }, 403);
    if (request.method === "GET" && !id)
      return reply({
        comments: this.sql
          .exec<Comment>("SELECT * FROM comments ORDER BY rowid")
          .toArray(),
      });
    const body: unknown =
      request.method === "DELETE" ? null : await request.json();
    if (request.method === "POST" && !id && record(body)) {
      const content = typeof body.body === "string" ? body.body.trim() : "";
      if (!content || content.length > 2000)
        return reply(
          { error: "Write a comment of up to 2,000 characters." },
          400,
        );
      const parentId = body.parentId ?? null;
      if (
        parentId !== null &&
        (typeof parentId !== "string" ||
          !this.sql
            .exec(
              "SELECT 1 FROM comments WHERE id=? AND parentId IS NULL AND resolved=0",
              parentId,
            )
            .toArray().length)
      )
        return reply({ error: "This thread is unavailable for replies." }, 409);
      if (
        this.sql
          .exec<{ count: number }>("SELECT count(*) AS count FROM comments")
          .one().count >= 500
      )
        return reply(
          { error: "The board has reached its limit of 500 comments." },
          409,
        );
      const comment = {
        id: crypto.randomUUID(),
        parentId,
        authorId: userId,
        author,
        body: content,
        createdAt: new Date().toISOString(),
        resolved: 0,
      };
      this.sql.exec(
        "INSERT INTO comments VALUES(?,?,?,?,?,?,0)",
        comment.id,
        parentId,
        userId,
        author,
        content,
        comment.createdAt,
      );
      return reply({ comment }, 201);
    }
    const comment =
      id &&
      this.sql
        .exec<Comment>("SELECT * FROM comments WHERE id=?", id)
        .toArray()[0];
    if (!comment) return reply({ error: "Comment unavailable." }, 404);
    if (
      request.method === "PATCH" &&
      record(body) &&
      typeof body.resolved === "boolean" &&
      !comment.parentId
    ) {
      if (role === "viewer" && comment.authorId !== userId)
        return reply(
          {
            error: "Only the author or a board editor can resolve this thread.",
          },
          403,
        );
      this.sql.exec(
        "UPDATE comments SET resolved=? WHERE id=?",
        Number(body.resolved),
        id,
      );
      return reply({ ok: true });
    }
    if (request.method === "DELETE") {
      if (comment.authorId !== userId && role !== "owner")
        return reply(
          { error: "Only the author or board owner can delete this comment." },
          403,
        );
      if (
        this.sql
          .exec("SELECT 1 FROM comments WHERE parentId=? LIMIT 1", id)
          .toArray().length
      )
        return reply(
          { error: "Resolve threads that already have replies." },
          409,
        );
      this.sql.exec("DELETE FROM comments WHERE id=?", id);
      return reply({ ok: true });
    }
    return reply({ error: "Unsupported comment action." }, 400);
  }
}
