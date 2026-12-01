import {
  record,
  validId,
  validDrawingElement,
  type SceneElement,
} from "./validate-element";
export { record };
export type { SceneElement };
const MIB = 1024 * 1024;
export const MAX_FRAME = 4 * MIB;
const MAX_SCENE = 16 * MIB;
const MAX_ELEMENT = 512 * 1024;
const MAX_FILE = 2 * MIB;
const utf8 = new TextEncoder();
const imageTypes = new Set([
  "image/svg+xml",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
  "image/x-icon",
  "image/avif",
  "image/jfif",
]);

type ElementRow = {
  id: string;
  body: string;
  bytes: number;
  version: number;
  nonce: number;
};
export type Version = {
  id: string;
  name: string;
  createdAt: string;
  author: string;
};
export class SceneError extends Error {}

export class Scene {
  private sql: SqlStorage;
  constructor(private storage: DurableObjectStorage) {
    this.sql = storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS elements (id TEXT PRIMARY KEY, version INTEGER NOT NULL, nonce INTEGER NOT NULL, body TEXT NOT NULL, bytes INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS file_parts (file_id TEXT NOT NULL, part INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(file_id,part));
      CREATE TABLE IF NOT EXISTS scene_size (id INTEGER PRIMARY KEY CHECK (id=1), bytes INTEGER NOT NULL);
      INSERT OR IGNORE INTO scene_size VALUES(1,0);
      CREATE TABLE IF NOT EXISTS versions (id TEXT PRIMARY KEY, name TEXT NOT NULL, createdAt TEXT NOT NULL, author TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS saved_elements (version_id TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(version_id,id));
    `);
  }

  snapshot() {
    const elements = Array.from(
      this.sql.exec<{ body: string }>(
        "SELECT body FROM elements ORDER BY rowid",
      ),
      (row) => JSON.parse(row.body) as SceneElement,
    );
    // Individual SQLite rows stay below the provider's 2 MB limit.
    const parts = new Map<string, string[]>();
    for (const { file_id, body } of this.sql.exec<{
      file_id: string;
      body: string;
    }>("SELECT file_id, body FROM file_parts ORDER BY file_id,part")) {
      const chunks = parts.get(file_id) ?? [];
      chunks.push(body);
      parts.set(file_id, chunks);
    }
    const files = Object.fromEntries(
      Array.from(parts, ([id, chunks]) => [id, JSON.parse(chunks.join(""))]),
    );
    return { elements, files };
  }

  apply(elements: unknown, files: unknown) {
    if (
      !Array.isArray(elements) ||
      elements.length > 2000 ||
      !record(files) ||
      Object.keys(files).length > 100
    ) {
      throw new SceneError("Invalid drawing update.");
    }
    return this.storage.transactionSync(() => {
      let difference = 0;
      const changes: SceneElement[] = [];
      const newFiles: Record<string, unknown> = Object.create(null);
      for (const value of elements) {
        if (!validDrawingElement(value))
          throw new SceneError("Invalid drawing element.");
        const item = value;
        const prior = this.sql
          .exec<ElementRow>(
            "SELECT version,nonce,bytes FROM elements WHERE id=?",
            item.id,
          )
          .toArray()[0];
        if (
          prior &&
          (prior.version > item.version ||
            (prior.version === item.version &&
              prior.nonce <= item.versionNonce))
        )
          continue;
        const body = JSON.stringify(item);
        const bytes = utf8.encode(body).length;
        if (bytes > MAX_ELEMENT)
          throw new SceneError("An element exceeds the 512 KiB limit.");
        this.sql.exec(
          `INSERT INTO elements(id,version,nonce,body,bytes) VALUES(?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET version=excluded.version,nonce=excluded.nonce,body=excluded.body,bytes=excluded.bytes`,
          item.id,
          item.version,
          item.versionNonce,
          body,
          bytes,
        );
        difference += bytes - (prior?.bytes ?? 0);
        changes.push(item);
      }
      for (const [id, file] of Object.entries(files)) {
        if (
          !validId(id) ||
          !record(file) ||
          file.id !== id ||
          !imageTypes.has(String(file.mimeType)) ||
          typeof file.dataURL !== "string"
        )
          throw new SceneError("Unsupported image.");
        if (
          this.sql
            .exec("SELECT 1 FROM file_parts WHERE file_id=? LIMIT 1", id)
            .toArray().length
        )
          continue;
        const prefix = "data:" + file.mimeType + ";base64,";
        if (!file.dataURL.startsWith(prefix))
          throw new SceneError("Expected a base64 image.");
        const data = file.dataURL.slice(prefix.length);
        if (
          data.length > 4 * Math.ceil(MAX_FILE / 3) ||
          data.length * 0.75 -
            (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0) >
            MAX_FILE
        ) {
          throw new SceneError("Each image must be 2 MiB or smaller.");
        }
        if (
          !data.length ||
          data.length % 4 !== 0 ||
          /[^A-Za-z0-9+/=]/.test(data)
        )
          throw new SceneError("Invalid image data.");
        const safeFile = {
          id,
          mimeType: file.mimeType,
          dataURL: file.dataURL,
          created: typeof file.created === "number" ? file.created : Date.now(),
        };
        const body = JSON.stringify(safeFile);
        for (
          let offset = 0, part = 0;
          offset < body.length;
          offset += MIB, part++
        ) {
          this.sql.exec(
            "INSERT INTO file_parts VALUES(?,?,?)",
            id,
            part,
            body.slice(offset, offset + MIB),
          );
        }
        difference += utf8.encode(body).length;
        newFiles[id] = safeFile;
      }
      this.adjustSize(difference);
      return { elements: changes, files: newFiles };
    });
  }

  private adjustSize(delta: number) {
    if (!delta) return;
    const { bytes } = this.sql
      .exec<{
        bytes: number;
      }>("UPDATE scene_size SET bytes=bytes+? WHERE id=1 RETURNING bytes", delta)
      .one();
    if (bytes > MAX_SCENE)
      throw new SceneError("This board has reached its 16 MiB storage limit.");
  }

  versions() {
    return this.sql
      .exec<Version>(
        "SELECT id,name,createdAt,author FROM versions ORDER BY rowid DESC",
      )
      .toArray();
  }

  saveVersion(name: string, author: string) {
    return this.storage.transactionSync(() => this.checkpoint(name, author));
  }

  private checkpoint(name: string, author: string) {
    const version = {
      id: crypto.randomUUID(),
      name,
      createdAt: new Date().toISOString(),
      author,
    };
    this.sql.exec(
      "INSERT INTO versions VALUES(?,?,?,?)",
      version.id,
      name,
      version.createdAt,
      author,
    );
    this.sql.exec(
      "INSERT INTO saved_elements SELECT ?,id,body FROM elements",
      version.id,
    );
    // Files are content-addressed and retained by the board across checkpoints.
    this.sql.exec(
      "DELETE FROM saved_elements WHERE version_id IN (SELECT id FROM versions ORDER BY rowid DESC LIMIT -1 OFFSET 12)",
    );
    this.sql.exec(
      "DELETE FROM versions WHERE id IN (SELECT id FROM versions ORDER BY rowid DESC LIMIT -1 OFFSET 12)",
    );
    return version;
  }

  restore(versionId: string, author: string) {
    return this.storage.transactionSync(() => {
      if (
        !this.sql.exec("SELECT 1 FROM versions WHERE id=?", versionId).toArray()
          .length
      )
        throw new SceneError("Version no longer available.");
      const previous = new Map(
        Array.from(
          this.sql.exec<{ id: string; body: string }>(
            "SELECT id,body FROM saved_elements WHERE version_id=?",
            versionId,
          ),
          (row) => [row.id, JSON.parse(row.body) as SceneElement],
        ),
      );
      this.checkpoint("Before restore", author);
      let difference = 0;
      // Tombstones persist, so late clients cannot resurrect elements omitted by the checkpoint.
      for (const current of this.sql
        .exec<ElementRow>("SELECT id,version,nonce,body,bytes FROM elements")
        .toArray()) {
        const saved = previous.get(current.id);
        const target: SceneElement = saved ?? {
          ...JSON.parse(current.body),
          isDeleted: true,
        };
        if (current.body === JSON.stringify(target)) continue;
        target.version = current.version + 1;
        target.versionNonce =
          crypto.getRandomValues(new Uint32Array(1))[0] >>> 1;
        target.updated = Date.now();
        const body = JSON.stringify(target);
        const bytes = utf8.encode(body).length;
        this.sql.exec(
          "UPDATE elements SET body=?,version=?,nonce=?,bytes=? WHERE id=?",
          body,
          target.version,
          target.versionNonce,
          bytes,
          current.id,
        );
        difference += bytes - current.bytes;
      }
      this.adjustSize(difference);
    });
  }

  clear() {
    this.sql.exec(
      "DELETE FROM saved_elements; DELETE FROM versions; DELETE FROM file_parts; DELETE FROM elements; UPDATE scene_size SET bytes=0;",
    );
  }
}
