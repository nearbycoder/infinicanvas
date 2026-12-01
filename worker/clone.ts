const encoder = new TextEncoder();
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const MIB = 1024 * 1024;

type CloneRow =
  | ["e", string, number, number, string, number]
  | ["f", string, number, string]
  | ["end", number, number, number];

function createStage(sql: SqlStorage): void {
  sql.exec(`CREATE TABLE IF NOT EXISTS clone_output (
    sequence INTEGER PRIMARY KEY, job TEXT NOT NULL, line TEXT NOT NULL
  ); CREATE INDEX IF NOT EXISTS clone_pages ON clone_output(job,sequence);`);
}

export function clearCloneExports(sql: SqlStorage): void {
  // This hook runs on room deletion. A timed-out import may still be consuming
  // its stream; a durable tombstone prevents late chunks repopulating the room.
  sql.exec("CREATE TABLE IF NOT EXISTS deleted_room (id INTEGER PRIMARY KEY)");
  if (
    sql
      .exec(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='clone_output'",
      )
      .toArray().length
  ) {
    sql.exec("DELETE FROM clone_output");
  }
}

function deleted(sql: SqlStorage): boolean {
  return (
    sql
      .exec(
        "SELECT 1 FROM sqlite_master WHERE name='deleted_room' AND type='table'",
      )
      .toArray().length > 0
  );
}

function exportSnapshot(storage: DurableObjectStorage, job: string): Response {
  const sql = storage.sql;
  createStage(sql);
  // Keep a point-in-time copy in SQLite. Readers and writers can resume as soon as
  // the transaction has committed, even while a distant destination consumes the stream.
  const started = storage.transactionSync(() => {
    if (
      sql.exec("SELECT DISTINCT job FROM clone_output LIMIT 3").toArray()
        .length >= 3
    )
      return false;
    sql.exec("DELETE FROM clone_output WHERE job=?", job);
    sql.exec(
      `INSERT INTO clone_output(job,line)
      SELECT ?,json_array('e',id,version,nonce,body,bytes) FROM elements ORDER BY rowid`,
      job,
    );
    sql.exec(
      `INSERT INTO clone_output(job,line)
      SELECT ?,json_array('f',file_id,part,body) FROM file_parts ORDER BY file_id,part`,
      job,
    );
    sql.exec(
      `INSERT INTO clone_output(job,line) SELECT ?,json_array('end',bytes,
      (SELECT count(*) FROM elements), (SELECT count(*) FROM file_parts)) FROM scene_size WHERE id=1`,
      job,
    );
    return true;
  });
  if (!started)
    return Response.json(
      { error: "A copy is already running. Try again shortly." },
      { status: 429 },
    );
  let sequence = 0;
  const clear = () => {
    sql.exec("DELETE FROM clone_output WHERE job=?", job);
  };
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        const cursor = sql.exec<{ sequence: number; line: string }>(
          "SELECT sequence,line FROM clone_output WHERE job=? AND sequence>? ORDER BY sequence LIMIT 500",
          job,
          sequence,
        );
        const lines: string[] = [];
        let chars = 0;
        for (const row of cursor) {
          sequence = row.sequence;
          lines.push(row.line);
          chars += row.line.length + 1;
          if (chars >= 128 * 1024) break;
        }
        if (lines.length)
          controller.enqueue(encoder.encode(lines.join("\n") + "\n"));
        else {
          clear();
          controller.close();
        }
      },
      cancel: clear,
    }),
    { headers: { "Content-Type": "application/x-ndjson" } },
  );
}

async function importSnapshot(
  request: Request,
  storage: DurableObjectStorage,
): Promise<Response> {
  const sql = storage.sql;
  if (
    !request.body ||
    deleted(sql) ||
    sql
      .exec("SELECT 1 FROM elements UNION ALL SELECT 1 FROM file_parts LIMIT 1")
      .toArray().length
  ) {
    return new Response(null, { status: 409 });
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  let buffer = "";
  let elementCount = 0;
  let fileParts = 0;
  let bytes = 0;
  let totalWireBytes = 0;
  let complete = false;
  function writeLine(line: string) {
    if (complete || line.length > 2 * MIB)
      throw new Error("Invalid copy frame.");
    const row = JSON.parse(line) as CloneRow;
    if (row[0] === "e") {
      sql.exec(
        "INSERT INTO elements(id,version,nonce,body,bytes) VALUES(?,?,?,?,?)",
        row[1],
        row[2],
        row[3],
        row[4],
        row[5],
      );
      elementCount++;
      bytes += row[5];
    } else if (row[0] === "f") {
      const [, id, part, body] = row;
      sql.exec(
        "INSERT INTO file_parts(file_id,part,body) VALUES(?,?,?)",
        id,
        part,
        body,
      );
      fileParts++;
      bytes += encoder.encode(body).length;
    } else if (
      row[0] === "end" &&
      row[1] === bytes &&
      row[2] === elementCount &&
      row[3] === fileParts
    ) {
      sql.exec("UPDATE scene_size SET bytes=? WHERE id=1", bytes);
      complete = true;
    } else {
      throw new Error("Incomplete copy.");
    }
  }
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      totalWireBytes += value.byteLength;
      if (totalWireBytes > 64 * MIB) throw new Error("Invalid copy size.");
      // A service binding may combine upstream chunks. Decode bounded slices so
      // the board's size cannot dictate the working set of a parser or transaction.
      for (let offset = 0; offset < value.byteLength; offset += 64 * 1024) {
        buffer += decoder.decode(value.subarray(offset, offset + 64 * 1024), {
          stream: true,
        });
        const end = buffer.lastIndexOf("\n");
        if (end >= 0) {
          const lines = buffer.slice(0, end).split("\n");
          buffer = buffer.slice(end + 1);
          storage.transactionSync(() => {
            if (deleted(sql)) throw new Error("The copy was cancelled.");
            for (const line of lines) writeLine(line);
          });
        }
        if (buffer.length > 2 * MIB) throw new Error("Invalid copy frame.");
      }
    }
    if (buffer + decoder.decode() || !complete)
      throw new Error("Incomplete copy.");
    return new Response(null, { status: 204 });
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export function handleClone(
  request: Request,
  storage: DurableObjectStorage,
): Response | Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const path = new URL(request.url).pathname;
  const job = request.headers.get("X-Copy-Job") ?? "";
  if (!UUID.test(job)) return new Response(null, { status: 400 });
  if (path === "/clone/export") return exportSnapshot(storage, job);
  if (path === "/clone/import") return importSnapshot(request, storage);
  if (path === "/clone/discard") {
    createStage(storage.sql);
    storage.sql.exec("DELETE FROM clone_output WHERE job=?", job);
    return new Response(null, { status: 204 });
  }
  return new Response(null, { status: 404 });
}
